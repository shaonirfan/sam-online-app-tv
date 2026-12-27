package com.shaonirfan.samonline.tv

import android.os.SystemClock
import android.util.Log

/**
 * One-line "ready" markers for the on-device test script (tools/tv-test/run_test.sh).
 * The script waits for these in logcat instead of guessing with fixed delays, then checks
 * the facts they carry (titles, sizes, counts). Format: `key=value` pairs, values URL-free.
 */
object TestLog {
    const val TAG = "SamTvTest"
    private val start = runCatching { SystemClock.elapsedRealtime() }.getOrDefault(0L)

    fun mark(event: String, vararg fields: Pair<String, Any?>) {
        val t = runCatching { SystemClock.elapsedRealtime() }.getOrDefault(0L) - start
        val body = fields.joinToString(" ") { (k, v) -> "$k=${v.toString().replace(' ', '_').take(120)}" }
        // runCatching: android.util.Log isn't available in plain JVM unit tests.
        runCatching { Log.i(TAG, "$event t=$t $body".trim()) }
    }
}

/**
 * Test entry points: `adb shell am start -n com.shaonirfan.samonline.tv/.MainActivity --es open <target>`
 *
 *   home                      Home screen
 *   search:<query>            Search with the query typed in
 *   category:<categoryId>     a category's browse grid (ids: english, english1080, imdb250, hindi,
 *                             south, series, anime, korean, animation)
 *   title:<categoryId>:<n>    details page of the n-th title (0-based) in that category's Home row
 *   play:<categoryId>:<n>     start playing that title (resume point / first episode)
 *   subs:<categoryId>:<n>     play it and run an online (OpenSubtitles) subtitle search
 *   explain:<categoryId>:<n>  play it and explain its subtitle in Bangla (needs a stored Gemini key)
 *
 * Extras `--es os_user <name> --es os_pass <password>` store the OpenSubtitles login;
 * `--es gemini_key <key>` stores the Gemini key.
 *
 * Navigation only; nothing here changes data, so it is safe to leave in release builds.
 */
object TestHooks {
    /** A query the Search screen should start with (consumed once). */
    @Volatile
    var pendingSearch: String? = null

    /** `subs:<categoryId>:<n>`: play the title, then open "Search online (English)" by itself. */
    @Volatile
    var pendingOnlineSubtitleSearch: Boolean = false

    /** `explain:<categoryId>:<n>`: play the title, then switch on the Bangla explanation. */
    @Volatile
    var pendingExplain: Boolean = false
}
