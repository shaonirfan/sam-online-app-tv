package com.shaonirfan.samonline.tv.data.repository

import com.shaonirfan.samonline.tv.data.model.NameCleaner
import com.shaonirfan.samonline.tv.data.remote.Feature
import com.shaonirfan.samonline.tv.data.remote.MovieHash
import com.shaonirfan.samonline.tv.data.remote.OnlineSubtitle
import com.shaonirfan.samonline.tv.data.remote.OpenSubtitlesClient
import com.shaonirfan.samonline.tv.data.remote.OpenSubtitlesException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.security.MessageDigest

/** What we know about a video when searching for its subtitles. */
data class SubtitleQuery(
    val title: String,
    val year: Int?,
    val season: Int?,
    val episode: Int?,
) {
    companion object {
        private val seRegex = Regex("""(?i)\bs(\d{1,2})[ ._-]*e(\d{1,3})\b""")
        private val xRegex = Regex("""(?i)\b(\d{1,2})x(\d{2,3})\b""")

        /** Built from the file name, falling back to the series / movie folder title. */
        fun from(videoUrl: String, seriesTitle: String): SubtitleQuery {
            val file = NameCleaner.decode(videoUrl.substringAfterLast('/'))
            val se = seRegex.find(file) ?: xRegex.find(file)
            val season = se?.groupValues?.get(1)?.toIntOrNull()
            val episode = se?.groupValues?.get(2)?.toIntOrNull()
            val fromFile = NameCleaner.displayTitle(if (se != null) file.substring(0, se.range.first) else file)
                .trim(' ', '-', '.')
            val title = when {
                seriesTitle.isNotBlank() && (season != null || fromFile.length < 2) -> NameCleaner.displayTitle(seriesTitle)
                fromFile.isNotBlank() -> fromFile
                else -> NameCleaner.displayTitle(seriesTitle)
            }
            val year = (NameCleaner.year(file) ?: NameCleaner.year(seriesTitle))?.toIntOrNull()
            return SubtitleQuery(title, year.takeIf { season == null }, season, episode)
        }
    }
}

