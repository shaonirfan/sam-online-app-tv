package com.shaonirfan.samonline.tv.data.repository

import com.shaonirfan.samonline.tv.data.local.JsonFileStore
import com.shaonirfan.samonline.tv.data.local.PosterStore
import com.shaonirfan.samonline.tv.data.model.Category
import com.shaonirfan.samonline.tv.data.model.Episode
import com.shaonirfan.samonline.tv.data.model.FolderContent
import com.shaonirfan.samonline.tv.data.model.MediaItem
import com.shaonirfan.samonline.tv.data.model.NameCleaner
import com.shaonirfan.samonline.tv.data.model.RemoteEntry
import com.shaonirfan.samonline.tv.data.model.Season
import com.shaonirfan.samonline.tv.data.remote.CircleFtp
import com.shaonirfan.samonline.tv.data.remote.DirectoryScraper
import com.shaonirfan.samonline.tv.data.remote.Servers
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

class CatalogRepository(
    private val posters: PosterStore,
    private val rowsCache: JsonFileStore,
) {
    private val posterSemaphore = Semaphore(4)
    private val rowMemory = ConcurrentHashMap<String, List<MediaItem>>()

    private val seasonRegex = Regex(
        // Numbers are limited to 1-2 digits so "TV Series 2008–2013" or "Part 2024" never look like seasons.
        """(?i)(\bseason\b|\bs\d{1,2}\b|\bseries\s*\d{1,2}\b|\bpart\s*\d{1,2}\b|\bvol(ume)?\.?\s*\d{1,2}\b|\bbook\s*\d{1,2}\b|\bchapter\s*\d{1,2}\b)"""
    )
    /** Grouping folders: "TV Series ★ A — L", "(2024) 1080p", "1995-2000", "A-F". A spaced dash only, so "2008–2013" in a title doesn't count. */
    private val groupNameRegex = Regex("""(?i)(★|\s[—–-]\s|^[a-z0-9#]\s*[—–-]\s*[a-z0-9]$|^\(?\d{4}\)?(\s|$)|^\(?\d{4}\s*[—–-]\s*\d{4}\)?)""")
    private val leadingYearRegex = Regex("""^\(?(19\d{2}|20\d{2})""")

    // ------------------------------------------------------------------ posters

    fun cachedPoster(folderUrl: String): String? = posters.get(folderUrl)

    /** Resolves (and remembers) the poster for a folder, or for a video file's parent folder. */
    suspend fun posterFor(url: String): String? {
        val folder = if (DirectoryScraper.classify(url) != null) DirectoryScraper.parentUrl(url) else DirectoryScraper.folderUrl(url)
        posters.get(folder)?.let { return it }
        if (posters.isKnownMiss(folder)) return null
        return posterSemaphore.withPermit {
            posters.get(folder)?.let { return@withPermit it }
            val shelf = Servers.mergedAt(folder)
            val category = Servers.categoryFor(folder)
            val found = if (shelf != null) {
                // A merged year shows its newest title's poster.
                val newest = shelf.second?.let { Versions.listMerged(shelf.first, it).getOrNull() }?.maxByOrNull { it.lastModifiedMs } ?: return@withPermit null
                val source = Servers.categoryFor(newest.url)
                if (source?.circle == true) runCatching { CircleFtp.titleOf(source, newest.url)?.let { CircleFtp.poster(source, it) } }.getOrNull() ?: return@withPermit null
                else DirectoryScraper.findPoster(newest.url)
            } else if (category?.circle == true) {
                // Website down: not a miss, ask again next time.
                runCatching { circlePoster(category, folder, url) }.getOrElse { return@withPermit null }
            } else {
                DirectoryScraper.findPoster(folder)
            }
            posters.put(folder, found)
            found
        }
    }

    private suspend fun circlePoster(category: Category, folder: String, url: String): String? {
        CircleFtp.titleOf(category, url)?.let { return CircleFtp.poster(category, it) }
        // A year or language folder shows its newest title's poster.
        if (folder == category.url) return null
        val newest = DirectoryScraper.list(folder).getOrThrow().filter { it.isFolder }.maxByOrNull { it.lastModifiedMs } ?: return null
        return CircleFtp.titleOf(category, newest.url)?.let { CircleFtp.poster(category, it) }
    }

    // ------------------------------------------------------------------ home rows

    /** Rows saved by the previous session, shown instantly on cold start. */
    fun cachedRows(): Map<String, List<MediaItem>> = runCatching {
        val o = JSONObject(rowsCache.read() ?: return emptyMap())
        buildMap {
            o.keys().forEach { id ->
                val arr = o.getJSONArray(id)
                put(id, (0 until arr.length()).map { i ->
                    val it = arr.getJSONObject(i)
                    MediaItem(
                        title = it.getString("t"), url = it.getString("u"),
                        poster = it.optString("p").ifBlank { null }, subtitle = it.optString("s"),
                        score = it.optLong("sc"),
                    )
                })
            }
        }
    }.getOrDefault(emptyMap())

    private fun persistRows() {
        val o = JSONObject()
        rowMemory.forEach { (id, items) ->
            val arr = JSONArray()
            items.forEach {
                arr.put(
                    JSONObject().put("t", it.title).put("u", it.url).put("p", it.poster ?: "")
                        .put("s", it.subtitle).put("sc", it.score)
                )
            }
            o.put(id, arr)
        }
        rowsCache.write(o.toString())
    }

    /**
     * Newest titles of a category, found the BeeGear way: walk year / A-Z / season
     * sub-folders (up to 3 levels) and keep folders that actually contain videos.
     */
    suspend fun categoryRow(category: Category, limit: Int = 20, force: Boolean = false): List<MediaItem> =
        withContext(Dispatchers.IO) {
            if (!force) rowMemory[category.id]?.let { return@withContext it }
            var items = newestOf(category, limit)
            if (items.isEmpty()) {
                delay(450)
                items = newestOf(category, limit)
            }
            if (items.isNotEmpty()) {
                rowMemory[category.id] = items
                persistRows()
            }
            items
        }

    /** Newest of every server in turn; a title both have appears once. */
    private suspend fun newestOf(category: Category, limit: Int): List<MediaItem> = coroutineScope {
        val parts = category.members.ifEmpty { listOf(category) }.map { async { scanCategory(it, limit) } }.awaitAll()
        Versions.mergeTitles((0 until limit).flatMap { i -> parts.mapNotNull { it.getOrNull(i) } }).take(limit)
    }

    private class Candidate(val url: String, val title: String, val poster: String?, val score: Long)

    /**
     * Each top-level folder (year / A–Z group) is crawled in parallel (the scraper's
     * 8-connection limit still applies), then the newest titles across all of them win.
     */
    private suspend fun scanCategory(category: Category, limit: Int): List<MediaItem> = coroutineScope {
        if (category.circle) return@coroutineScope newestOnCircle(category, limit)
        val top = DirectoryScraper.list(category.url, 15_000).getOrNull().orEmpty()
        val prioritized = top.filter { it.isFolder }
            .sortedWith(compareByDescending<RemoteEntry> { leadingYearRegex.containsMatchIn(it.name.trim()) }
                .thenByDescending { freshness(it) })
            .take(8)

        val perFolder = prioritized.map { folder -> async { scanTopFolder(category, folder, limit) } }.awaitAll()
        val seen = HashSet<String>()
        // Round-robin across folders so one huge folder can't crowd out the rest, newest first.
        val merged = mutableListOf<Candidate>()
        val iterators = perFolder.map { it.sortedByDescending { c -> c.score }.iterator() }
        while (merged.size < limit && iterators.any { it.hasNext() }) {
            for (it in iterators) if (it.hasNext() && merged.size < limit) {
                val c = it.next()
                if (seen.add(c.url)) merged += c
            }
        }
        merged.sortedByDescending { it.score }.map { c ->
            if (c.poster != null) posters.put(c.url, c.poster)
            MediaItem(c.title, c.url, c.poster ?: posters.get(c.url), Servers.shownName(c.url), score = c.score)
        }
    }

    /** CircleFTP: titles sit at a known depth and carry dates, so a few listings are enough. */
    private suspend fun newestOnCircle(category: Category, limit: Int): List<MediaItem> = coroutineScope {
        var items = DirectoryScraper.list(category.url).getOrNull().orEmpty().filter { it.isFolder }
        if (category.years) {
            val top = if (items.any { leadingYearRegex.containsMatchIn(it.name) }) {
                items.sortedByDescending { NameCleaner.year(it.name)?.toIntOrNull() ?: 0 }.take(3)
            } else {
                items.sortedByDescending { it.lastModifiedMs }.take(8)
            }
            items = top.map { async { DirectoryScraper.list(it.url).getOrNull().orEmpty() } }.awaitAll().flatten().filter { it.isFolder }
        }
        items.sortedByDescending { it.lastModifiedMs }.take(limit)
            .map { MediaItem(it.name, it.url, posters.get(it.url), Servers.shownName(it.url), score = it.lastModifiedMs) }
    }

    private suspend fun scanTopFolder(category: Category, folder: RemoteEntry, limit: Int): List<Candidate> = coroutineScope {
        val inside = DirectoryScraper.list(folder.url, 14_000).getOrNull().orEmpty()
        val insideMax = inside.maxOfOrNull { it.lastModifiedMs } ?: 0L
        if (inside.any { it.isVideo } || (category.isSeries && hasSeasonStructure(inside))) {
            return@coroutineScope listOf(Candidate(folder.url, folder.name, DirectoryScraper.pickPoster(inside), freshness(folder, insideMax)))
        }
        val children = inside.filter { it.isFolder }.sortedByDescending { freshness(it) }.take(minOf(limit, 8))
        children.map { child ->
            async {
                val childItems = DirectoryScraper.list(child.url, 13_000).getOrNull().orEmpty()
                val childPoster = DirectoryScraper.pickPoster(childItems)
                val childMax = maxOf(insideMax, childItems.maxOfOrNull { it.lastModifiedMs } ?: 0L)
                if (childItems.any { it.isVideo } || hasSeasonStructure(childItems)) {
                    return@async listOf(Candidate(child.url, child.name, childPoster, freshness(child, childMax)))
                }
                // One more level: group -> title -> (season | files)
                val out = mutableListOf<Candidate>()
                for (deep in childItems.filter { it.isFolder }.sortedByDescending { freshness(it) }.take(4)) {
                    val deepItems = DirectoryScraper.list(deep.url, 12_000).getOrNull().orEmpty()
                    if (deepItems.none { it.isVideo }) continue
                    val deepPoster = DirectoryScraper.pickPoster(deepItems) ?: childPoster
                    val deepMax = maxOf(childMax, deepItems.maxOfOrNull { it.lastModifiedMs } ?: 0L)
                    if (isSeasonName(deep.name)) {
                        out += Candidate(child.url, child.name, childPoster ?: deepPoster, freshness(deep, deepMax))
                        break
                    }
                    out += Candidate(deep.url, deep.name, deepPoster, freshness(deep, deepMax))
                }
                out
            }
        }.awaitAll().flatten()
    }

    private fun freshness(entry: RemoteEntry, nestedMax: Long = 0L): Long {
        val maxDate = maxOf(entry.lastModifiedMs, nestedMax)
        val year = NameCleaner.year(entry.name)?.toIntOrNull()?.takeIf { it in 1990..2035 }
        val yearBoost = if (year != null) (year - 1990).toLong() * 86_400_000L * 365L else 0L
        return if (maxDate > 0L) maxDate + yearBoost else yearBoost + entry.order * 1_000L
    }

    fun isSeasonName(name: String) = seasonRegex.containsMatchIn(NameCleaner.decode(name))

    /** At least half of the sub-folders look like seasons (so one "Part 2" movie can't turn a year folder into a series). */
    fun hasSeasonStructure(entries: List<RemoteEntry>): Boolean {
        val folders = entries.filter { it.isFolder }
        val seasonCount = folders.count { isSeasonName(it.name) }
        return seasonCount > 0 && seasonCount * 2 >= folders.size
    }

    // ------------------------------------------------------------------ folders

    /** Decides whether a folder is a browse grid, a movie or a series, and returns its content. */
    /**
     * [cacheOnly] builds the screen from saved listings only (instant, no network); the
     * normal call fetches fresh listings, falling back to the saved ones when offline.
     */
    suspend fun loadFolder(url: String, fallbackTitle: String, posterHint: String?, cacheOnly: Boolean = false): Result<FolderContent> =
        withContext(Dispatchers.IO) {
            val folder = DirectoryScraper.folderUrl(url)
            val shelf = Servers.mergedAt(folder)
            val entries = (if (shelf != null) Versions.listMerged(shelf.first, shelf.second, cacheOnly) else DirectoryScraper.list(folder, cacheOnly = cacheOnly, force = !cacheOnly))
                .getOrElse { return@withContext Result.failure(it) }
            val category = if (shelf != null) null else Servers.categoryFor(folder)
            val shownName = Servers.shownName(folder)
            val videos = entries.filter { it.isVideo }
            val folders = entries.filter { it.isFolder }
            val isGroupFolder = if (shelf != null) true else if (category?.circle == true) CircleFtp.isGroup(category, folder) else groupNameRegex.containsMatchIn(NameCleaner.decode(fallbackTitle)) || folder == category?.url
            var seasons = if (!isGroupFolder && hasSeasonStructure(entries)) folders.filter { isSeasonName(it.name) } else emptyList()

            // Series whose season folders have unusual names: peek inside the first sub-folder.
            if (videos.isEmpty() && seasons.isEmpty() && category?.isSeries == true && folders.size in 1..40 &&
                !isGroupFolder
            ) {
                val peek = DirectoryScraper.list(folders.first().url, 10_000, cacheOnly = cacheOnly).getOrNull().orEmpty()
                if (peek.any { it.isVideo }) seasons = folders
            }

            val title = NameCleaner.decode(fallbackTitle.ifBlank { folder.trimEnd('/').substringAfterLast('/') })
            if (videos.isEmpty() && seasons.isEmpty()) {
                val gridItems = Versions.mergeTitles(folders.map {
                    MediaItem(it.name, it.url, posters.get(it.url), shownName, score = it.lastModifiedMs)
                })
                val hasYears = gridItems.count { NameCleaner.year(it.title) != null } > gridItems.size / 2
                val sorted = if (hasYears) {
                    sortNatural(gridItems) { NameCleaner.year(it.title) ?: "" }
                } else {
                    sortNatural(gridItems) { "" }
                }
                return@withContext Result.success(FolderContent.Grid(sorted))
            }

            val poster = DirectoryScraper.pickPoster(entries) ?: posterHint ?: posters.get(folder)
                ?: if (cacheOnly) null else posterFor(folder)
            if (poster != null) posters.put(folder, poster)

            val sortedVideos = videos.sortedWith(compareBy(naturalOrder) { it.name })
            val series = seasons.isNotEmpty() || sortedVideos.size > 2
            val files = sortedVideos.mapIndexed { i, e ->
                Episode(
                    title = if (series) NameCleaner.episodeLabel(e.name, i + 1) else NameCleaner.displayTitle(e.name),
                    url = e.url, index = i, sizeLabel = e.sizeLabel,
                )
            }
            Result.success(
                FolderContent.Title(
                    item = MediaItem(title, folder, poster, shownName),
                    seasons = seasons.sortedWith(compareBy(naturalOrder) { it.name }).map { Season(NameCleaner.decode(it.name), it.url) },
                    files = files,
                )
            )
        }

    suspend fun episodes(season: Season, cacheOnly: Boolean = false): Result<List<Episode>> = withContext(Dispatchers.IO) {
        DirectoryScraper.list(season.url, cacheOnly = cacheOnly, force = !cacheOnly).map { entries ->
            entries.filter { it.isVideo }.sortedWith(compareBy(naturalOrder) { it.name }).mapIndexed { i, e ->
                Episode(NameCleaner.episodeLabel(e.name, i + 1), e.url, i, e.sizeLabel)
            }
        }
    }

    /** Sibling titles in the same parent folder ("More like this"). */
    suspend fun related(url: String, limit: Int = 20): List<MediaItem> = withContext(Dispatchers.IO) {
        val folder = DirectoryScraper.folderUrl(url)
        val category = Servers.categoryFor(folder) ?: return@withContext emptyList()
        if (folder == category.url) return@withContext emptyList()
        val parent = DirectoryScraper.parentUrl(folder)
        DirectoryScraper.list(parent).getOrNull().orEmpty()
            .filter { it.isFolder && DirectoryScraper.folderUrl(it.url) != folder }
            .shuffled(java.util.Random(folder.hashCode().toLong()))
            .take(limit + 4)
            .map { MediaItem(it.name, it.url, posters.get(it.url), Servers.shownName(it.url)) }
            .let { Versions.mergeTitles(it).take(limit) }
    }

    companion object {
        private val runs = Regex("""\d+|\D+""")

        /** Newest [group] first, then natural order; splits every title only once, as lists can hold thousands. */
        private fun sortNatural(items: List<MediaItem>, group: (MediaItem) -> String): List<MediaItem> {
            class Key(val item: MediaItem, val group: String, val parts: List<String>)
            val keys = items.map { i -> Key(i, group(i), runs.findAll(i.title.lowercase()).map { r -> r.value.let { if (it[0].isDigit()) it.trimStart('0').ifEmpty { "0" } else it } }.toList()) }
            return keys.sortedWith { a, b ->
                var c = b.group.compareTo(a.group)
                var i = 0
                while (c == 0 && i < minOf(a.parts.size, b.parts.size)) {
                    val x = a.parts[i]
                    val y = b.parts[i]
                    c = if (x[0].isDigit() && y[0].isDigit() && x.length != y.length) x.length - y.length else x.compareTo(y)
                    i++
                }
                if (c != 0) c else a.parts.size - b.parts.size
            }.map { it.item }
        }

        /** "Episode 2" < "Episode 10". */
        val naturalOrder: Comparator<String> = Comparator { a, b ->
            val ra = Regex("""\d+|\D+""").findAll(a.lowercase()).map { it.value }.toList()
            val rb = Regex("""\d+|\D+""").findAll(b.lowercase()).map { it.value }.toList()
            for (i in 0 until minOf(ra.size, rb.size)) {
                val x = ra[i]
                val y = rb[i]
                val c = if (x[0].isDigit() && y[0].isDigit()) {
                    val nx = x.trimStart('0')
                    val ny = y.trimStart('0')
                    if (nx.length != ny.length) nx.length - ny.length else nx.compareTo(ny)
                } else x.compareTo(y)
                if (c != 0) return@Comparator c
            }
            ra.size - rb.size
        }
    }
}
