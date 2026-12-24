package com.shaonirfan.samonline.tv.data.repository

import com.shaonirfan.samonline.tv.data.model.Category
import com.shaonirfan.samonline.tv.data.model.EntryType
import com.shaonirfan.samonline.tv.data.model.MediaItem
import com.shaonirfan.samonline.tv.data.model.NameCleaner
import com.shaonirfan.samonline.tv.data.model.RemoteEntry
import com.shaonirfan.samonline.tv.data.remote.DirectoryScraper
import com.shaonirfan.samonline.tv.data.remote.Servers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import java.util.concurrent.ConcurrentHashMap

/** One copy of a movie / series on one of the servers. */
data class Version(val url: String, val title: String, val label: String, val server: String)

/**
 * The same movie or series on both servers (or in two qualities) shown once, with all its
 * copies known. Keep in step with tizen/src/versions.js.
 */
object Versions {
    private val known = ConcurrentHashMap<String, ConcurrentHashMap<String, String>>()

    /** The search index knows every copy: (key "title|year", isSeries) -> [(folder name, url)]. */
    @Volatile var indexLookup: (String, Boolean) -> List<Pair<String, String>> = { _, _ -> emptyList() }

    fun keyOf(name: String, isSeries: Boolean): String? = NameCleaner.titleKey(name)?.let { (if (isSeries) "s|" else "m|") + it }

    /** One item per title, first copy first. */
    fun mergeTitles(items: List<MediaItem>): List<MediaItem> {
        val seen = LinkedHashMap<String, MediaItem>()
        items.forEachIndexed { i, item ->
            val key = keyOf(item.title, Servers.categoryFor(item.url)?.isSeries == true)
            if (key == null) {
                seen["#$i"] = item
                return@forEachIndexed
            }
            known.getOrPut(key) { ConcurrentHashMap() }[DirectoryScraper.folderUrl(item.url)] = item.title
            val first = seen[key]
            if (first == null) seen[key] = item
            else if (first.poster == null && item.poster != null) seen[key] = first.copy(poster = item.poster)
        }
        return seen.values.toList()
    }

    private val quality = Regex("(?i)(2160p|1080p|720p|480p)")
    private val kind = Regex("""(?i)\b(WEB-?DL|WEB-?Rip|Blu-?Ray|BR-?Rip|HD-?Rip|HDTV|DVD-?Rip|HDTC|HDCAM|CAM)\b""")
    private val languages = Regex("""\[([A-Za-z]{3,}(?:\+[A-Za-z]{3,})+)""")
    private val dub = Regex("""(?i)\b(dual audio|multi audio|hindi dubbed)\b""")

    /** "CircleFTP · 1080p WEB-DL · Hin+Eng" */
    fun label(name: String, url: String): String {
        val n = NameCleaner.decode(name)
        val picture = listOfNotNull(quality.find(n)?.value, kind.find(n)?.value).joinToString(" ")
        val sound = languages.find(n)?.groupValues?.get(1) ?: dub.find(n)?.value
        return listOfNotNull(Servers.serverName(url), picture.ifBlank { null }, sound).joinToString(" · ")
    }

    /** Every copy of a title folder, this one included; DHAKA-FLIX first. */
    fun of(url: String, name: String): List<Version> {
        val u = DirectoryScraper.folderUrl(url)
        val series = Servers.categoryFor(u)?.isSeries == true
        val title = name.ifBlank { NameCleaner.decode(u.trimEnd('/').substringAfterLast('/')) }
        val all = LinkedHashMap<String, String>()
        keyOf(title, series)?.let { key ->
            known[key]?.let { all.putAll(it) }
            indexLookup(key.substring(2), series).forEach { (t, x) -> all[DirectoryScraper.folderUrl(x)] = t }
        }
        all.keys.removeAll { Servers.categoryFor(it) == null }
        all.putIfAbsent(u, title)
        fun order(x: String) = Servers.categoryFor(x)?.let { s -> Servers.shownFor(s).members.indexOf(s) } ?: 9
        val count = HashMap<String, Int>()
        return all.keys.sortedWith(compareBy<String> { order(it) }.thenByDescending { it }).map { x ->
            val label = label(all.getValue(x), x)
            val n = (count[label] ?: 0) + 1
            count[label] = n
            Version(x, all.getValue(x), if (n > 1) "$label ($n)" else label, Servers.serverName(x))
        }
    }

    // ---------------------------------------------------------------- merged categories

    private val yearShelf = Regex("""(?i)^\(?((?:19|20)\d{2})\)?(?:\s*(?:&|and)\s*(before|after)|\s*[-–—]\s*((?:19|20)\d{2}))?""")
    private val titleYear = Regex("""(?i)\((?:TV|(?:19|20)\d{2})""")
    private val letterGroup = Regex("""(?i)(★|\s[—–-]\s|^[a-z0-9#]\s*[—–-]\s*[a-z0-9]$)""")

    /** "(2024) 1080p" and "2024" are the same shelf; null = not a year folder. */
    fun shelfOf(name: String): String? {
        val n = NameCleaner.decode(name).trim()
        val m = yearShelf.find(n) ?: return null
        if (titleYear.containsMatchIn(n.substring(m.value.length))) return null
        val (y, word, to) = m.destructured
        return when {
            word.isNotEmpty() -> "$y & " + word.lowercase().replaceFirstChar { it.uppercase() }
            to.isNotEmpty() -> "$y-$to"
            else -> y
        }
    }

    private suspend fun <T> settle(jobs: List<suspend () -> Result<List<T>>>): Result<List<T>> = coroutineScope {
        val parts = jobs.map { async { it() } }.awaitAll()
        if (parts.isNotEmpty() && parts.all { it.isFailure }) parts.first() else Result.success(parts.flatMap { it.getOrDefault(emptyList()) })
    }

    private suspend fun folders(url: String, cacheOnly: Boolean) = DirectoryScraper.list(url, cacheOnly = cacheOnly, force = !cacheOnly).map { l -> l.filter { it.isFolder } }

    /** Entries of a merged category (shelves for movies, titles for series) or of one shelf. */
    suspend fun listMerged(category: Category, group: String?, cacheOnly: Boolean = false): Result<List<RemoteEntry>> {
        if (category.isSeries) {
            return settle(category.members.map { m ->
                suspend {
                    val top = folders(m.url, cacheOnly)
                    // "TV Series ★ A — L" folders are opened, so everything is one flat list.
                    if (m.circle) top else top.mapCatching { l ->
                        settle(l.map { e -> suspend { if (letterGroup.containsMatchIn(NameCleaner.decode(e.name))) folders(e.url, cacheOnly) else Result.success(listOf(e)) } }).getOrThrow()
                    }
                }
            })
        }
        val tops = settle(category.members.map { m -> suspend { folders(m.url, cacheOnly) } }).getOrElse { return Result.failure(it) }
        val shelves = tops.filter { shelfOf(it.name) != null }.groupBy { shelfOf(it.name)!! }
        if (group != null) {
            val parts = shelves[group] ?: return Result.failure(java.io.IOException("This folder is no longer on the servers"))
            return settle(parts.map { p -> suspend { folders(p.url, cacheOnly) } })
        }
        return Result.success(
            shelves.map { (name, parts) -> RemoteEntry(name, Servers.mergedUrl(category.id, name), EntryType.FOLDER, parts.maxOf { it.lastModifiedMs }) } +
                tops.filter { shelfOf(it.name) == null }
        )
    }
}