class OnlineSubtitleRepository(
    private val client: OpenSubtitlesClient,
    /** OpenSubtitles user name and password, blank without an account. */
    private val account: () -> Pair<String, String>,
    private val dir: File,
    private val userAgent: String,
) {
    private val loginMutex = Mutex()

    val isConfigured: Boolean get() = client.isConfigured

    /** A subtitle downloaded earlier for this video (attached automatically next time). */
    fun cached(videoUrl: String): File? = fileFor(videoUrl).takeIf { it.exists() && it.length() > 0 }

    private fun fileFor(videoUrl: String): File {
        val digest = MessageDigest.getInstance("SHA-1").digest(videoUrl.toByteArray())
        return File(dir, digest.joinToString("") { "%02x".format(it) }.take(24) + ".en.srt")
    }

    /**
     * Fingerprint search first (exact release, in sync), then title/episode search.
     * Exact matches first, then by popularity. Subtitles of similarly named films only come when there
     * are none for this one, marked with [OnlineSubtitle.otherFilm].
     */
    suspend fun search(videoUrl: String, seriesTitle: String): List<OnlineSubtitle> {
        val q = SubtitleQuery.from(videoUrl, seriesTitle)
        val hash = when {
            videoUrl.startsWith("http") -> MovieHash.ofUrl(videoUrl, userAgent)
            videoUrl.startsWith("/") -> MovieHash.ofFile(videoUrl)
            else -> null
        }
        val results = mutableListOf<OnlineSubtitle>()
        if (hash != null) {
            results += runCatching { client.search(hash, null, null, q.season, q.episode) }.getOrDefault(emptyList())
        }
        if (results.count { it.hashMatch } < 3) {
            results += client.search(null, q.title, q.year, q.season, q.episode)
        }
        val score = HashMap<Long, Int>()
        results.forEach { score[it.fileId] = if (it.hashMatch) 2 else TitleMatch.score(q, listOf(it.film), emptyList(), it.filmYear) }
        if (score.values.none { it >= 2 }) {
            val (best, own) = runCatching { byFilm(q) }.getOrDefault(0 to emptyList())
            own.forEach { score[it.fileId] = best }
            results.addAll(0, own)
        }
        val best = score.values.maxOrNull() ?: 0
        return results
            .filter { it.fileId > 0 && it.language.equals("en", ignoreCase = true) }
            .distinctBy { it.fileId }
            .filter { best == 0 || it.hashMatch || score[it.fileId] == best }
            .map { if (best == 0) it.copy(otherFilm = true) else it }
            // "forced" files only hold foreign parts, commentaries somebody talking about the film.
            .sortedWith(compareByDescending<OnlineSubtitle> { it.hashMatch }.thenBy { odd.containsMatchIn(it.release) }.thenBy { it.hearingImpaired }.thenByDescending { it.downloads })
            .take(25)
    }

    private val odd = Regex("(?i)\\bforced\\b|commentary")

    /** OpenSubtitles' own list of films knows the ones whose few subtitles drown among a famous namesake's. */
    private suspend fun byFilm(q: SubtitleQuery): Pair<Int, List<OnlineSubtitle>> {
        val series = q.season != null
        fun rate(l: List<Feature>) = l.filter { it.isSeries == null || it.isSeries == series }
            .map { it to TitleMatch.score(q, listOf(it.title), it.otherTitles, it.year.takeIf { !series }) }.filter { it.second > 0 }
        val found = rate(client.features(q.title, q.year)).ifEmpty { if (q.year != null) rate(client.features(q.title, null)) else emptyList() }
        val best = found.maxOfOrNull { it.second } ?: return 0 to emptyList()
        return best to found.filter { it.second == best }.map { it.first.id }.distinct().take(3).flatMap { id ->
            if (series) client.search(null, null, null, q.season, q.episode, seriesId = id) else client.search(null, null, null, null, null, filmId = id)
        }
    }

    /** It was the wrong one. */
    fun remove(videoUrl: String) { fileFor(videoUrl).delete() }

    /** Downloads the subtitle, stores it for this video and returns the file + downloads left today. */
    suspend fun download(sub: OnlineSubtitle, videoUrl: String): Pair<File, Int> {
        ensureLoggedIn()
        val (text, remaining) = try {
            client.download(sub.fileId)
        } catch (e: OpenSubtitlesException) {
            // An expired token: log in again once and retry.
            if (!e.quotaExceeded && e.message?.contains("log in") == true && account().first.isNotBlank()) {
                client.logout(); ensureLoggedIn(); client.download(sub.fileId)
            } else throw e
        }
        val file = withContext(Dispatchers.IO) {
            dir.mkdirs()
            fileFor(videoUrl).also { it.writeText(text) }
        }
        return file to remaining
    }

    private suspend fun ensureLoggedIn() = loginMutex.withLock {
        if (client.token != null) return@withLock
        val (user, pass) = account()
        if (user.isNotBlank() && pass.isNotBlank()) client.login(user, pass)
        // Without a login the API still allows a few anonymous downloads per day.
    }

    suspend fun testLogin(user: String, pass: String): Int {
        client.logout()
        return client.login(user, pass)
    }

    fun logout() = client.logout()

    /** Shifts every timestamp of an SRT file by [deltaMs] (subtitle sync), in place. */
    suspend fun shift(file: File, deltaMs: Long) = withContext(Dispatchers.IO) {
        file.writeText(SrtShift.shift(file.readText(), deltaMs))
    }
}

/** Tells a film from others with a similar name ("Hail Mary" is not "Project Hail Mary"). */
object TitleMatch {
    private val other = Regex("[^\\p{L}\\p{N}\\p{M}]+")
    private val article = Regex("(?i)^\\s*(the|an?)\\s+")

    /** Letters and digits only: "WALL·E" = "Wall-E". */
    fun plain(s: String): String = java.text.Normalizer.normalize(s.lowercase(), java.text.Normalizer.Form.NFD)
        .replace(Regex("[\\u0300-\\u036f]"), "").replace("&", "and").replace(other, "")

    /** 2: the same title, 1: the same but for "The" or in another language, 0: another film. */
    fun score(q: SubtitleQuery, names: List<String>, otherNames: List<String>, year: Int?): Int {
        if (q.year != null && year != null && kotlin.math.abs(q.year - year) > 1) return 0
        val want = plain(q.title)
        if (want.isEmpty()) return 0
        if (names.any { plain(it) == want }) return 2
        val bare = plain(q.title.replace(article, ""))
        return if ((names + otherNames).any { n -> plain(n.replace(article, "")).let { it.isNotEmpty() && it == bare } }) 1 else 0
    }
}

object SrtShift {
    private val time = Regex("""(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})""")

    fun shift(srt: String, deltaMs: Long): String = time.replace(srt) { m ->
        val (h, mi, s, ms) = m.destructured
        val total = (h.toLong() * 3_600_000 + mi.toLong() * 60_000 + s.toLong() * 1000 + ms.toLong() + deltaMs).coerceAtLeast(0)
        "%02d:%02d:%02d,%03d".format(total / 3_600_000, total / 60_000 % 60, total / 1000 % 60, total % 1000)
    }
}
