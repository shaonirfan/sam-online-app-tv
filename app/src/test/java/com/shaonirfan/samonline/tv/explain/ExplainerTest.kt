package com.shaonirfan.samonline.tv.explain

import com.shaonirfan.samonline.tv.data.explain.ExplainCache
import com.shaonirfan.samonline.tv.data.explain.ExplainPrompts
import com.shaonirfan.samonline.tv.data.explain.ExplainRunner
import com.shaonirfan.samonline.tv.data.explain.ExplainWork
import com.shaonirfan.samonline.tv.data.explain.Explained
import com.shaonirfan.samonline.tv.data.explain.Gemini
import com.shaonirfan.samonline.tv.data.explain.GeminiException
import com.shaonirfan.samonline.tv.data.explain.MovieContext
import com.shaonirfan.samonline.tv.data.explain.Srt
import com.shaonirfan.samonline.tv.data.local.KeyPage
import com.shaonirfan.samonline.tv.player.ExplainSession
import com.shaonirfan.samonline.tv.player.lineAt
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.HttpURLConnection
import java.net.ServerSocket
import java.net.URL
import java.nio.file.Files
import kotlin.concurrent.thread

/**
 * src/test/resources/explainer holds what the Subtitle Explainer web app itself read, sent to Gemini
 * and wrote for in.srt; the app has to do exactly the same.
 */
class ExplainerTest {
    private fun res(name: String) = javaClass.getResource("/explainer/$name")!!.readText()
    private val items = Srt.parse(res("in.srt"))
    private val friends = MovieContext("Friends \"S1\"", "Six friends.", "Sarcasm", "Ross & Rachel")

    @Test
    fun readsSrtLikeTheWebApp() {
        val a = JSONArray(res("expected_items.json"))
        assertEquals(a.length(), items.size)
        items.forEachIndexed { i, it ->
            val o = a.getJSONObject(i)
            assertEquals(listOf(o.getString("id"), o.getString("startTime"), o.getString("endTime"), o.getString("text")), listOf(it.id, it.startTime, it.endTime, it.text))
        }
    }

    @Test
    fun writesSrtLikeTheWebApp() {
        val done = items.filterIndexed { i, _ -> i % 2 == 0 }.associate { it.id to Explained("সহজ ${it.id}", "ব্যাখ্যা \"${it.id}\"") }
        assertEquals(res("expected.srt"), Srt.generate(items, done))
    }

    @Test
    fun sendsTheSameRequests() {
        assertEquals(res("context.json"), ExplainPrompts.context("Friends.S01E01.srt", ExplainPrompts.samples(items)))
        assertEquals(res("explain_bn.json"), ExplainPrompts.explain(items.take(15), friends, "Bangla"))
        assertEquals(res("explain_en.json"), ExplainPrompts.explain(items.take(15), friends, "English"))
    }

    // ------------------------------------------------------------------ a stand-in for Gemini

    private val requests = mutableListOf<String>()
    private var reply: (Int, String) -> Pair<Int, String> = { _, _ -> 200 to "" }
    private val server = ServerSocket(0).also { s ->
        thread(isDaemon = true) {
            while (!s.isClosed) runCatching {
                s.accept().use { c ->
                    val r = c.getInputStream().bufferedReader()
                    val first = r.readLine()
                    var len = 0
                    while (true) { val h = r.readLine(); if (h.isNullOrEmpty()) break; if (h.startsWith("content-length", true)) len = h.substringAfter(':').trim().toInt() }
                    val sb = StringBuilder()
                    while (sb.toString().toByteArray().size < len) sb.append(r.read().toChar())
                    val (code, body) = reply(requests.size, sb.toString()).also { requests += "$first\n$sb" }
                    val b = body.toByteArray()
                    c.getOutputStream().apply { write("HTTP/1.1 $code X\r\nContent-Length: ${b.size}\r\nConnection: close\r\n\r\n".toByteArray()); write(b); flush() }
                }
            }
        }
    }
    private val gemini = Gemini({ "k" }, "http://127.0.0.1:${server.localPort}")
    private val runner = ExplainRunner(gemini, rateWaitMs = 20, retryWaitMs = 20)

    @After
    fun close() = server.close()

    private fun text(t: String) = JSONObject().put("candidates", JSONArray().put(JSONObject().put("content", JSONObject().put("parts", JSONArray().put(JSONObject().put("text", t)))))).toString()
    private fun askedIds(body: String): List<String> {
        val p = JSONObject(body).getJSONArray("contents").getJSONObject(0).getJSONArray("parts").getJSONObject(0).getString("text")
        val a = JSONArray(p.substring(p.indexOf("to process:\n") + 12))
        return (0 until a.length()).map { a.getJSONObject(it).getString("id") }
    }
    private fun isContext(body: String) = "sampling of subtitle" in body
    private fun answer(ids: List<String>) = text(JSONArray(ids.map { JSONObject().put("id", it).put("simplified", "s$it").put("explanation", "e$it") }).toString())
    private val film = text("""{"detectedTitle":"T","synopsis":"S","toneAndStyle":"X","characterRelationships":"R"}""")

