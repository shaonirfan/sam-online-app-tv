package com.shaonirfan.samonline.tv.data.update

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import com.shaonirfan.samonline.tv.BuildConfig
import com.shaonirfan.samonline.tv.TestLog
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

data class UpdateInfo(val version: String, val tag: String, val apkUrl: String, val sizeBytes: Long, val notes: String)

sealed interface UpdateState {
    data object Idle : UpdateState
    data object Checking : UpdateState
    data object UpToDate : UpdateState
    data class Available(val info: UpdateInfo) : UpdateState
    data class Downloading(val info: UpdateInfo, val progress: Float) : UpdateState
    data class Installing(val info: UpdateInfo) : UpdateState
    data class Failed(val message: String, val info: UpdateInfo? = null) : UpdateState
}

/**
 * In-app updates from this app's GitHub Releases (the same APK the CI publishes):
 * check the latest release, download SAM-Online-TV.apk and hand it to Android's package
 * installer, which asks the user to confirm. Every build since v1.0.3 is signed with the
 * same key, so the update installs over the current app and keeps its data.
 */
class UpdateManager(private val context: Context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val prefs = context.getSharedPreferences("sam_updates", Context.MODE_PRIVATE)
    private var job: Job? = null

    private val _state = MutableStateFlow<UpdateState>(UpdateState.Idle)
    val state: StateFlow<UpdateState> = _state.asStateFlow()

    val currentVersion: String get() = BuildConfig.VERSION_NAME

    /** Background check, at most every 6 hours. */
    fun checkIfDue() {
        if (System.currentTimeMillis() - prefs.getLong("last_check", 0L) < 6L * 60 * 60 * 1000) {
            // Re-show a known update without asking GitHub again.
            prefs.getString("known_json", null)?.let { parse(JSONObject(it)) }?.takeIf { isNewer(it.version, currentVersion) }
                ?.let { _state.value = UpdateState.Available(it) }
            return
        }
        check()
    }

    fun check() {
        if (job?.isActive == true) return
        job = scope.launch {
            _state.value = UpdateState.Checking
            _state.value = runCatching { fetchLatest() }.fold(
                onSuccess = { info ->
                    prefs.edit().putLong("last_check", System.currentTimeMillis()).apply()
                    val newer = info != null && isNewer(info.version, currentVersion)
                    TestLog.mark("update_check", "current" to currentVersion, "latest" to info?.version, "newer" to newer)
                    if (newer) UpdateState.Available(info!!) else UpdateState.UpToDate
                },
                onFailure = { UpdateState.Failed("Couldn't check for updates (no internet?)") },
            )
        }
    }

    /** True once per new version: lets Home show a one-time "update available" notice. */
    fun shouldNotify(info: UpdateInfo): Boolean {
        if (prefs.getString("notified", "") == info.version) return false
        prefs.edit().putString("notified", info.version).apply()
        return true
    }

    private fun fetchLatest(): UpdateInfo? {
        val conn = (URL(RELEASES_API).openConnection() as HttpURLConnection).apply {
            connectTimeout = 10_000
            readTimeout = 15_000
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "SAMOnlineTV/${BuildConfig.VERSION_NAME}")
        }
        try {
            if (conn.responseCode != 200) throw IllegalStateException("GitHub HTTP ${conn.responseCode}")
            val json = JSONObject(conn.inputStream.use { it.readBytes().decodeToString() })
            prefs.edit().putString("known_json", json.toString()).apply()
            return parse(json)
        } finally {
            conn.disconnect()
        }
    }

    private fun parse(json: JSONObject): UpdateInfo? {
        val tag = json.optString("tag_name")
        val version = versionOf(tag) ?: return null
        val assets = json.optJSONArray("assets") ?: return null
        for (i in 0 until assets.length()) {
            val a = assets.getJSONObject(i)
            if (a.optString("name") == "SAM-Online-TV.apk") {
                return UpdateInfo(version, tag, a.optString("browser_download_url"), a.optLong("size"), json.optString("body"))
            }
        }
        return null
    }

    fun downloadAndInstall(info: UpdateInfo) {
        if (job?.isActive == true) return
        job = scope.launch {
            try {
                val apk = download(info)
                withContext(Dispatchers.Main) { _state.value = UpdateState.Installing(info) }
                install(apk, info)
            } catch (e: Exception) {
                _state.value = UpdateState.Failed(e.message ?: "Update failed", info)
                TestLog.mark("update_failed", "message" to e.message)
            }
        }
    }

    private suspend fun download(info: UpdateInfo): File = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "updates").apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }
        val out = File(dir, "SAM-Online-TV-${info.version}.apk")
        var url = info.apkUrl
        var conn: HttpURLConnection
        // GitHub redirects to its download CDN; follow manually so it also works across hosts.
        var hops = 0
        while (true) {
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 30_000
                setRequestProperty("User-Agent", "SAMOnlineTV/${BuildConfig.VERSION_NAME}")
            }
            val code = conn.responseCode
            if (code in 300..399 && hops++ < 5) {
                url = conn.getHeaderField("Location") ?: break
                conn.disconnect()
                continue
            }
            if (code !in 200..299) throw IllegalStateException("Download failed (HTTP $code)")
            break
        }
        val total = conn.contentLengthLong.takeIf { it > 0 } ?: info.sizeBytes
        var done = 0L
        var lastUi = 0L
        conn.inputStream.use { input ->
            out.outputStream().use { output ->
                val buf = ByteArray(64 * 1024)
                while (isActive) {
                    val n = input.read(buf)
                    if (n < 0) break
                    output.write(buf, 0, n)
                    done += n
                    val now = System.currentTimeMillis()
                    if (now - lastUi > 300) {
                        lastUi = now
                        _state.value = UpdateState.Downloading(info, if (total > 0) done.toFloat() / total else 0f)
                    }
                }
            }
        }
        conn.disconnect()
        // Make sure it is really our app and really newer before handing it to the installer.
        val archive = context.packageManager.getPackageArchiveInfo(out.absolutePath, 0)
            ?: throw IllegalStateException("The downloaded file isn't a valid APK")
        if (archive.packageName != context.packageName) throw IllegalStateException("Downloaded APK is not SAM Online TV")
        out
    }

    private fun install(apk: File, info: UpdateInfo) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
            _state.value = UpdateState.Failed(
                "Allow SAM Online TV to install apps, then press Update again " +
                    "(Settings → Apps → Special app access → Install unknown apps).", info,
            )
            runCatching {
                context.startActivity(
                    Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            }
            return
        }
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        val sessionId = installer.createSession(params)
        installer.openSession(sessionId).use { session ->
            session.openWrite("base.apk", 0, apk.length()).use { out ->
                apk.inputStream().use { it.copyTo(out, 64 * 1024) }
                session.fsync(out)
            }
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or
                (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
            val pending = PendingIntent.getBroadcast(
                context, sessionId, Intent(context, UpdateInstallReceiver::class.java), flags,
            )
            session.commit(pending.intentSender)
        }
        TestLog.mark("update_install", "version" to info.version)
    }

    companion object {
        const val RELEASES_API = "https://api.github.com/repos/shaonirfan/sam-online-app-tv/releases/latest"

        /** "v1.1.0-13" -> "1.1.0" */
        fun versionOf(tag: String): String? = Regex("""(\d+)\.(\d+)\.(\d+)""").find(tag)?.value

        fun isNewer(candidate: String, current: String): Boolean {
            val a = candidate.split('.').map { it.toIntOrNull() ?: 0 }
            val b = (versionOf(current) ?: current).split('.').map { it.toIntOrNull() ?: 0 }
            for (i in 0 until maxOf(a.size, b.size)) {
                val x = a.getOrElse(i) { 0 }
                val y = b.getOrElse(i) { 0 }
                if (x != y) return x > y
            }
            return false
        }
    }
}

/** Receives the package installer's result; shows the system confirmation when it asks for one. */
class UpdateInstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
                context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            PackageInstaller.STATUS_SUCCESS -> Unit // the app restarts as the new version
            else -> {
                val msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "Install failed"
                TestLog.mark("update_failed", "message" to msg)
                Toast.makeText(context, "Update not installed: $msg", Toast.LENGTH_LONG).show()
            }
        }
    }
}
