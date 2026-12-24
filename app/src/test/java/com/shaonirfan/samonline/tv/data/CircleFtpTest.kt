package com.shaonirfan.samonline.tv.data

import com.shaonirfan.samonline.tv.data.local.JsonFileStore
import com.shaonirfan.samonline.tv.data.local.PosterStore
import com.shaonirfan.samonline.tv.data.model.Category
import com.shaonirfan.samonline.tv.data.model.FolderContent
import com.shaonirfan.samonline.tv.data.model.NameCleaner
import com.shaonirfan.samonline.tv.data.remote.CircleFtp
import com.shaonirfan.samonline.tv.data.remote.DirectoryScraper
import com.shaonirfan.samonline.tv.data.remote.Servers
import com.shaonirfan.samonline.tv.data.repository.CatalogRepository
import com.shaonirfan.samonline.tv.data.repository.SearchRepository
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.file.Files

/** CircleFTP: sections spread over servers, a dead server, newest titles, posters from the website. */
class CircleFtpTest {
    private val dir = Files.createTempDirectory("circle").toFile()
    private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val saved = Servers.categories
    private val api = CircleFtp.api
    private lateinit var b: String
    @Volatile private var drop = 0
    @Volatile private var asked = 0

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
    private val pages = mapOf(
        "/a/" to listOf("2016/" to "", "2025/" to "", "2026/" to ""),
        "/a/2026/" to listOf("Old One (2026) 1080p WEB-DL x264/" to "2026-01-02 10:00", "New One (2026) 1080p WEB-DL x264/" to "2026-12-20 10:00"),
        "/a/2025/" to listOf("Middle (2025) 1080p BluRay x264/" to "2025-12-30 10:00"),
        "/a/2016/" to listOf("2036 Nexus Dawn (2017) 1080p BluRay x264/" to "2017-01-01 10:00"),
        "/b/" to listOf("(1995) & Before/" to "", "2005/" to ""),
        "/b/2005/" to listOf("Syriana (2005) 1080p BrRip x264/" to "2020-01-01 10:00"),
        "/b/(1995) & Before/" to listOf("1941 (1979) 1080p BluRay x264/" to "2020-01-01 10:00"),
        "/t1/" to listOf("1923 (TV Series 2022-2023)/" to "2026-05-01 10:00"),
        "/t2/" to listOf("24 (TV Series 2001–2010)/" to "2020-05-01 10:00"),
        "/t1/1923 (TV Series 2022-2023)/" to listOf("Season 1 720p/" to "", "Season 1 1080p/" to "", "Season 2 1080p/" to ""),
    )
    private val posts = """[
        {"title":"New One (2020) 1080p","name":"New One","year":"2020","imageSm":"wrong.jpeg"},
        {"title":"New One (2026) 1080p WEB-DL x264","name":"New One","year":"2026","imageSm":"new.jpeg","image":null},
        {"title":"1923 (TV Series 2022-2025)","name":"1923","year":null,"imageSm":"s1923.jpeg"}]"""

    @Before
    fun setUp() {
        kotlin.concurrent.thread(isDaemon = true) {
            while (!server.isClosed) {
                val c = runCatching { server.accept() }.getOrNull() ?: break
                asked++
                if (drop > 0) { drop--; c.setSoLinger(true, 0); c.close(); continue }
                kotlin.concurrent.thread(isDaemon = true) { runCatching { c.use { answer(it) } } }
            }
        }
        b = "http://127.0.0.1:${server.localPort}"
        CircleFtp.api = b
        DirectoryScraper.diskCache = null
        DirectoryScraper.clearMemoryCache()
        Servers.categories = listOf(
            Category("c-m", "Movies · Circle", "http://circle.merged/c-m/", roots = listOf("$b/a/", "$b/b/", "http://127.0.0.1:9/dead/"), circle = true, years = true),
            Category("c-t", "TV · Circle", "http://circle.merged/c-t/", isSeries = true, roots = listOf("$b/t1/", "$b/t2/"), circle = true),
        )
    }

