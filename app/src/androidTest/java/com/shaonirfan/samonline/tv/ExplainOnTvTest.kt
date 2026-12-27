package com.shaonirfan.samonline.tv

import android.content.ContentUris
import android.os.Build
import android.provider.MediaStore
import android.view.KeyEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Configurator
import androidx.test.uiautomator.UiDevice
import com.shaonirfan.samonline.tv.data.explain.Gemini
import com.shaonirfan.samonline.tv.player.PlayItem
import com.shaonirfan.samonline.tv.player.PlaybackQueue
import com.shaonirfan.samonline.tv.player.PlayerScreen
import com.shaonirfan.samonline.tv.ui.components.LocalAppContainer
import com.shaonirfan.samonline.tv.ui.screens.settings.SettingsScreen
import com.shaonirfan.samonline.tv.ui.theme.SamOnlineTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/** Plays a video and explains its subtitle with the remote only. The host runs tools/mock_gemini.py 8767 <folder>. */
@RunWith(AndroidJUnit4::class)
class ExplainOnTvTest {
    private val inst = InstrumentationRegistry.getInstrumentation()
    private val tv = UiDevice.getInstance(inst)
    private val host = "http://10.0.2.2:8767"
    private var n = 0

    init {
        // A playing video is never idle; waiting for that only makes what is read out of date.
        Configurator.getInstance().waitForIdleTimeout = 0
    }

    private fun shot(name: String) {
        tv.executeShellCommand("mkdir -p /data/local/tmp/shots")
        tv.executeShellCommand("screencap -p /data/local/tmp/shots/${"%02d".format(++n)}-$name.png")
    }

    private fun key(code: Int, times: Int = 1) = repeat(times) { tv.pressKeyCode(code); Thread.sleep(250) }
    private fun waitFor(text: String, ms: Long = 20_000) {
        val end = System.currentTimeMillis() + ms
        while (System.currentTimeMillis() < end) {
            // Drops the cached screen texts, which can be older than what is shown.
            inst.uiAutomation.run { serviceInfo = serviceInfo }
            if (tv.hasObject(By.textContains(text))) return
            Thread.sleep(300)
        }
        shot("missing")
        throw AssertionError("'$text' did not appear")
    }

    /** Opens the subtitle menu with the Captions key; it starts on the subtitle in use, [down] rows above the wanted one. */
    private fun menu(label: String, down: Int) {
        key(KeyEvent.KEYCODE_CAPTIONS)
        waitFor(label)
        Thread.sleep(1_500)
        key(KeyEvent.KEYCODE_DPAD_DOWN, down)
        Thread.sleep(500)
        shot("menu")
        key(KeyEvent.KEYCODE_DPAD_CENTER)
    }

    private fun paste(k: String) = (URL("http://127.0.0.1:8088/").openConnection() as HttpURLConnection).run {
        doOutput = true
        outputStream.use { it.write("key=$k".toByteArray()) }
        inputStream.use { it.readBytes().decodeToString() }
    }

    private fun savedFile(): String {
        val c = inst.targetContext
        if (Build.VERSION.SDK_INT < 29) return File(c.getExternalFilesDir("Download"), "Movie.2020_explained.bn.srt").readText()
        c.contentResolver.query(MediaStore.Downloads.EXTERNAL_CONTENT_URI, arrayOf("_id", "_display_name", "relative_path"), null, null, null)!!.use {
            assertTrue("one file", it.count == 1 && it.moveToFirst())
            assertEquals("Movie.2020_explained.bn.srt", it.getString(1))
            assertEquals("Download/SAM Online TV/", it.getString(2))
            return c.contentResolver.openInputStream(ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, it.getLong(0)))!!.use { f -> f.readBytes().decodeToString() }
        }
    }

    @Test
    fun explainsWhileTheVideoPlays() {
        val container = (inst.targetContext.applicationContext as SamOnlineApp).container
        container.gemini = Gemini({ container.settings.geminiKey }, host)
        container.settings.geminiKey = ""
        val screen = mutableStateOf(0)
        PlaybackQueue.set(listOf(PlayItem("$host/Movie.2020.mp4", "Movie", "Movie (2020)", "$host/", null)), 0, 0)
        val scenario = ActivityScenario.launch(ComponentActivity::class.java)
        scenario.onActivity { a ->
            a.setContent {
                CompositionLocalProvider(LocalAppContainer provides container) {
                    SamOnlineTheme { when (screen.value) { 0 -> SettingsScreen(); 1 -> PlayerScreen({}); else -> Unit } }
                }
            }
        }
        waitFor("Subtitle explanation (Gemini)")
        shot("settings")
        inst.runOnMainSync { screen.value = 1 }
        Thread.sleep(15_000) // playing, tracks known, controls hidden

        menu("Explain in Bangla", 1)
        waitFor("Gemini API key")
        Thread.sleep(1500)
        shot("key")
        assertTrue(paste("bad").contains("accept this API key"))
        assertTrue(paste("good-key").contains("Saved"))
        assertEquals("good-key", container.settings.geminiKey)

        waitFor("সে মারা গেছে")
        shot("explanation")
        // Paused, the controls stay up and the work goes on.
        key(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)
        waitFor("Explaining in Bangla", 10_000)
        shot("controls")
        waitFor("Explanation ready · saved in ", 90_000)
        shot("ready")
        val saved = savedFile()
        assertTrue(saved, saved.startsWith("1\n00:00:00,000 --> 00:00:04,000\n<i>He kicked the bucket</i>, didn't he? (1)\n<font color=\"#fbbf24\"><i>💡 সে মারা গেছে"))
        assertEquals(60, Regex("💡").findAll(saved).count())

        // Opened again: comes back by itself, from what was kept.
        inst.runOnMainSync { screen.value = 2 }
        Thread.sleep(1_000)
        inst.runOnMainSync { screen.value = 1 }
        waitFor("সে মারা গেছে", 10_000)
        menu("Explanation off", 3)
        Thread.sleep(2_000)
        inst.uiAutomation.run { serviceInfo = serviceInfo }
        assertFalse(tv.hasObject(By.textContains("সে মারা গেছে")))
        shot("off")
        scenario.close()
    }
}
