package com.shaonirfan.samonline.tv.data.local

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class AppSettings(
    val autoplayNext: Boolean = true,
    val subtitlesByDefault: Boolean = true,
    /** ISO 639-1 code of the preferred audio language, "" = the file's default track. */
    val audioLanguage: String = "",
    /** ISO 639-1 code of the preferred subtitle language, "" = subtitles off. */
    val subtitleLanguage: String = "en",
    val downloadsEnabled: Boolean = true,
    val heroAutoRotate: Boolean = true,
)

/** Choices offered in Settings (code to name); "" is "file default" for audio and "off" for subtitles. */
object LanguageChoices {
    val audio = listOf(
        "" to "File default", "en" to "English", "hi" to "Hindi", "bn" to "Bangla", "ja" to "Japanese",
        "ko" to "Korean", "ta" to "Tamil", "te" to "Telugu", "zh" to "Chinese", "es" to "Spanish",
    )
    val subtitles = listOf(
        "" to "Off", "en" to "English", "bn" to "Bangla", "hi" to "Hindi", "ar" to "Arabic", "es" to "Spanish",
    )

    fun next(list: List<Pair<String, String>>, current: String): String {
        val i = list.indexOfFirst { it.first == current }
        return list[(i + 1).mod(list.size)].first
    }

    fun name(list: List<Pair<String, String>>, code: String) = list.firstOrNull { it.first == code }?.second ?: code
}

class SettingsStore(context: Context) {
    private val prefs = context.getSharedPreferences("sam_settings", Context.MODE_PRIVATE)

    private val _settings = MutableStateFlow(
        AppSettings(
            autoplayNext = prefs.getBoolean("autoplay_next", true),
            subtitlesByDefault = prefs.getBoolean("subs_default", true),
            audioLanguage = prefs.getString("audio_lang", "").orEmpty(),
            // Older versions only had "subtitles on/off": on -> English.
            subtitleLanguage = prefs.getString("subs_lang", null)
                ?: if (prefs.getBoolean("subs_default", true)) "en" else "",
            downloadsEnabled = prefs.getBoolean("downloads_enabled", true),
            heroAutoRotate = prefs.getBoolean("hero_rotate", true),
        )
    )
    val settings: StateFlow<AppSettings> = _settings.asStateFlow()

    fun update(transform: (AppSettings) -> AppSettings) {
        val next = transform(_settings.value)
        _settings.value = next
        prefs.edit()
            .putBoolean("autoplay_next", next.autoplayNext)
            .putBoolean("subs_default", next.subtitlesByDefault)
            .putString("audio_lang", next.audioLanguage)
            .putString("subs_lang", next.subtitleLanguage)
            .putBoolean("downloads_enabled", next.downloadsEnabled)
            .putBoolean("hero_rotate", next.heroAutoRotate)
            .apply()
    }

    /** OpenSubtitles.com account (raises online subtitle downloads from 5 to 20 a day). */
    var openSubtitlesUser: String
        get() = prefs.getString("os_user", "").orEmpty()
        set(value) = prefs.edit().putString("os_user", value.trim()).apply()

    var openSubtitlesPassword: String
        get() = prefs.getString("os_pass", "").orEmpty()
        set(value) = prefs.edit().putString("os_pass", value).apply()

    /** The person's own Gemini key (subtitle explanations). Kept on the device, never in the app or the repo. */
    var geminiKey: String
        get() = prefs.getString("gemini_key", "").orEmpty()
        set(value) = prefs.edit().putString("gemini_key", value.trim()).apply()

    /** Last chosen playback speed / subtitle language survive between sessions. */
    var playbackSpeed: Float
        get() = prefs.getFloat("speed", 1f)
        set(value) = prefs.edit().putFloat("speed", value).apply()
}
