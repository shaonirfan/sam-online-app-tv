package com.shaonirfan.samonline.tv.player

import android.net.Uri
import androidx.media3.common.util.UnstableApi
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.ExtractorsFactory
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.SeekPoint
import androidx.media3.extractor.mkv.MatroskaExtractor
import androidx.media3.extractor.text.SubtitleParser
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentSkipListMap

/**
 * Some MKV files have no index (Cues), and ExoPlayer then can't jump in them at all. This finds the
 * right place in the file with a few small range requests and tells the extractor about it.
 */
class MkvFile private constructor(private val url: String) {
    /** The file has its own index: nothing to do. */
    var indexed = true; private set
    var durationMs = 0L; private set
    private var scaleMs = 1.0
    private var end = 0L
    private var first: Point? = null

    data class Point(val timeMs: Long, val position: Long)

    private class El(val id: Long, val size: Long, val data: Int)

    private fun range(from: Long, length: Int): ByteArray {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 8_000
        c.readTimeout = 15_000
        c.setRequestProperty("Range", "bytes=$from-${from + length - 1}")
        try {
            if (c.responseCode == 416) return ByteArray(0)
            if (c.responseCode != 206) throw java.io.IOException("No range support (HTTP ${c.responseCode})")
            c.getHeaderField("Content-Range")?.substringAfter('/')?.toLongOrNull()?.let { end = it }
            return c.inputStream.use { it.readBytes() }
        } finally {
            c.disconnect()
        }
    }

    private fun open(): Boolean {
        val b = range(0, 131_072)
        val top = header(b, 0) ?: return false
        if (top.id != EBML) return false
        val seg = header(b, (top.data + top.size).toInt()) ?: return false
        if (seg.id != SEGMENT) return false
        val base = seg.data
        var cues = -1L
        var firstCluster = -1L
        var p = base
        while (p < b.size) {
            val e = header(b, p) ?: break
            when (e.id) {
                CLUSTER -> firstCluster = p.toLong()
                CUES -> cues = p.toLong()
                SEEKHEAD -> each(b, e.data, e.data + e.size) { _, x, y ->
                    var id = 0L
                    var pos = 0L
                    each(b, x, y) { i, m, n -> if (i == SEEKID) id = uint(b, m, n) else if (i == SEEKPOS) pos = uint(b, m, n) }
                    if (id == CUES && cues < 0) cues = base + pos
                }
                INFO -> {
                    var d = 0.0
                    each(b, e.data, e.data + e.size) { id, x, y ->
                        if (id == SCALE) scaleMs = uint(b, x, y) / 1e6
                        if (id == DURATION) d = java.nio.ByteBuffer.wrap(b, x, y - x).let { if (y - x == 4) it.float.toDouble() else if (y - x == 8) it.double else 0.0 }
                    }
                    durationMs = (d * scaleMs).toLong()
                }
            }
            if (firstCluster >= 0 || e.size == UNKNOWN || e.data + e.size > Int.MAX_VALUE) break
            p = (e.data + e.size).toInt()
        }
        indexed = cues >= 0 && header(range(cues, 16), 0).let { it != null && it.id == CUES && it.size > 8 }
        if (!indexed) first = nextCluster(if (firstCluster >= 0) firstCluster else base.toLong(), 100_000_000)
        return true
    }

    /** First cluster at or after a byte position. */
    private fun nextCluster(from: Long, limit: Long): Point? {
        var p = from
        while (p < from + limit) {
            val w = range(p, 1_048_576)
            for (i in 0 until w.size - 12) clusterTime(w, i)?.let { return Point((it * scaleMs).toLong(), p + i) }
            if (w.size < 1_048_576) return null
            p += w.size - 64
        }
        return null
    }

    /** A place at most ~10 s before [ms] from which playback can start. */
    suspend fun locate(ms: Long): Point? = withContext(Dispatchers.IO) {
        var lo = first ?: return@withContext null
        var hiPos = end
        var hiTime = durationMs
        var i = 0
        while (i < 14 && ms - lo.timeMs > 10_000 && hiPos - lo.position > 2_000_000 && hiTime > lo.timeMs) {
            // Aim a little early; after a few tries just halve the gap.
            val share = if (i < 6) ((ms - 4_000 - lo.timeMs).toDouble() / (hiTime - lo.timeMs)).coerceIn(0.02, 0.98) else 0.5
            val at = lo.position + 1 + ((hiPos - lo.position) * share).toLong()
            val c = nextCluster(at, hiPos - at)
            if (c == null || c.timeMs > ms) {
                hiPos = at
                if (c != null) hiTime = minOf(hiTime, c.timeMs)
            } else lo = c
            i++
        }
        lo
    }

