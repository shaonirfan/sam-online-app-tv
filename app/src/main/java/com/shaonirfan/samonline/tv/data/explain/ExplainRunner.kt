package com.shaonirfan.samonline.tv.data.explain

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

/** Everything known so far about one subtitle file in one language. */
data class ExplainWork(val context: MovieContext? = null, val done: Map<String, Explained> = emptyMap())

/**
 * The web app's batch loop: work out the film first, then 15 lines at a time, and wait 16.5 s when
 * the limit per minute is hit. One difference: batches start at the line being watched, so the
 * scene on screen is explained first and the start of the film last.
 */
class ExplainRunner(
    private val gemini: Gemini,
    private val rateWaitMs: Long = 16_500,
    private val retryWaitMs: Long = 5_000,
) {
    /** Returns when every line is explained; throws [GeminiException] when it can't go on. */
    suspend fun run(
        items: List<SubItem>,
        fileName: String,
        language: String,
        start: ExplainWork,
        positionMs: () -> Long,
        onWait: (Boolean) -> Unit = {},
        onWork: suspend (ExplainWork) -> Unit,
    ) {
        var work = start
        val misses = HashMap<String, Int>()
        if (next(items, work.done, misses, 0).isEmpty()) return
        var context = work.context
        if (context == null) {
            context = try {
                attempt(onWait) { gemini.context(fileName, items) }.also { work = work.copy(context = it); onWork(work) }
            } catch (e: GeminiException) {
                if (e.kind != GeminiException.Kind.OTHER) throw e
                MovieContext.unknown(fileName)
            }
        }
        while (true) {
            val batch = next(items, work.done, misses, positionMs())
            if (batch.isEmpty()) return
            val answers = attempt(onWait) { gemini.explain(batch, context, language) }
            // Lines the model skipped are asked again, but not for ever.
            batch.filter { it.id !in answers }.forEach { misses[it.id] = (misses[it.id] ?: 0) + 1 }
            work = work.copy(done = work.done + answers)
            onWork(work)
            delay(150)
        }
    }

    private suspend fun <T> attempt(onWait: (Boolean) -> Unit, block: suspend () -> T): T {
        var failures = 0
        while (true) {
            try {
                return block().also { onWait(false) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val g = e as? GeminiException
                when (g?.kind) {
                    GeminiException.Kind.KEY, GeminiException.Kind.DAY -> throw g
                    GeminiException.Kind.RATE -> { onWait(true); delay(rateWaitMs) }
                    else -> {
                        if (++failures >= 3) throw g ?: GeminiException(
                            if (e is java.io.IOException) "Couldn't reach Gemini. Is this TV connected to the internet?" else "Gemini sent an answer that couldn't be read",
                            GeminiException.Kind.OTHER,
                        )
                        delay(retryWaitMs)
                    }
                }
            }
        }
    }

    companion object {
        const val BATCH = 15

        /** The next lines to explain, from the one at [positionMs] on, then from the start. */
        fun next(items: List<SubItem>, done: Map<String, Explained>, misses: Map<String, Int>, positionMs: Long): List<SubItem> {
            val pending = items.filter { it.text.isNotBlank() && it.id !in done && (misses[it.id] ?: 0) < 3 }
            return pending.filter { it.endMs >= positionMs }.ifEmpty { pending }.take(BATCH)
        }
    }
}
