package com.shaonirfan.samonline.tv.player

import androidx.media3.common.C
import androidx.media3.common.DataReader
import androidx.media3.common.Format
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.extractor.DefaultExtractorInput
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.PositionHolder
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.TrackOutput
import androidx.media3.extractor.mkv.MatroskaExtractor
import androidx.media3.extractor.text.SubtitleParser
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.io.RandomAccessFile
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.file.Files
import kotlin.concurrent.thread

/** ExoPlayer's own MKV extractor jumping around in a file without an index. */
class MkvSeekTest {
    private fun run(vararg c: String) = ProcessBuilder(*c).redirectErrorStream(true).start().let { p -> p.inputStream.readBytes(); p.waitFor() == 0 }

    private fun serve(f: File): String {
        val s = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        thread(isDaemon = true) {
            while (true) {
                val c = s.accept()
                thread(isDaemon = true) {
                    runCatching {
                        c.use {
                            val r = c.getInputStream().bufferedReader()
                            var from = 0L; var to = 0L
                            while (true) {
                                val l = r.readLine()
                                if (l.isNullOrEmpty()) break
                                if (l.startsWith("Range:", true)) l.substringAfter('=').split('-').let { from = it[0].toLong(); to = it[1].toLong() }
                            }
                            val n = (minOf(to + 1, f.length()) - from).toInt()
                            val o = c.getOutputStream()
                            if (n <= 0) o.write("HTTP/1.1 416 X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray()) else {
                                val b = ByteArray(n)
                                RandomAccessFile(f, "r").use { it.seek(from); it.readFully(b) }
                                o.write("HTTP/1.1 206 X\r\nContent-Length: $n\r\nContent-Range: bytes $from-${from + n - 1}/${f.length()}\r\nConnection: close\r\n\r\n".toByteArray())
                                o.write(b)
                            }
                            o.flush()
                        }
                    }
                }
            }
        }
        return "http://127.0.0.1:${s.localPort}/x.mkv"
    }

    private class Out : ExtractorOutput {
        var map: SeekMap? = null
        val times = HashMap<Int, MutableList<Long>>()
        val keys = mutableListOf<Long>()
        override fun track(id: Int, type: Int): TrackOutput = object : TrackOutput {
            override fun format(format: Format) = Unit
            override fun sampleData(input: DataReader, length: Int, allowEndOfInput: Boolean, sampleDataPart: Int) = input.read(ByteArray(length), 0, length)
            override fun sampleData(data: ParsableByteArray, length: Int, sampleDataPart: Int) = data.skipBytes(length)
            override fun sampleMetadata(timeUs: Long, flags: Int, size: Int, offset: Int, cryptoData: TrackOutput.CryptoData?) {
                times.getOrPut(id) { mutableListOf() } += timeUs / 1000
                if (type == C.TRACK_TYPE_VIDEO && flags and C.BUFFER_FLAG_KEY_FRAME != 0) keys += timeUs / 1000
            }
        }
        override fun endTracks() = Unit
        override fun seekMap(seekMap: SeekMap) { map = seekMap }
    }

    private fun read(x: Extractor, f: File, from: Long, done: () -> Boolean) {
        RandomAccessFile(f, "r").use { r ->
            r.seek(from)
            val input = DefaultExtractorInput({ b, o, n -> r.read(b, o, n) }, from, f.length() - from)
            val hold = PositionHolder()
            while (!done()) { val s = x.read(input, hold); if (s == Extractor.RESULT_END_OF_INPUT) return; check(s != Extractor.RESULT_SEEK) }
        }
    }

    @Test
    fun jumpsWithoutAnIndex() = runBlocking {
        val dir = Files.createTempDirectory("mkvseek").toFile()
        val a = File(dir, "a.mkv"); val f = File(dir, "b.mkv")
        val made = runCatching {
            run("ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=24:d=900", "-f", "lavfi", "-i", "sine=d=900", "-c:v", "libx264", "-preset", "ultrafast", "-g", "96", "-c:a", "aac", a.path) &&
                run("mkvmerge", "-q", "-o", f.path, "--no-cues", a.path)
        }.getOrDefault(false)
        assumeTrue("needs ffmpeg and mkvmerge", made)

        assertTrue(MkvFile.inspect(serve(a))!!.indexed)
        val file = MkvFile.inspect(serve(f))!!
        assertFalse(file.indexed)
        assertEquals(900_000.0, file.durationMs.toDouble(), 200.0)

        val learned = LearnedSeekMap()
        val x = SeekableExtractorsFactory.Indexless(MatroskaExtractor(SubtitleParser.Factory.UNSUPPORTED), learned)
        val out = Out()
        x.init(out)
        read(x, f, 0) { out.map != null && out.keys.isNotEmpty() }
        assertTrue("now seekable", out.map!!.isSeekable)
        assertEquals(900_000_000.0, out.map!!.durationUs.toDouble(), 200_000.0)
        for (ms in listOf(450_000L, 880_000L, 61_000L, 300_000L, 2_000L)) {
            val p = file.locate(ms)
            assertNotNull(p)
            assertTrue("$ms -> $p", p!!.timeMs <= ms && ms - p.timeMs <= 10_000)
            learned.learn(p)
            val s = out.map!!.getSeekPoints(ms * 1000).first
            assertEquals(p.position, s.position)
            out.times.clear(); out.keys.clear()
            x.seek(s.position, s.timeUs)
            read(x, f, s.position) { out.keys.isNotEmpty() && out.times.values.any { it.last() > ms } }
            assertEquals("starts at the cluster's own time", p.timeMs.toDouble(), out.times.values.minOf { it.first() }.toDouble(), 100.0)
            assertTrue("a full picture is near", out.keys.first() <= ms + 4_100)
        }
        dir.deleteRecursively(); Unit
    }
}