    private fun answer(c: java.net.Socket) {
        val r = c.getInputStream().bufferedReader()
        val raw = r.readLine().split(' ')[1].substringBefore('?')
        while (!r.readLine().isNullOrEmpty()) Unit
        val p = URLDecoder.decode(raw.replace("+", "%2B"), "UTF-8")
        val body = if (p == "/api/posts") """{"posts":$posts}""" else pages[p]?.joinToString("", "<html><table>", "</table></html>") { (n, d) ->
            "<tr><td><a href=\"${enc(n.trimEnd('/'))}/\">${n.replace("&", "&amp;")}</a></td><td>$d</td><td></td></tr>"
        }
        val bytes = body.orEmpty().toByteArray()
        val status = if (body == null) "404 Not Found" else "200 OK"
        c.getOutputStream().run {
            write("HTTP/1.1 $status\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray())
            write(bytes); flush()
        }
    }

    @After
    fun tearDown() {
        server.close()
        Servers.categories = saved
        CircleFtp.api = api
        DirectoryScraper.clearMemoryCache()
    }

    private fun catalog() = CatalogRepository(PosterStore(JsonFileStore(dir, "p.json")), JsonFileStore(dir, "r.json"))

    @Test
    fun oneCategoryOverSeveralServers() = runBlocking {
        val g = catalog().loadFolder(Servers.categories[0].url, "Movies · Circle", null).getOrThrow() as FolderContent.Grid
        assertEquals(listOf("2026", "2025", "2016", "2005", "(1995) & Before"), g.items.map { it.title })
        assertEquals(5, (catalog().loadFolder(Servers.categories[0].url, "x", null, cacheOnly = true).getOrThrow() as FolderContent.Grid).items.size)
        assertEquals("c-m", Servers.categoryFor("$b/b/2005/")?.id)
    }

    @Test
    fun newestFirstOnHome() = runBlocking {
        assertEquals(listOf("New One", "Old One", "Middle ", "2036 Ne"), catalog().categoryRow(Servers.categories[0]).map { it.title.take(7) })
        assertEquals(listOf("1923", "24 ("), catalog().categoryRow(Servers.categories[1]).map { it.title.take(4) })
    }

    @Test
    fun yearLikeTitlesAreTitles() = runBlocking {
        val url = "$b/t1/${enc("1923 (TV Series 2022-2023)")}/"
        assertEquals(3, (catalog().loadFolder(url, "1923 (TV Series 2022-2023)", null).getOrThrow() as FolderContent.Title).seasons.size)
        val search = SearchRepository(JsonFileStore(dir, "i.tsv"), PosterStore(JsonFileStore(dir, "p2.json")))
        search.rebuild()
        search.state.first { it.ready && !it.building }
        delay(50)
        assertTrue(search.search("1923").first().isSeries)
        assertEquals(1, search.search("1941").size)
        assertEquals(1, search.search("nexus dawn").size)
        assertTrue(search.search("2016").none { it.title == "2016" })
        // Saved for the same set of sections: still fresh. Another set: works, but due for a refresh.
        fun reopened() = SearchRepository(JsonFileStore(dir, "i.tsv"), PosterStore(JsonFileStore(dir, "p2.json")))
        reopened().let { it.search("x"); assertTrue(it.state.value.builtAt > 0) }
        Servers.categories = Servers.categories.take(1)
        reopened().let { it.search("x"); assertEquals(0L, it.state.value.builtAt); assertTrue(it.state.value.ready) }
    }

    @Test
    fun postersFromTheWebsite() = runBlocking {
        val c = catalog()
        val f = "$b/a/2026/${enc("New One (2026) 1080p WEB-DL x264")}/"
        assertEquals("$b/uploads/new.jpeg", c.posterFor(f))
        assertEquals("$b/uploads/new.jpeg", c.posterFor(f + "New%20One.mkv"))
        assertEquals("$b/uploads/new.jpeg", c.posterFor("$b/a/2026/"))
        assertEquals("$b/uploads/s1923.jpeg", c.posterFor("$b/t1/${enc("1923 (TV Series 2022-2023)")}/Season%201%20720p/"))
        assertNull(c.posterFor("$b/a/2025/${enc("Middle (2025) 1080p BluRay x264")}/"))
        CircleFtp.api = "http://127.0.0.1:9"
        val store = PosterStore(JsonFileStore(dir, "p3.json"))
        assertNull(CatalogRepository(store, JsonFileStore(dir, "r3.json")).posterFor(f))
        assertTrue("a website outage isn't remembered as a miss", !store.isKnownMiss(f))
    }

    @Test
    fun names() {
        assertEquals("Liar", CircleFtp.posterQuery("Liar TV Series (2017– )"))
        assertEquals("Kaiju No. 8", CircleFtp.posterQuery("Kaiju No. 8 (TV Series 2024-) Anime"))
        assertEquals("(2024)", NameCleaner.displayTitle("(2024) 1080p"))
        assertEquals(16, CircleFtp.categories.map { it.id }.toSet().size)
    }

    @Test
    fun droppedConnections() = runBlocking {
        drop = 1
        DirectoryScraper.list("$b/b/")
        assertTrue("one failure doesn't block the server", DirectoryScraper.list("$b/a/").isSuccess)
        drop = 1
        assertTrue("opening something retries by itself", DirectoryScraper.list("$b/a/2025/", force = true).isSuccess)
        // Nothing listens there: after three failures background work stops asking, the person still can.
        val dead = "http://127.0.0.1:9/x"
        repeat(3) { assertTrue(DirectoryScraper.list("$dead$it/").isFailure) }
        assertEquals("Can't reach the server", DirectoryScraper.list("${dead}4/").exceptionOrNull()?.message)
        assertTrue(DirectoryScraper.list("${dead}5/", force = true).exceptionOrNull() is java.net.ConnectException)
    }
}