    companion object {
        private const val EBML = 0x1A45DFA3L
        private const val SEGMENT = 0x18538067L
        private const val SEEKHEAD = 0x114D9B74L
        private const val SEEKID = 0x53ABL
        private const val SEEKPOS = 0x53ACL
        private const val INFO = 0x1549A966L
        private const val SCALE = 0x2AD7B1L
        private const val DURATION = 0x4489L
        private const val CUES = 0x1C53BB6BL
        private const val CLUSTER = 0x1F43B675L
        private const val CLUSTER_TIME = 0xE7L
        private const val UNKNOWN = Long.MAX_VALUE / 4

        /** Null when it isn't an MKV. Throws when the server can't be reached. */
        suspend fun inspect(url: String): MkvFile? = withContext(Dispatchers.IO) { MkvFile(url).takeIf { it.open() } }

        private fun header(b: ByteArray, at: Int): El? {
            if (at < 0 || at >= b.size) return null
            val f = b[at].toInt() and 255
            val idLen = Integer.numberOfLeadingZeros(f) - 24 + 1
            if (f == 0 || idLen > 4 || at + idLen >= b.size) return null
            val s = b[at + idLen].toInt() and 255
            if (s == 0) return null
            val n = Integer.numberOfLeadingZeros(s) - 24 + 1
            if (at + idLen + n > b.size) return null
            var v = (s and ((1 shl (8 - n)) - 1)).toLong()
            var ones = v == ((1 shl (8 - n)) - 1).toLong()
            for (i in 1 until n) {
                val x = b[at + idLen + i].toInt() and 255
                v = v * 256 + x
                if (x != 255) ones = false
            }
            return El(uint(b, at, at + idLen), if (ones) UNKNOWN else v, at + idLen + n)
        }

        private fun uint(b: ByteArray, from: Int, to: Int): Long {
            var v = 0L
            for (i in from until to) v = (v shl 8) or (b[i].toLong() and 255)
            return v
        }

        private inline fun each(b: ByteArray, from: Int, to: Long, f: (Long, Int, Int) -> Unit) {
            var p = from
            while (p < to) {
                val e = header(b, p) ?: return
                if (e.data + e.size > to || e.data + e.size > b.size) return
                f(e.id, e.data, (e.data + e.size).toInt())
                p = (e.data + e.size).toInt()
            }
        }

        private inline fun each(b: ByteArray, from: Int, to: Int, f: (Long, Int, Int) -> Unit) = each(b, from, to.toLong(), f)

        /** Time of a genuine cluster starting at [p] (its first children are checked), else null. */
        private fun clusterTime(b: ByteArray, p: Int): Long? {
            if (b[p] != 0x1F.toByte() || b[p + 1] != 0x43.toByte() || b[p + 2] != 0xB6.toByte() || b[p + 3] != 0x75.toByte()) return null
            var q = (header(b, p) ?: return null).data
            repeat(4) {
                val c = header(b, q) ?: return null
                if (c.size >= 64 || c.data + c.size > b.size) return null
                if (c.id == CLUSTER_TIME) return uint(b, c.data, (c.data + c.size).toInt())
                if (c.id != 0xBFL && c.id != 0xABL && c.id != 0xA7L && c.id != 0xECL) return null
                q = (c.data + c.size).toInt()
            }
            return null
        }
    }
}

/** Seek points found so far for files without an index: play time -> byte position. */
@UnstableApi
class LearnedSeekMap : SeekMap {
    private val points = ConcurrentSkipListMap<Long, Long>()
    @Volatile private var duration = androidx.media3.common.C.TIME_UNSET

    fun learn(p: MkvFile.Point) { points[p.timeMs * 1000] = p.position }
    fun withDuration(us: Long) = apply { duration = us }

    override fun isSeekable() = true
    override fun getDurationUs() = duration
    override fun getSeekPoints(timeUs: Long): SeekMap.SeekPoints {
        val e = points.floorEntry(timeUs) ?: points.firstEntry()
        return SeekMap.SeekPoints(if (e == null) SeekPoint.START else SeekPoint(e.key, e.value))
    }
}

/** ExoPlayer's own extractors, with [LearnedSeekMap] in place of "can't seek" for MKV files. */
@UnstableApi
class SeekableExtractorsFactory : ExtractorsFactory {
    private val inner = DefaultExtractorsFactory()
    private val maps = ConcurrentHashMap<String, LearnedSeekMap>()

    fun mapFor(url: String): LearnedSeekMap = maps.getOrPut(url) { LearnedSeekMap() }

    @Deprecated("Deprecated in Java")
    @Suppress("DEPRECATION")
    override fun experimentalSetTextTrackTranscodingEnabled(enabled: Boolean) = apply { inner.experimentalSetTextTrackTranscodingEnabled(enabled) }
    override fun setSubtitleParserFactory(factory: SubtitleParser.Factory) = apply { inner.setSubtitleParserFactory(factory) }
    override fun createExtractors(): Array<Extractor> = inner.createExtractors()
    override fun createExtractors(uri: Uri, headers: Map<String, List<String>>): Array<Extractor> =
        inner.createExtractors(uri, headers).map { if (it is MatroskaExtractor) Indexless(it, mapFor(uri.toString())) else it }.toTypedArray()

    class Indexless(private val mkv: Extractor, private val learned: LearnedSeekMap) : Extractor by mkv {
        override fun init(output: ExtractorOutput) = mkv.init(object : ExtractorOutput by output {
            override fun seekMap(map: SeekMap) = output.seekMap(if (map.isSeekable) map else learned.withDuration(map.durationUs))
        })
        override fun getSniffFailureDetails() = mkv.sniffFailureDetails
        override fun getUnderlyingImplementation(): Extractor = mkv.underlyingImplementation
    }
}
