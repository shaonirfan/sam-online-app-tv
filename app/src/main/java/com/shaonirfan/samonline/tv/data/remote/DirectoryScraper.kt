package com.shaonirfan.samonline.tv.data.remote

import com.shaonirfan.samonline.tv.data.model.EntryType
import com.shaonirfan.samonline.tv.data.model.RemoteEntry
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.jsoup.Jsoup
import java.net.URL
import java.net.URLDecoder
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap

/**
 * Scrapes autoindex / h5ai directory listings with Jsoup (logic ported from BeeGear's
 * scanFolder, with stricter link filtering): every <a href> that stays inside the
 * current folder is classified as folder / video / image / subtitle.
 */
object DirectoryScraper {

    val videoExtensions = listOf(".mp4", ".mkv", ".avi", ".mov", ".webm", ".m4v", ".ts", ".flv", ".wmv")
    val imageExtensions = listOf(".jpg", ".jpeg", ".png", ".webp", ".bmp")
    val subtitleExtensions = listOf(".srt", ".vtt", ".ass", ".ssa")

    private const val CACHE_TTL_MS = 10 * 60 * 1000L
    private data class CacheEntry(val at: Long, val entries: List<RemoteEntry>)

    private val cache = ConcurrentHashMap<String, CacheEntry>()
    private val network = Semaphore(8)

    private val datePatterns = listOf(
        "yyyy-MM-dd HH:mm", "yyyy-MM-dd", "dd-MMM-yyyy HH:mm", "dd-MMM-yyyy",
        "dd/MMM/yyyy HH:mm", "MM/dd/yyyy hh:mm:ss a", "MM/dd/yyyy HH:mm:ss", "MM/dd/yyyy",
    )
    private val dateRegex = Regex(
        """(\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?|\d{2}-[A-Za-z]{3}-\d{4}(?:\s+\d{2}:\d{2})?|\d{2}/[A-Za-z]{3}/\d{4}(?:\s+\d{2}:\d{2})?|\d{2}/\d{2}/\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)?)"""
    )
    private val sizeRegex = Regex("""(?i)\b(\d+(?:\.\d+)?)\s?([KMGT])(?:i?B)?\b""")

    fun folderUrl(url: String): String = if (url.endsWith("/")) url else "$url/"

    fun parentUrl(url: String): String {
        val trimmed = url.trimEnd('/')
        return trimmed.substringBeforeLast('/') + "/"
    }

    fun classify(path: String): EntryType? {
        val p = path.lowercase()
        return when {
            videoExtensions.any { p.endsWith(it) } -> EntryType.VIDEO
            imageExtensions.any { p.endsWith(it) } -> EntryType.IMAGE
            subtitleExtensions.any { p.endsWith(it) } -> EntryType.SUBTITLE
            else -> null
        }
    }

    /** Saved listings on disk (set at app start; null in plain JVM tests unless a test sets it). */
    @Volatile var diskCache: com.shaonirfan.samonline.tv.data.local.ListingDiskCache? = null

    class NotCachedException(url: String) : java.io.IOException("Not saved yet: $url")

    fun cached(url: String): List<RemoteEntry>? {
        val hit = cache[folderUrl(url)] ?: return null
        return if (System.currentTimeMillis() - hit.at < CACHE_TTL_MS) hit.entries else null
    }

    /** A saved listing of any age: memory first, then disk. No network. */
    fun saved(url: String): List<RemoteEntry>? {
        val base = folderUrl(url)
        Servers.rootsOf(base)?.let { roots -> return roots.mapNotNull(::saved).takeIf { it.isNotEmpty() }?.let(::merge) }
        cache[base]?.let { return it.entries }
        return diskCache?.get(base)?.entries
    }

    /**
     * Lists one folder. Fresh listings are kept in memory for 10 minutes and on disk.
     * [cacheOnly] answers from the saved copy without touching the network; a failed
     * network fetch falls back to the saved copy (offline browsing).
     */
    suspend fun list(
        url: String,
        timeoutMs: Int = 15_000,
        useCache: Boolean = true,
        cacheOnly: Boolean = false,
        /** Opened by the person: always really asked, and once more if the line drops. */
        force: Boolean = false,
    ): Result<List<RemoteEntry>> =
        withContext(Dispatchers.IO) {
            val base = folderUrl(url)
            if (cacheOnly) {
                return@withContext saved(base)?.let { Result.success(it) } ?: Result.failure(NotCachedException(base))
            }
            // A category on several servers reads as one folder; servers that don't answer are left out.
            Servers.rootsOf(base)?.let { roots ->
                val parts = coroutineScope { roots.map { async { list(it, timeoutMs, useCache, force = force) } }.awaitAll() }
                val good = parts.mapNotNull { it.getOrNull() }
                return@withContext if (good.isEmpty()) parts.first() else Result.success(merge(good))
            }
            if (useCache) cached(base)?.let { return@withContext Result.success(it) }
            var r = fetch(base, timeoutMs, force)
            if (force && r.exceptionOrNull().let { it is java.io.IOException && it !is org.jsoup.HttpStatusException }) {
                kotlinx.coroutines.delay(700)
                r = fetch(base, timeoutMs, true)
            }
            r.recoverCatching { e -> saved(base) ?: throw e }
        }

    private fun merge(parts: List<List<RemoteEntry>>): List<RemoteEntry> =
        parts.singleOrNull() ?: parts.flatten().sortedWith(compareByDescending<RemoteEntry> { it.isFolder }.thenBy { it.name.lowercase() })

    private class Silent { var failures = 0; var until = 0L }
    /** Three failures in a row: background work leaves the server alone for a minute, so it can't hold up the others. */
    private val down = ConcurrentHashMap<String, Silent>()