    private fun run(start: ExplainWork = ExplainWork(), pos: Long = 0): ExplainWork {
        var w = start
        runBlocking { runner.run(items, "a.srt", "Bangla", start, { pos }) { w = it } }
        return w
    }

    @Test
    fun explainsEverythingStartingAtTheSceneOnScreen() {
        val order = mutableListOf<List<String>>()
        reply = { n, b ->
            when {
                isContext(b) -> 200 to film
                n == 2 -> 429 to """{"error":{"code":429,"message":"Quota","status":"RESOURCE_EXHAUSTED"}}"""
                n == 3 -> 503 to "busy"
                else -> 200 to askedIds(b).also { order += it }.filter { it != "20" }.let(::answer) // line 20 is never answered
            }
        }
        val w = run(pos = Srt.toMs("00:30:00,000"))
        assertTrue(requests[0].startsWith("POST /v1beta/models/gemini-3.1-flash-lite:generateContent"))
        assertEquals("T", w.context?.title)
        assertEquals("the scene at 30:00 comes first", "30", order[0][0])
        val expected = items.filter { it.text.isNotBlank() }.map { it.id }.toSet() - "20"
        assertEquals(expected, w.done.keys)
        assertEquals("a skipped line is asked three times", 3, order.count { "20" in it })
        assertEquals(Explained("s7", "e7"), w.done["7"])

        // Finished lines aren't asked again; stored work survives a restart, and a shift in time.
        val dir = Files.createTempDirectory("ex").toFile()
        ExplainCache(dir).save(items, "Bangla", w)
        val shifted = items.map { it.copy(startTime = "00:00:09,000") }
        assertEquals(w, ExplainCache(dir).load(shifted, "Bangla"))
        assertEquals(ExplainWork(), ExplainCache(dir).load(items, "English"))
        val before = requests.size
        run(w.copy(done = w.done + ("20" to Explained("a", "b"))))
        assertEquals(before, requests.size)
    }

    @Test
    fun stopsForABadKeyAndForTheDailyLimit() {
        reply = { _, _ -> 400 to """{"error":{"message":"API key not valid.","details":[{"reason":"API_KEY_INVALID"}]}}""" }
        assertEquals(GeminiException.Kind.KEY, (runCatching { run() }.exceptionOrNull() as GeminiException).kind)
        assertEquals(1, requests.size)
        reply = { _, b -> if (isContext(b)) 200 to film else 429 to """{"error":{"message":"q","details":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}}""" }
        assertEquals(GeminiException.Kind.DAY, (runCatching { run() }.exceptionOrNull() as GeminiException).kind)
        reply = { _, b -> if (isContext(b)) 200 to film else 200 to text("not json") }
        assertTrue(runCatching { run() }.exceptionOrNull()!!.message!!.contains("couldn't be read"))
    }

    @Test
    fun goesOnWithoutTheFilmWhenItIsNotRecognised() {
        reply = { _, b -> if (isContext(b)) 500 to "x" else 200 to answer(askedIds(b)) }
        val w = run()
        assertNull(w.context)
        assertEquals(items.count { it.text.isNotBlank() }, w.done.size)
        assertTrue(requests.last().contains("Could not auto-detect the cinematic plot summary"))
    }

    // ------------------------------------------------------------------ the rest

    @Test
    fun screenLinesAndOtherFormats() {
        assertEquals("3", lineAt(items, 7_500)?.id)
        assertNull(lineAt(items, 9_000))
        assertEquals("a b", Srt.plain("{\\an8}<i>a</i> <font color=\"#fff\">b</font>"))
        val vtt = Srt.parseVtt("WEBVTT\n\nNOTE x\n\n00:05.500 --> 00:07.000 align:start\nHi\n\n01:00:00.000 --> 01:00:01.000\nBye\n")
        assertEquals(listOf("00:00:05,500", "01:00:00,000"), vtt.map { it.startTime })
        assertEquals(7_000, vtt[0].endMs)
        assertEquals(listOf("1", "2"), Srt.parse("4\n00:00:01,000 --> 00:00:02,000\na\n\n4\n00:00:03,000 --> 00:00:04,000\nb\n").map { it.id })
        assertTrue(ExplainSession.looksEnglish(items))
        assertFalse(ExplainSession.looksEnglish(Srt.parse("1\n00:00:01,000 --> 00:00:02,000\nতুমি কেমন আছো?\n")))
    }

    @Test
    fun keyPageTakesAPastedKey() {
        var got = ""
        val page = KeyPage { k -> got = k; if (k == "good+key/1") null else "Gemini <says> no" }
        fun post(form: String?): String = (URL("http://127.0.0.1:${page.port}/").openConnection() as HttpURLConnection).run {
            if (form != null) { doOutput = true; outputStream.use { it.write(form.toByteArray()) } }
            inputStream.use { it.readBytes().decodeToString() }
        }
        assertTrue(post(null).contains("Paste the key"))
        assertTrue(post("key=bad").contains("Gemini &lt;says> no"))
        assertTrue(post("key=+good%2Bkey%2F1+").contains("Saved"))
        assertEquals("good+key/1", got)
        page.close()
    }
}
