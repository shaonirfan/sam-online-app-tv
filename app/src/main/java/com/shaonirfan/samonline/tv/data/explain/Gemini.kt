package com.shaonirfan.samonline.tv.data.explain

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** What Gemini worked out about the film from the file name and 30 sample lines. */
data class MovieContext(val title: String, val synopsis: String, val tone: String, val relationships: String) {
    companion object {
        /** Used when the film couldn't be recognised (same words as the web app). */
        fun unknown(fileName: String) = MovieContext(
            title = fileName.replace(Regex("(?i)\\.srt$"), "").replace(Regex("[-_]"), " "),
            synopsis = "Could not auto-detect the cinematic plot summary. The AI will explain dialogues using standard colloquial language cues.",
            tone = "Conversational dialogues with potential idiomatic details.",
            relationships = "General dialogical character interactions.",
        )
    }
}

class GeminiException(message: String, val kind: Kind) : Exception(message) {
    /** RATE: wait and go on. DAY / KEY: stop. OTHER: worth another try. */
    enum class Kind { RATE, DAY, KEY, OTHER }
}

class Gemini(
    private val key: () -> String,
    private val baseUrl: String = "https://generativelanguage.googleapis.com",
) {
    val hasKey: Boolean get() = key().isNotBlank()

    suspend fun context(fileName: String, items: List<SubItem>): MovieContext {
        val o = JSONObject(generate(ExplainPrompts.context(fileName, ExplainPrompts.samples(items))))
        return MovieContext(o.optString("detectedTitle"), o.optString("synopsis"), o.optString("toneAndStyle"), o.optString("characterRelationships"))
    }

    suspend fun explain(items: List<SubItem>, ctx: MovieContext, language: String): Map<String, Explained> {
        val a = JSONArray(generate(ExplainPrompts.explain(items, ctx, language)))
        val asked = items.mapTo(HashSet()) { it.id }
        return (0 until a.length()).mapNotNull { a.optJSONObject(it) }
            .filter { it.optString("id") in asked && it.optString("simplified").isNotEmpty() }
            .associate { it.optString("id") to Explained(it.optString("simplified"), it.optString("explanation")) }
    }

    /** Asks Google whether [candidate] works, without using up a request. */
    suspend fun check(candidate: String) {
        call("GET", "/v1beta/models/$MODEL", null, candidate)
    }

    private suspend fun generate(body: String): String {
        val res = JSONObject(call("POST", "/v1beta/models/$MODEL:generateContent", body, key()))
        val parts = res.optJSONArray("candidates")?.optJSONObject(0)?.optJSONObject("content")?.optJSONArray("parts") ?: JSONArray()
        return (0 until parts.length()).mapNotNull { parts.optJSONObject(it) }
            .filterNot { it.optBoolean("thought") }.joinToString("") { it.optString("text") }.trim()
    }

    private suspend fun call(method: String, path: String, body: String?, apiKey: String): String = withContext(Dispatchers.IO) {
        val conn = (URL(baseUrl + path).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15_000
            readTimeout = 90_000
            setRequestProperty("x-goog-api-key", apiKey)
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
        }
        try {
            body?.let { b -> conn.outputStream.use { it.write(b.toByteArray()) } }
            val code = conn.responseCode
            val text = (if (code in 200..299) conn.inputStream else conn.errorStream)?.use { it.readBytes().decodeToString() }.orEmpty()
            if (code !in 200..299) throw failure(code, text)
            text
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        const val MODEL = "gemini-3.1-flash-lite"

        fun failure(code: Int, body: String): GeminiException {
            val message = runCatching { JSONObject(body).getJSONObject("error").getString("message") }.getOrDefault("")
            return when {
                code == 429 && "PerDay" in body -> GeminiException("Today's Gemini limit is used up. What is explained so far is saved.", GeminiException.Kind.DAY)
                code == 429 || "RESOURCE_EXHAUSTED" in body -> GeminiException("Gemini's limit per minute is reached", GeminiException.Kind.RATE)
                code == 401 || code == 403 || "API_KEY_INVALID" in body || "API key" in message ->
                    GeminiException("Gemini doesn't accept this API key", GeminiException.Kind.KEY)
                else -> GeminiException("Gemini error $code ${message.take(120)}".trim(), GeminiException.Kind.OTHER)
            }
        }
    }
}
