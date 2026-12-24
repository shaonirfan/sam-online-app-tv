package com.shaonirfan.samonline.tv.data

import com.shaonirfan.samonline.tv.data.local.JsonFileStore
import com.shaonirfan.samonline.tv.data.local.PosterStore
import com.shaonirfan.samonline.tv.data.model.Category
import com.shaonirfan.samonline.tv.data.model.FolderContent
import com.shaonirfan.samonline.tv.data.model.NameCleaner
import com.shaonirfan.samonline.tv.data.remote.DirectoryScraper
import com.shaonirfan.samonline.tv.data.remote.Servers
import com.shaonirfan.samonline.tv.data.repository.CatalogRepository
import com.shaonirfan.samonline.tv.data.repository.SearchRepository
import com.shaonirfan.samonline.tv.data.repository.Versions
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.file.Files
import kotlin.concurrent.thread

/** DHAKA-FLIX and CircleFTP as one library (same cases as tizen/test/versions.test.js). */
class VersionsTest {
    private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val b = "http://127.0.0.1:${server.localPort}"
    private val saved = Servers.categories
    private val dir = Files.createTempDirectory("ver").toFile()
    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
    private val bb = "/ds/TV Series ★ A — L/Breaking Bad (TV Series 2008–2013) 720p/"
    private val cb = "/cs/Breaking Bad TV Series (2008-2014)/"
    private val dirs = mapOf(
        "/d/" to listOf("(2024) 1080p/", "(1995) & Before/"), "/d/(1995) & Before/" to emptyList(),
        "/d/(2024) 1080p/" to listOf("Dune Part Two (2024) 1080p/", "Only Dhaka (2024) 720p/"),
        "/d/(2024) 1080p/Dune Part Two (2024) 1080p/" to listOf("poster.jpg", "Dune.Part.Two.2024.mkv"),
        "/d/(2024) 1080p/Only Dhaka (2024) 720p/" to listOf("a.mkv"),
        "/c/" to listOf("2024/", "2023/"), "/c/2023/" to listOf("Older (2023) 1080p BluRay x264/"),
        "/c/2024/" to listOf("Dune.Part.Two.2024.2160p.WEB-DL.x265/", "Only Circle (2024) 1080p WEB-DL x264/"),
        "/ds/" to listOf("TV Series ★ A — L/"), "/ds/TV Series ★ A — L/" to listOf("Breaking Bad (TV Series 2008–2013) 720p/", "Dark (2017)/"),
        bb to listOf("Season 1/", "Season 2/"), bb + "Season 1/" to listOf("Breaking.Bad.S01E01.mkv", "Breaking.Bad.S01E02.mkv"),
        bb + "Season 2/" to listOf("Breaking.Bad.S02E01.mkv", "Breaking.Bad.S02E02.mkv"),
        "/cs/" to listOf("Breaking Bad TV Series (2008-2014)/", "Kaiju (TV Series 2024-)/"),
        cb to listOf("Season 1 1080p/", "Season 2 1080p/"), cb + "Season 2 1080p/" to listOf("bb.s02e02.1080p.mkv"), cb + "Season 1 1080p/" to listOf("bb.s01e01.1080p.mkv"),
    )

