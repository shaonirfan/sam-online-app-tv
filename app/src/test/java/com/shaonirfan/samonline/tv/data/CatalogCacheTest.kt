package com.shaonirfan.samonline.tv.data

import com.shaonirfan.samonline.tv.data.local.JsonFileStore
import com.shaonirfan.samonline.tv.data.local.LanguageChoices
import com.shaonirfan.samonline.tv.data.local.ListingDiskCache
import com.shaonirfan.samonline.tv.data.local.PosterStore
import com.shaonirfan.samonline.tv.data.model.Category
import com.shaonirfan.samonline.tv.data.model.EntryType
import com.shaonirfan.samonline.tv.data.model.FolderContent
import com.shaonirfan.samonline.tv.data.model.RemoteEntry
import com.shaonirfan.samonline.tv.data.remote.DirectoryScraper
import com.shaonirfan.samonline.tv.data.remote.Servers
import com.shaonirfan.samonline.tv.data.repository.CatalogRepository
import com.shaonirfan.samonline.tv.data.update.UpdateManager
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.nio.file.Files

/** Saved listings: instant cache-first screens and offline browsing (v1.1.0). */
class CatalogCacheTest {
    private val base = System.getenv("FAKEFLIX").orEmpty()
    private val dir = Files.createTempDirectory("lst").toFile()

    @After
    fun tearDown() {
        DirectoryScraper.diskCache = null
        DirectoryScraper.clearMemoryCache()
    }

    @Test
    fun diskCacheRoundTrip() {
        val cache = ListingDiskCache(dir)
        val entries = listOf(
            RemoteEntry("Season 1", "http://s/a/Season%201/", EntryType.FOLDER, 1700000000000, "", 0),
            RemoteEntry("Ep\t1.mkv", "http://s/a/ep1.mkv", EntryType.VIDEO, 0, "444 MB", 1),
        )
        cache.put("http://s/a/", entries)
        val back = ListingDiskCache(dir).get("http://s/a/")!!
        assertEquals(2, back.entries.size)
        assertEquals("Ep 1.mkv", back.entries[1].name) // tabs can't break the file
        assertEquals("444 MB", back.entries[1].sizeLabel)
        assertEquals(EntryType.FOLDER, back.entries[0].type)
        assertEquals(null, cache.get("http://s/other/"))
    }

    @Test
    fun offlineFallsBackToSavedListing() = runBlocking {
        DirectoryScraper.diskCache = ListingDiskCache(dir)
        val dead = "http://127.0.0.1:9/DHAKA-FLIX-X/Movies/" // nothing listens on port 9
        DirectoryScraper.diskCache!!.put(dead, listOf(RemoteEntry("Saved Movie (2020)", dead + "Saved%20Movie/", EntryType.FOLDER)))
        val r = DirectoryScraper.list(dead, 2_000)
        assertTrue("falls back to the saved listing: $r", r.isSuccess)
        assertEquals("Saved Movie (2020)", r.getOrThrow().single().name)
        assertTrue(DirectoryScraper.list("http://127.0.0.1:9/never/", 2_000).isFailure)
    }

    @Test
    fun cacheFirstFolderLoad() = runBlocking {
        assumeTrue("FAKEFLIX not set", base.isNotBlank())
        Servers.categories = listOf(Category("series", "TV & Web Series", "$base/DHAKA-FLIX-12/TV-WEB-Series/", isSeries = true))
        DirectoryScraper.clearMemoryCache()
        DirectoryScraper.diskCache = ListingDiskCache(dir)
        val catalog = CatalogRepository(PosterStore(JsonFileStore(dir, "p.json")), JsonFileStore(dir, "r.json"))
        val bb = "$base/DHAKA-FLIX-12/TV-WEB-Series/TV%20Series%20%E2%98%85%20A%20%E2%80%94%20L/Breaking%20Bad%20%28TV%20Series%202008%E2%80%932013%29%20720p/"

        // Never opened: nothing saved yet.
        assertTrue(catalog.loadFolder(bb, "Breaking Bad", null, cacheOnly = true).isFailure)

        val fresh = catalog.loadFolder(bb, "Breaking Bad", null).getOrThrow() as FolderContent.Title
        val eps = catalog.episodes(fresh.seasons.first()).getOrThrow()

        // After a restart (memory gone), the saved copy rebuilds the same screen with no network.
        DirectoryScraper.clearMemoryCache()
        val saved = catalog.loadFolder(bb, "Breaking Bad", null, cacheOnly = true).getOrThrow() as FolderContent.Title
        assertEquals(fresh.seasons, saved.seasons)
        assertEquals(eps, catalog.episodes(saved.seasons.first(), cacheOnly = true).getOrThrow())
        assertFalse(DirectoryScraper.diskCache!!.count() == 0)
    }

    @Test
    fun updateVersionCompare() {
        assertEquals("1.1.0", UpdateManager.versionOf("v1.1.0-13"))
        assertTrue(UpdateManager.isNewer("1.1.0", "1.0.6"))
        assertTrue(UpdateManager.isNewer("1.0.10", "1.0.9"))
        assertFalse(UpdateManager.isNewer("1.0.6", "1.0.6"))
        assertFalse(UpdateManager.isNewer("1.0.5", "1.1.0"))
    }

    @Test
    fun languageChoicesCycle() {
        assertEquals("en", LanguageChoices.next(LanguageChoices.subtitles, ""))
        assertEquals("", LanguageChoices.next(LanguageChoices.subtitles, LanguageChoices.subtitles.last().first))
        assertEquals("Japanese", LanguageChoices.name(LanguageChoices.audio, "ja"))
    }
}
