package com.shaonirfan.samonline.tv.data.remote

import com.shaonirfan.samonline.tv.data.model.Category
import com.shaonirfan.samonline.tv.data.model.NameCleaner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * CircleFTP (circleftp.net): every section with playable video, spread over many servers.
 * Its folders hold no pictures, so posters come from the CircleFTP website's own title list.
 * Keep in step with tizen/src/circle.js.
 */
object CircleFtp {
    private fun f(server: String, path: String) = "http://$server.circleftp.net/FILE/$path/"

    private const val TV = "English%20%26%20Foreign%20TV%20Series"
    private const val DUB = "English%20%26%20Foreign%20Dubbed%20Movies"
    private const val ANIME = "English%20%26%20Foreign%20Anime%20Series"
    private const val SOUTH = "Tamil%20Telugu%20%26%20Others"
    private const val EN = "English%20Movies"

    /** years = the first level is only years / languages; the titles are below it. */
    private fun cat(
        id: String, name: String, vararg roots: String,
        years: Boolean = false, series: Boolean = false, anyYear: Boolean = false,
    ) = Category(
        id = id, name = name, isSeries = series, circle = true, years = years, anyYear = anyYear,
        url = if (roots.size > 1) "http://circle.merged/$id/" else roots[0], roots = roots.toList(),
    )

    val categories: List<Category> = listOf(
        cat("c-english", "English Movies · Circle", f("index2", EN), f("index", EN), years = true),
        cat("c-hindi", "Hindi Movies · Circle", f("index1", "Hindi%20Movies"), years = true),
        cat("c-southdub", "South Hindi Dubbed · Circle", f("ftp13", "$SOUTH%20Hindi%20Dubbed"), f("ftp17", "$SOUTH%20Hindi%20Dubbed"), years = true),
        cat("c-dubbed", "Hollywood Hindi Dubbed · Circle", f("index2", DUB), f("index", DUB), years = true),
        cat("c-series", "TV Series · Circle", f("ftp11", TV), f("ftp7", TV), f("ftp9", TV), f("ftp4", TV), f("ftp12", TV), f("ftp6", TV), f("ftp10", "File/$TV"), series = true),
        cat("c-dubseries", "Dubbed TV Series · Circle", f("ftp16", "Dubbed%20TV%20Series%20%26%20Shows"), series = true),
        cat("c-hindiseries", "Hindi TV Series · Circle", f("ftp8", "Hindi%20TV%20Series"), series = true),
        cat("c-anime", "Anime Series · Circle", f("ftp17", ANIME), f("ftp15", ANIME), series = true),
        cat("c-south", "Tamil Telugu & Others · Circle", f("ftp13", SOUTH), f("ftp17", SOUTH), years = true),
        cat("c-animation", "Animation Movies · Circle", f("ftp5", "Animation%20Movies"), years = true),
        cat("c-animdub", "Animation Dubbed · Circle", f("ftp5", "Animation%20Dubbed%20Movies"), years = true),
        cat("c-foreign", "Foreign Language · Circle", f("ftp5", "Foreign%20Language%20Movies"), years = true),
        cat("c-docu", "Documentary · Circle", f("ftp5", "Documentary")),
        cat("c-indian", "Indian TV Shows · Circle", f("ftp8", "Indian%20TV%20Shows")),
        cat("c-wwe", "WWE Wrestling · Circle", f("ftp5", "WWE%20Wrestling"), anyYear = true),
        cat("c-awards", "Awards Shows · Circle", f("ftp5", "English%20Awards%20Show"), f("ftp8", "Hindi%20Awards%20Shows")),
    )

    /** The website behind circleftp.net. Settable only for JVM tests. */
    @Volatile var api = "http://new.circleftp.net:5000"
        internal set

    /** Folder names between the category and this folder: empty for the category itself. */
    fun pathIn(category: Category, url: String): List<String> {
        val u = DirectoryScraper.folderUrl(url)
        if (u == category.url) return emptyList()
        val root = category.roots.firstOrNull { u.startsWith(it, ignoreCase = true) } ?: return emptyList()
        return u.substring(root.length).split('/').filter { it.isNotEmpty() }.map(NameCleaner::decode)
    }

    /** Years, languages and the category itself, as opposed to a title. */
    fun isGroup(category: Category, url: String): Boolean = pathIn(category, url).size <= if (category.years) 1 else 0

    private val tvSuffix = Regex("""(?i)\s*\bTV\b[ -]*(mini[ -]*)?series\b.*$""")
    private val years = Regex("""(19|20)\d\d""")

    fun posterQuery(name: String): String {
        val title = NameCleaner.displayTitle(name)
        return tvSuffix.replace(title, "").trim().ifEmpty { title }
    }

    data class Post(val title: String, val name: String, val year: String, val image: String)

    /** The best matching post for a folder name, or null. */
    fun matchPost(posts: List<Post>, folder: String, anyYear: Boolean): Post? {
        fun clean(s: String) = s.replace(Regex("""\s+"""), " ").trim().lowercase()
        fun key(s: String) = NameCleaner.normalizeForSearch(posterQuery(s))
        val usable = posts.filter { it.image.isNotBlank() }
        usable.firstOrNull { clean(it.title) == clean(folder) }?.let { return it }
        val want = key(folder)
        val same = usable.filter { key(it.title) == want || NameCleaner.normalizeForSearch(it.name) == want }
        // Series carry a range ("2022-2025") that differs between the two; any year in common will do.
        val ours = years.findAll(folder).map { it.value.toInt() }.toList()
        return same.firstOrNull { p ->
            val theirs = years.findAll(p.title + " " + p.year).map { it.value.toInt() }.toList()
            ours.isEmpty() || theirs.isEmpty() || theirs.any { a -> ours.any { b -> kotlin.math.abs(a - b) <= 1 } }
        } ?: if (anyYear) same.firstOrNull() else null
    }

    /** Name of the movie / series a folder, season or episode belongs to; null for a group folder. */
    fun titleOf(category: Category, url: String): String? {
        val path = pathIn(category, url).let { if (DirectoryScraper.classify(url) != null) it.dropLast(1) else it }
        return path.getOrNull(if (category.years) 1 else 0)
    }

    /** Poster for a title name; null = none known. Throws if the website can't be reached. */
    suspend fun poster(category: Category, name: String): String? = withContext(Dispatchers.IO) {
        val q = URLEncoder.encode(posterQuery(name), "UTF-8").replace("+", "%20")
        val c = URL("$api/api/posts?order=desc&limit=30&searchTerm=$q").openConnection() as HttpURLConnection
        c.connectTimeout = 8_000
        c.readTimeout = 10_000
        val body = try {
            if (c.responseCode != 200) throw java.io.IOException("HTTP ${c.responseCode}")
            c.inputStream.bufferedReader().use { it.readText() }
        } finally {
            c.disconnect()
        }
        val arr = JSONObject(body).optJSONArray("posts") ?: return@withContext null
        fun JSONObject.text(k: String) = if (isNull(k)) "" else optString(k)
        val posts = (0 until arr.length()).map { arr.getJSONObject(it) }
            .map { Post(it.text("title"), it.text("name"), it.text("year"), it.text("imageSm").ifBlank { it.text("image") }) }
        matchPost(posts, name, category.anyYear)?.let { "$api/uploads/${it.image}" }
    }
}
