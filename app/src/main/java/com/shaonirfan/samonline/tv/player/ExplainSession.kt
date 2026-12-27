package com.shaonirfan.samonline.tv.player

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.shaonirfan.samonline.tv.AppContainer
import com.shaonirfan.samonline.tv.TestLog
import com.shaonirfan.samonline.tv.data.explain.ExplainRunner
import com.shaonirfan.samonline.tv.data.explain.ExplainWork
import com.shaonirfan.samonline.tv.data.explain.Explained
import com.shaonirfan.samonline.tv.data.explain.GeminiException
import com.shaonirfan.samonline.tv.data.explain.Srt
import com.shaonirfan.samonline.tv.data.explain.SubItem
import com.shaonirfan.samonline.tv.data.model.NameCleaner
import com.shaonirfan.samonline.tv.data.remote.OpenSubtitlesClient
import com.shaonirfan.samonline.tv.data.remote.Servers
import com.shaonirfan.samonline.tv.data.remote.SubtitleSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL

/** Explains the current video's English subtitle in the background and hands the lines to the screen. */
class ExplainSession(
    private val container: AppContainer,
    private val scope: CoroutineScope,
    private val positionMs: () -> Long,
    /** A subtitle was fetched online because the video had none: show it as the first subtitle too. */
    private val onSubtitleFetched: () -> Unit,
) {
    /** "Bangla" / "English", "" while off. */
    var language by mutableStateOf("")
        private set
    var items by mutableStateOf<List<SubItem>>(emptyList())
        private set
    var done by mutableStateOf<Map<String, Explained>>(emptyMap())
        private set
    /** One line for the player's controls. */
    var status by mutableStateOf("")
        private set
    /** Something the person should be told once. */
    var notice by mutableStateOf<String?>(null)

    private var job: Job? = null

    /** A video was opened: goes on with what was chosen for it, or for the episode before it. */
    fun open(item: PlayItem, folderSubs: List<SubtitleSource>) {
        val chosen = container.explain.language(item.url) ?: language
        stop()
        if (chosen.isNotEmpty() && container.gemini.hasKey) start(item, folderSubs, chosen)
    }

    fun choose(item: PlayItem, folderSubs: List<SubtitleSource>, newLanguage: String) {
        container.explain.setLanguage(item.url, newLanguage)
        stop()
        language = newLanguage
        if (newLanguage.isNotEmpty()) start(item, folderSubs, newLanguage)
    }

    /** The video's subtitle was changed or moved in time. */
    fun restart(item: PlayItem, folderSubs: List<SubtitleSource>) {
        val l = language
        if (l.isNotEmpty()) { stop(); start(item, folderSubs, l) }
    }

    fun stop() {
        job?.cancel()
        items = emptyList()
        done = emptyMap()
        status = ""
    }

    private fun start(item: PlayItem, folderSubs: List<SubtitleSource>, lang: String) {
        language = lang
        status = "Explanation: looking for an English subtitle…"
        job = scope.launch {
            try {
                val subs = subtitle(item, folderSubs)
                val name = NameCleaner.decode(item.url.substringAfterLast('/')).substringBeforeLast('.')
                val cache = container.explain.cache
                var work: ExplainWork = withContext(Dispatchers.IO) { cache.load(subs, lang) }
                items = subs
                done = work.done
                TestLog.mark("explain_start", "language" to lang, "lines" to subs.size, "cached" to work.done.size)
                status = progress()
                ExplainRunner(container.gemini).run(
                    subs, "$name.srt", lang, work, positionMs,
                    onWait = { waiting -> status = if (waiting) progress() + " · waiting for Gemini's limit" else progress() },
                ) { w ->
                    withContext(Dispatchers.IO) { cache.save(subs, lang, w) }
                    work = w
                    done = w.done
                    status = progress()
                    TestLog.mark("explain_progress", "done" to w.done.size, "lines" to subs.size)
                }
                val file = name.replace(Regex("""[\\/:*?"<>|]+"""), "_") + "_explained" + (if (lang == "Bangla") ".bn" else ".en") + ".srt"
                val saved = withContext(Dispatchers.IO) { container.explain.export(file, Srt.generate(subs, work.done)) }
                TestLog.mark("explain_done", "done" to work.done.size, "lines" to subs.size, "saved" to (saved != null))
                status = if (saved != null) "Explanation ready · saved in $saved" else "Explanation ready"
                if (saved == null) notice = "The explanation is ready, but the .srt file couldn't be saved"
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val message = e.message ?: "The explanation stopped"
                TestLog.mark("explain_error", "message" to message)
                status = "Explanation stopped: $message"
                notice = if ((e as? GeminiException)?.kind == GeminiException.Kind.KEY) "$message. Change it in Settings → Subtitle explanation." else message
            }
        }
    }

    private fun progress() = "Explaining in $language: ${done.size} of ${items.count { it.text.isNotBlank() }} lines"

    /** The downloaded subtitle, then an English one in the video's folder, then the best match online. */
    private suspend fun subtitle(item: PlayItem, folderSubs: List<SubtitleSource>): List<SubItem> {
        val repo = container.onlineSubtitles
        repo.cached(item.url)?.let { f ->
            val items = withContext(Dispatchers.IO) { Srt.parse(f.readText()) }
            if (items.isNotEmpty()) return items
        }
        for (s in folderSubs.filter { it.language == "en" } + folderSubs.filter { it.language == "und" }) {
            val vtt = s.mimeType == "text/vtt"
            if (!vtt && s.mimeType != "application/x-subrip") continue
            val text = withContext(Dispatchers.IO) { runCatching { fetch(s.url) }.getOrNull() } ?: continue
            val items = if (vtt) Srt.parseVtt(text) else Srt.parse(text)
            if (items.isNotEmpty() && looksEnglish(items)) return items
        }
        if (!repo.isConfigured) throw IllegalStateException("This video has no English subtitle file")
        val best = repo.search(item.url, item.seriesTitle).firstOrNull { !it.otherFilm }
            ?: throw IllegalStateException("No English subtitle was found for this film")
        val (file, _) = repo.download(best, item.url)
        val items = withContext(Dispatchers.IO) { Srt.parse(file.readText()) }
        check(items.isNotEmpty()) { "The English subtitle found online is empty" }
        onSubtitleFetched()
        return items
    }

    private fun fetch(url: String): String {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 8_000
            readTimeout = 20_000
            setRequestProperty("User-Agent", Servers.USER_AGENT)
        }
        return try {
            check(conn.responseCode in 200..299)
            OpenSubtitlesClient.decode(conn.inputStream.use { it.readBytes() })
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        /** Unlabelled files can be in any language; Bangla, Hindi, Arabic… are recognised by their letters. */
        fun looksEnglish(items: List<SubItem>): Boolean {
            val letters = items.asSequence().take(200).flatMap { it.text.asSequence() }.filter { it.isLetter() }.toList()
            return letters.isEmpty() || letters.count { it < '\u0250' } > letters.size * 0.8
        }
    }
}