    private suspend fun fetch(base: String, timeoutMs: Int, force: Boolean): Result<List<RemoteEntry>> =
        withContext(Dispatchers.IO) {
            val host = URL(base).authority
            runCatching {
                val doc = network.withPermit {
                    if (!force && System.currentTimeMillis() < (down[host]?.until ?: 0L)) throw java.io.IOException("Can't reach the server")
                    Jsoup.connect(base)
                        .userAgent(Servers.USER_AGENT)
                        .timeout(timeoutMs)
                        .ignoreContentType(true)
                        .followRedirects(true)
                        .get()
                }
                down.remove(host)
                val baseUrl = URL(base)
                val basePath = decodePath(baseUrl.path)
                var seq = 0
                val entries = doc.select("a[href]").mapNotNull { link ->
                    val href = link.attr("href").trim()
                    if (href.isBlank() || href.startsWith("#") || href.startsWith("?") ||
                        href == "../" || href == "./" || href.startsWith("javascript:") ||
                        href.startsWith("mailto:")
                    ) return@mapNotNull null
                    val address = link.absUrl("href").substringBefore('#')
                    if (address.isBlank() || address.contains('?')) return@mapNotNull null
                    val parsed = runCatching { URL(address) }.getOrNull() ?: return@mapNotNull null
                    if (parsed.host != baseUrl.host) return@mapNotNull null
                    val path = decodePath(parsed.path)
                    // Only keep links that point *inside* this folder (drops parent links,
                    // breadcrumbs, sort links and h5ai's own assets).
                    if (!path.startsWith(basePath) || path.trimEnd('/') == basePath.trimEnd('/')) return@mapNotNull null
                    if (path.contains("/_h5ai/")) return@mapNotNull null

                    val type = classify(path)
                        ?: if (href.endsWith("/") || parsed.path.endsWith("/")) EntryType.FOLDER else return@mapNotNull null

                    val name = link.text().trim().takeIf { it.isNotBlank() && !it.equals("Parent Directory", true) }
                        ?: path.trimEnd('/').substringAfterLast('/')
                    val rowText = (link.closest("tr") ?: link.parent())?.text().orEmpty()
                    RemoteEntry(
                        name = name.trimEnd('/'),
                        url = address,
                        type = type,
                        lastModifiedMs = parseDate(rowText),
                        sizeLabel = if (type == EntryType.FOLDER) "" else parseSize(rowText.removePrefix(name)),
                        order = seq++,
                    )
                }.distinctBy { it.url.trimEnd('/') }
                    .sortedWith(compareByDescending<RemoteEntry> { it.isFolder }.thenBy { it.name.lowercase() })
                cache[base] = CacheEntry(System.currentTimeMillis(), entries)
                diskCache?.put(base, entries)
                entries
            }.onFailure { e ->
                val now = System.currentTimeMillis()
                if (e is java.net.SocketTimeoutException || e is java.net.ConnectException || e is java.net.NoRouteToHostException || e is java.net.UnknownHostException) {
                    val d = down.getOrPut(host) { Silent() }
                    synchronized(d) { if (now >= d.until && ++d.failures >= 3) d.until = now + 60_000 }
                }
            }
        }

    /** A folder's poster is the first image found inside it, up to 3 levels deep (BeeGear's rule). */
    suspend fun findPoster(folderUrl: String, maxDepth: Int = 3): String? {
        var current = folderUrl(folderUrl)
        repeat(maxDepth) {
            val entries = list(current, 9_000).getOrNull().orEmpty()
            pickPoster(entries)?.let { return it }
            current = entries.firstOrNull { it.isFolder }?.url ?: return null
        }
        return null
    }

    /** Prefers files named poster/cover/folder, otherwise the first image. */
    fun pickPoster(entries: List<RemoteEntry>): String? {
        val images = entries.filter { it.isImage }
        if (images.isEmpty()) return null
        return (images.firstOrNull { img ->
            val n = img.name.lowercase()
            listOf("poster", "cover", "folder").any { n.contains(it) }
        } ?: images.first()).url
    }

    /** Drops only the in-memory copies (the saved listings stay). */
    fun clearMemoryCache() {
        cache.clear()
        down.clear()
    }

    fun clearCache() {
        cache.clear()
        diskCache?.clear()
    }

    private fun decodePath(path: String): String =
        runCatching { URLDecoder.decode(path.replace("+", "%2B"), "UTF-8") }.getOrDefault(path)

    private fun parseDate(rowText: String): Long {
        val match = dateRegex.find(rowText)?.value?.trim() ?: return 0L
        for (pattern in datePatterns) {
            try {
                val sdf = SimpleDateFormat(pattern, Locale.ENGLISH).apply { timeZone = TimeZone.getDefault() }
                sdf.parse(match)?.let { return it.time }
            } catch (_: Exception) {
            }
        }
        return 0L
    }

    private fun parseSize(rowText: String): String {
        val m = sizeRegex.findAll(rowText).lastOrNull() ?: return ""
        val value = m.groupValues[1].toDoubleOrNull() ?: return ""
        val power = "KMGT".indexOf(m.groupValues[2].uppercase()) + 1
        val bytes = value * Math.pow(1024.0, power.toDouble())
        return when {
            bytes >= 1024.0 * 1024 * 1024 -> String.format(java.util.Locale.US, "%.2f GB", bytes / (1024.0 * 1024 * 1024))
            bytes >= 1024.0 * 1024 -> String.format(java.util.Locale.US, "%.0f MB", bytes / (1024.0 * 1024))
            else -> String.format(java.util.Locale.US, "%.0f KB", bytes / 1024.0)
        }
    }
}
