package com.shaonirfan.samonline.tv.data.local

import java.io.InputStream
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import kotlin.concurrent.thread

/**
 * A one-field web page on the home network, so a long API key can be pasted from a phone instead of
 * typed with the remote. Runs only while its dialog is open. [onKey] returns an error, or null when
 * the key was accepted; the page never shows a stored key.
 */
class KeyPage(private val onKey: (String) -> String?) {
    private val socket = runCatching { ServerSocket(8088) }.getOrElse { ServerSocket(0) }
    val port: Int get() = socket.localPort

    /** What to open on the phone, or null without a local network. */
    val address: String? = localIp()?.let { "http://$it:${socket.localPort}" }

    init {
        thread(isDaemon = true, name = "key-page") {
            while (!socket.isClosed) {
                val s = runCatching { socket.accept() }.getOrNull() ?: continue
                thread(isDaemon = true) { runCatching { s.use(::answer) } }
            }
        }
    }

    fun close() = runCatching { socket.close() }.let { }

    private fun answer(s: Socket) {
        s.soTimeout = 10_000
        val input = s.getInputStream().buffered()
        val request = line(input)
        var length = 0
        while (true) {
            val h = line(input)
            if (h.isEmpty()) break
            if (h.startsWith("content-length:", ignoreCase = true)) length = h.substringAfter(':').trim().toIntOrNull() ?: 0
        }
        var note = ""
        if (request.startsWith("POST ")) {
            val body = ByteArray(length.coerceIn(0, 4096))
            var n = 0
            while (n < body.size) { val r = input.read(body, n, body.size - n); if (r < 0) break; n += r }
            val key = URLDecoder.decode(String(body, 0, n), "UTF-8").substringAfter("key=", "").trim()
            val error = if (key.isEmpty()) "Paste the key first." else onKey(key)
            note = if (error == null) "<p class=ok>Saved. You can go back to the TV.</p>" else "<p class=bad>${escape(error)}</p>"
        }
        val html = """<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>SAM Online TV: Gemini key</title><style>body{font:17px/1.5 system-ui,sans-serif;background:#14161b;color:#eee;margin:0;padding:28px 20px;max-width:520px}
input,button{font:inherit;width:100%;box-sizing:border-box;padding:14px;border-radius:10px;border:1px solid #444;background:#20242c;color:#fff}
button{margin-top:12px;background:#e50914;border:0;font-weight:600}a{color:#fbbf24}.ok{color:#4ade80}.bad{color:#f87171}</style>
<h2>Gemini API key</h2><p>Get a key at <a href="https://aistudio.google.com/apikey" target=_blank>aistudio.google.com/apikey</a>, copy it and paste it here. It goes straight to your TV.</p>
$note<form method=post><input name=key autocomplete=off autocapitalize=off spellcheck=false placeholder="Paste the key"><button>Send to TV</button></form></html>""".toByteArray()
        s.getOutputStream().apply {
            write("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${html.size}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n".toByteArray())
            write(html)
            flush()
        }
    }

    private fun line(input: InputStream): String {
        val b = StringBuilder()
        while (b.length < 8192) {
            val c = input.read()
            if (c < 0 || c == '\n'.code) break
            if (c != '\r'.code) b.append(c.toChar())
        }
        return b.toString()
    }

    private fun escape(s: String) = s.replace("&", "&amp;").replace("<", "&lt;")

    companion object {
        fun localIp(): String? = runCatching {
            NetworkInterface.getNetworkInterfaces().asSequence()
                .filter { it.isUp && !it.isLoopback }
                .sortedBy { if (it.name.startsWith("eth") || it.name.startsWith("wlan")) 0 else 1 }
                .flatMap { it.inetAddresses.asSequence() }
                .filterIsInstance<Inet4Address>().firstOrNull { it.isSiteLocalAddress }?.hostAddress
        }.getOrNull()
    }
}