    @Before
    fun setUp() {
        thread(isDaemon = true) {
            while (!server.isClosed) {
                val c = runCatching { server.accept() }.getOrNull() ?: break
                thread(isDaemon = true) {
                    runCatching {
                        c.use {
                            val r = c.getInputStream().bufferedReader()
                            val p = URLDecoder.decode(r.readLine().split(' ')[1].replace("+", "%2B"), "UTF-8")
                            while (!r.readLine().isNullOrEmpty()) Unit
                            val body = dirs[p]?.joinToString("", "<table>", "</table>") { n -> "<tr><td><a href=\"${enc(n.trimEnd('/'))}${if (n.endsWith("/")) "/" else ""}\">${n.replace("&", "&amp;")}</a></td><td>2026-05-01 10:00</td></tr>" }
                            val bytes = body.orEmpty().toByteArray()
                            c.getOutputStream().run {
                                write("HTTP/1.1 ${if (body == null) "404 Not Found" else "200 OK"}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray()); write(bytes); flush()
                            }
                        }
                    }
                }
            }
        }
        DirectoryScraper.diskCache = null
        DirectoryScraper.clearMemoryCache()
        fun circle(id: String, name: String, p: String, years: Boolean = false, series: Boolean = false) = Category(id, name, b + p, series, listOf(b + p), circle = true, years = years)
        Servers.categories = listOf(
            Category("english", "English Movies", "$b/d/"), Category("series", "TV & Web Series", "$b/ds/", isSeries = true),
            circle("c-english", "English Movies · Circle", "/c/", years = true), circle("c-series", "TV Series · Circle", "/cs/", series = true), circle("c-docu", "Documentary · Circle", "/dead/"),
        )
    }

    @After
    fun tearDown() {
        server.close()
        Servers.categories = saved
        DirectoryScraper.clearMemoryCache()
    }

    private val catalog = CatalogRepository(PosterStore(JsonFileStore(dir, "p.json")), JsonFileStore(dir, "r.json"))

    @Test
    fun keys() {
        fun k(s: String) = NameCleaner.titleKey(s)
        assertEquals(k("Dune.Part.Two.2024.1080p.WEB-DL.x265"), k("Dune Part Two (2024) 720p [Dual Audio]"))
        assertEquals(k("1923 (TV Series 2022-2023)"), k("1923 (TV Series 2022–2025) [Dual Audio] [Hin+Eng]"))
        assertEquals(k("Liar TV Series (2017– )"), k("Liar (TV Series 2017-)"))
        assertEquals(k("2012 (2009) 1080p"), k("2012 (2009) BluRay 720p"))
        assertNotEquals(k("Luca (2019) Malayalam"), k("Luca (2021) 1080p"))
        assertEquals(k("WALL·E (2008) 1080p BluRay [Dual Audio]"), k("Wall-E (2008) 720p (Dual Audio)"))
        assertNull(k("No Year Here"))
        assertEquals(
            listOf("2024", "2024", "1995 & Before", "1994 & Before", null, null, null),
            listOf("(2024) 1080p", "2024", "(1995) & Before", "1994& Before", "2012 (2009) 1080p", "1917 One Year (2017)", "Arabic").map(Versions::shelfOf),
        )
        assertEquals("CircleFTP · 1080p WEB-DL · Hindi+Telugu", Versions.label("ENE Repeat (2026) 1080p WEB-DL [Dual Audio] [Hindi+Telugu] x264", "$b/c/"))
    }

    @Test
    fun mergedCategories() = runBlocking {
        assertEquals(listOf("English Movies" to 2, "TV & Web Series" to 2, "Documentary" to 1), Servers.shown.map { it.name to it.members.size })
        val top = catalog.loadFolder(Servers.shown[0].url, "English Movies", null).getOrThrow() as FolderContent.Grid
        assertEquals(listOf("2024", "2023", "1995 & Before"), top.items.map { it.title })
        val y = (catalog.loadFolder(top.items[0].url, "2024", null).getOrThrow() as FolderContent.Grid).items
        assertEquals(listOf("Dune Part T", "Only Circle", "Only Dhaka "), y.map { it.title.take(11) })
        assertTrue(y[0].url.contains("/d/"))
        assertEquals(listOf("DHAKA-FLIX · 1080p", "CircleFTP · 2160p WEB-DL"), Versions.of(y[0].url, y[0].title).map { it.label })
        assertEquals(1, Versions.of(y[1].url, y[1].title).size)
        val tv = catalog.loadFolder(Servers.shown[1].url, "TV", null).getOrThrow() as FolderContent.Grid
        assertEquals(listOf("Kaiju", "Dark ", "Break"), tv.items.map { it.title.take(5) })
        assertEquals(1, catalog.categoryRow(Servers.shown[0]).count { it.title.contains("dune", true) })
        // Also from the saved listings alone.
        assertTrue(catalog.loadFolder(top.items[0].url, "2024", null, cacheOnly = true).isSuccess)
    }

    @Test
    fun searchShowsCommonTitlesOnce() = runBlocking {
        val search = SearchRepository(JsonFileStore(dir, "i.tsv"), PosterStore(JsonFileStore(dir, "p2.json")))
        search.rebuild()
        search.state.first { it.ready && !it.building }
        val s = search.search("dune")
        assertEquals(1, s.size)
        assertTrue(s[0].onBoth && s[0].url.contains("/d/"))
        assertEquals("English Movies", s[0].subtitle)
        assertEquals(1, search.search("breaking bad").size)
        val v = Versions.of("$b/ds/${enc("TV Series ★ A — L")}/${enc("Breaking Bad (TV Series 2008–2013) 720p")}/", "")
        assertEquals(listOf("DHAKA-FLIX", "CircleFTP"), v.map { it.server })
    }
}
