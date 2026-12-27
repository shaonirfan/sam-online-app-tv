package com.shaonirfan.samonline.tv.data.explain

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import com.shaonirfan.samonline.tv.data.local.JsonFileStore
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

/**
 * Finished lines, kept after every batch so nothing is asked twice. Filed under the subtitle's text
 * (not the video), so moving the subtitle in time or changing server keeps them.
 */
class ExplainCache(private val dir: File) {
    private fun store(items: List<SubItem>, language: String) =
        JsonFileStore(dir, sha(language + "\n" + items.joinToString("\n\n") { it.id + "\n" + it.text }) + ".json")

    fun load(items: List<SubItem>, language: String): ExplainWork = runCatching {
        val o = JSONObject(store(items, language).read() ?: return ExplainWork())
        val c = o.optJSONObject("context")
        val d = o.getJSONObject("done")
        ExplainWork(
            c?.let { MovieContext(it.optString("title"), it.optString("synopsis"), it.optString("tone"), it.optString("relationships")) },
            d.keys().asSequence().associateWith { k -> d.getJSONArray(k).let { Explained(it.getString(0), it.getString(1)) } },
        )
    }.getOrDefault(ExplainWork())

    fun save(items: List<SubItem>, language: String, work: ExplainWork) {
        val q = ExplainPrompts::quote
        val text = buildString {
            append("{")
            work.context?.let {
                append(""""context":{"title":${q(it.title)},"synopsis":${q(it.synopsis)},"tone":${q(it.tone)},"relationships":${q(it.relationships)}},""")
            }
            append("\"done\":{")
            work.done.entries.joinTo(this, ",") { (id, e) -> "${q(id)}:[${q(e.simplified)},${q(e.explanation)}]" }
            append("}}")
        }
        store(items, language).write(text)
    }

    companion object {
        fun sha(s: String) = MessageDigest.getInstance("SHA-1").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }.take(24)
    }
}

/** Which videos have explanations switched on, and the finished .srt files in the TV's Download folder. */
class ExplainStore(private val context: Context) {
    private val prefs = context.getSharedPreferences("sam_explain", Context.MODE_PRIVATE)
    val cache = ExplainCache(File(context.filesDir, "explained"))

    /** "Bangla", "English", "" (switched off for this video) or null (never chosen). */
    fun language(videoUrl: String): String? = prefs.getString("on_" + ExplainCache.sha(videoUrl), null)

    fun setLanguage(videoUrl: String, language: String) = prefs.edit().putString("on_" + ExplainCache.sha(videoUrl), language).apply()

    /**
     * Writes Download/SAM Online TV/<name> (the app's own folder on Android 9 and older without the
     * storage permission) and returns the folder to tell the person, or null if it failed.
     * Does nothing if exactly this text was saved before.
     */
    fun export(fileName: String, srt: String): String? {
        val id = "srt_" + ExplainCache.sha(fileName)
        val hash = ExplainCache.sha(srt)
        val old = prefs.getString(id, "").orEmpty()
        if (old.substringBefore('|') == hash) return folder(old.substringAfter('|'))
        val place = runCatching { write(fileName, srt, old.substringAfter('|', "")) }.getOrNull() ?: return null
        prefs.edit().putString(id, "$hash|$place").apply()
        return folder(place)
    }

    private fun folder(place: String) =
        if ("/Android/data/" in place) "Android/data/${context.packageName}/files/Download" else "Download/$FOLDER"

    private fun write(fileName: String, srt: String, previous: String): String {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = context.contentResolver
            if (previous.startsWith("content://")) runCatching { resolver.delete(android.net.Uri.parse(previous), null, null) }
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, fileName)
                // Not "application/x-subrip": some Android versions would add a second extension.
                put(MediaStore.MediaColumns.MIME_TYPE, "application/octet-stream")
                put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/" + FOLDER)
            }
            val uri = checkNotNull(resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values))
            checkNotNull(resolver.openOutputStream(uri)).use { it.write(srt.toByteArray()) }
            return uri.toString()
        }
        @Suppress("DEPRECATION")
        val shared = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), FOLDER)
        shared.mkdirs()
        val dir = shared.takeIf { it.canWrite() } ?: checkNotNull(context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS))
        return File(dir, fileName).apply { writeText(srt) }.absolutePath
    }

    companion object {
        const val FOLDER = "SAM Online TV"
    }
}
