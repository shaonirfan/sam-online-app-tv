package com.shaonirfan.samonline.tv.data.remote

import com.shaonirfan.samonline.tv.data.model.Category

/**
 * The SAM Online "DHAKA-FLIX" BDIX servers. There is no API: every section is a
 * plain directory-listing page. These are the same nine sections BeeGear uses.
 */
object Servers {
    /** Every place titles come from. Settable only so JVM tests can point the app at a local fake server. */
    var categories: List<Category> = listOf(
        Category("english", "English Movies", "http://172.16.50.7/DHAKA-FLIX-7/English%20Movies/"),
        Category("english1080", "English Movies 1080p", "http://172.16.50.14/DHAKA-FLIX-14/English%20Movies%20%281080p%29/"),
        Category("imdb250", "IMDb Top 250", "http://172.16.50.14/DHAKA-FLIX-14/IMDb%20Top-250%20Movies/"),
        Category("hindi", "Hindi Movies", "http://172.16.50.14/DHAKA-FLIX-14/Hindi%20Movies/"),
        Category("south", "South Indian Hindi Dubbed", "http://172.16.50.14/DHAKA-FLIX-14/SOUTH%20INDIAN%20MOVIES/Hindi%20Dubbed/"),
        Category("series", "TV & Web Series", "http://172.16.50.12/DHAKA-FLIX-12/TV-WEB-Series/", isSeries = true),
        Category("anime", "Anime & Cartoon", "http://172.16.50.10/DHAKA-FLIX-10/Anime%20%26%20Cartoon%20TV%20Series/", isSeries = true),
        Category("korean", "Korean TV & Web Series", "http://172.16.50.14/DHAKA-FLIX-14/KOREAN%20TV%20%26%20WEB%20Series/", isSeries = true),
        Category("animation", "Animation Movies", "http://172.16.50.14/DHAKA-FLIX-14/Animation%20Movies/"),
    ) + CircleFtp.categories
        internal set(value) { field = value; shown = merge(value) }

    /** Shown category -> its sources, best one first. Sources not listed here get a category of their own. */
    private val merged = listOf(
        listOf("english", "english1080", "c-english"),
        listOf("hindi", "c-hindi"),
        listOf("south", "c-southdub"),
        listOf("series", "c-series"),
        listOf("anime", "c-anime"),
        listOf("animation", "c-animation"),
    )

    /** What the person sees: the same kind of section on both servers is one category. */
    var shown: List<Category> = merge(categories)
        private set

    private fun merge(sources: List<Category>): List<Category> {
        val done = HashSet<String>()
        return sources.mapNotNull { s ->
            if (s.id in done) return@mapNotNull null
            val group = merged.firstOrNull { s.id in it }
            val members = group?.mapNotNull { id -> sources.firstOrNull { it.id == id } } ?: listOf(s)
            done += members.map { it.id }
            val id = group?.first() ?: s.id
            Category(id, members.first().shortName, if (members.size > 1) mergedUrl(id) else s.url, s.isSeries, members = members)
        }
    }

    fun mergedUrl(id: String, group: String? = null): String =
        "http://sam.merged/$id/" + if (group == null) "" else java.net.URLEncoder.encode(group, "UTF-8").replace("+", "%20") + "/"

    /** (category, shelf or null) for a made-up merged address, else null. */
    fun mergedAt(url: String): Pair<Category, String?>? {
        val m = Regex("^http://sam\\.merged/([^/]+)/(?:([^/]+)/)?$").find(url) ?: return null
        val c = shown.firstOrNull { it.id == m.groupValues[1] } ?: return null
        return c to m.groupValues[2].ifEmpty { null }?.let { java.net.URLDecoder.decode(it, "UTF-8") }
    }

    fun shownFor(source: Category): Category = shown.firstOrNull { c -> c.members.any { it.id == source.id } } ?: source

    /** Category name shown under a title. */
    fun shownName(url: String): String = mergedAt(url)?.first?.name ?: categoryFor(url)?.let { shownFor(it).name }.orEmpty()

    fun serverName(url: String): String = if (categoryFor(url)?.circle == true) "CircleFTP" else "DHAKA-FLIX"

    fun byId(id: String): Category? = shown.firstOrNull { it.id == id }

    fun categoryFor(url: String): Category? =
        categories.firstOrNull { c -> url.startsWith(c.url, ignoreCase = true) || c.roots.any { url.startsWith(it, ignoreCase = true) } }

    /** The real folders behind a category that is spread over several servers, else null. */
    fun rootsOf(url: String): List<String>? = categories.firstOrNull { it.roots.size > 1 && it.url == url }?.roots

    const val USER_AGENT = "Mozilla/5.0 (Linux; Android TV) SamOnlineTV/1.0"
}
