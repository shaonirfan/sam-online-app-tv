package com.shaonirfan.samonline.tv.data.local

import com.shaonirfan.samonline.tv.data.model.EntryType
import com.shaonirfan.samonline.tv.data.model.RemoteEntry
import java.io.File
import java.security.MessageDigest

/**
 * Every folder listing fetched from the DHAKA-FLIX servers is kept on disk, so folders the
 * app (or the search crawl) has seen open instantly next time, and stay browsable when the
 * servers can't be reached. Screens show the saved listing first and refresh it in the
 * background. One small tab-separated file per folder; the oldest are pruned past [maxFiles].
 */
class ListingDiskCache(private val dir: File, private val maxFiles: Int = 12_000) {

    init {
        dir.mkdirs()
    }

    data class Saved(val savedAt: Long, val entries: List<RemoteEntry>)

    private fun fileFor(url: String): File {
        val d = MessageDigest.getInstance("SHA-1").digest(url.toByteArray())
        return File(dir, d.joinToString("") { "%02x".format(it) }.take(28) + ".tsv")
    }

    fun get(url: String): Saved? = runCatching {
        val f = fileFor(url)
        if (!f.exists()) return null
        val lines = f.readLines()
        val header = lines.firstOrNull()?.split('\t') ?: return null
        if (header.size < 3 || header[0] != MAGIC || header[2] != url) return null
        val entries = lines.drop(1).mapNotNull { line ->
            val p = line.split('\t')
            if (p.size < 6) return@mapNotNull null
            val type = runCatching { EntryType.valueOf(p[0]) }.getOrNull() ?: return@mapNotNull null
            RemoteEntry(name = p[1], url = p[2], type = type, lastModifiedMs = p[3].toLongOrNull() ?: 0L, sizeLabel = p[4], order = p[5].toIntOrNull() ?: 0)
        }
        Saved(header[1].toLongOrNull() ?: 0L, entries)
    }.getOrNull()

    @Synchronized
    fun put(url: String, entries: List<RemoteEntry>) {
        runCatching {
            fun clean(s: String) = s.replace('\t', ' ').replace('\n', ' ').replace('\r', ' ')
            val sb = StringBuilder(64 + entries.size * 120)
            sb.append(MAGIC).append('\t').append(System.currentTimeMillis()).append('\t').append(url).append('\n')
            entries.forEach { e ->
                sb.append(e.type.name).append('\t').append(clean(e.name)).append('\t').append(clean(e.url)).append('\t')
                    .append(e.lastModifiedMs).append('\t').append(clean(e.sizeLabel)).append('\t').append(e.order).append('\n')
            }
            val f = fileFor(url)
            val tmp = File(dir, f.name + ".tmp")
            tmp.writeText(sb.toString())
            if (!tmp.renameTo(f)) { f.writeText(sb.toString()); tmp.delete() }
        }
    }

    /** Keeps the newest [maxFiles] listings. Cheap enough to run once per app start. */
    fun prune() {
        runCatching {
            val files = dir.listFiles { f -> f.name.endsWith(".tsv") } ?: return
            if (files.size <= maxFiles) return
            files.sortedBy { it.lastModified() }.take(files.size - maxFiles).forEach { it.delete() }
        }
    }

    fun count(): Int = dir.listFiles { f -> f.name.endsWith(".tsv") }?.size ?: 0

    fun clear() {
        dir.listFiles()?.forEach { it.delete() }
    }

    private companion object {
        const val MAGIC = "SAMLST1"
    }
}
