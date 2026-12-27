package com.shaonirfan.samonline.tv.data.explain

/** One subtitle line. [id] is what Gemini gets and answers with; times are kept as written in the file. */
data class SubItem(val id: String, val startTime: String, val endTime: String, val text: String) {
    val startMs: Long = Srt.toMs(startTime)
    val endMs: Long = Srt.toMs(endTime)
}

data class Explained(val simplified: String, val explanation: String)

/** Reads and writes SRT the way the Subtitle Explainer web app does (its utils/srt.ts). */
object Srt {
    private val blank = Regex("""\n\s*\n""")
    private val number = Regex("""\d+""")
    private val time = Regex("""(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})""")
    private val tags = Regex("""<[^>]*>|\{\\[^}]*\}""")

    fun parse(text: String): List<SubItem> {
        val items = mutableListOf<SubItem>()
        for (block in text.removePrefix("\uFEFF").replace("\r\n", "\n").split(blank)) {
            val lines = block.split("\n").map { it.trim() }.filter { it.isNotEmpty() }
            if (lines.size < 2) continue
            val numbered = number.matches(lines[0])
            val timeLine = if (numbered) lines[1] else lines[0]
            val arrow = timeLine.indexOf("-->")
            if (arrow < 0) continue
            items += SubItem(
                id = if (numbered) lines[0] else (items.size + 1).toString(),
                startTime = timeLine.substring(0, arrow).trim(),
                endTime = timeLine.substring(arrow + 3).trim(),
                text = lines.drop(if (numbered) 2 else 1).joinToString("\n"),
            )
        }
        // Answers are matched by id, so files that repeat a number are renumbered.
        return if (items.distinctBy { it.id }.size == items.size) items
        else items.mapIndexed { i, it -> it.copy(id = (i + 1).toString()) }
    }

    /** WebVTT to the same shape: hours always written, position settings after the end time dropped. */
    fun parseVtt(text: String): List<SubItem> = parse(
        text.replace("\r\n", "\n").split("\n").joinToString("\n") { line ->
            if ("-->" !in line) return@joinToString line
            val t = time.findAll(line).map { stamp(toMs(it.value)) }.toList()
            if (t.size < 2) line else "${t[0]} --> ${t[1]}"
        },
    )

    /** The web app's "stacked" layout: original, 💡 simplified and 📝 explanation in gold. */
    fun generate(items: List<SubItem>, done: Map<String, Explained>): String = buildString {
        items.forEachIndexed { i, item ->
            val e = done[item.id]
            val simplified = e?.simplified?.ifEmpty { null } ?: item.text
            val explanation = e?.explanation?.ifEmpty { null } ?: "N/A"
            append(i + 1).append('\n')
            append(item.startTime.replaceFirst('.', ',')).append(" --> ").append(item.endTime.replaceFirst('.', ',')).append('\n')
            append(item.text).append("\n<font color=\"#fbbf24\"><i>💡 ").append(simplified).append("</i>\n<i>📝 ")
                .append(explanation).append("</i></font>\n\n")
        }
    }

    /** Text for the screen: no <i>, <font> or {\an8} codes. */
    fun plain(text: String): String = text.replace(tags, "").trim()

    fun toMs(t: String): Long {
        val m = time.find(t) ?: return 0
        val (h, mi, s, ms) = m.destructured
        return (h.toLongOrNull() ?: 0) * 3_600_000 + mi.toLong() * 60_000 + s.toLong() * 1000 + ms.padEnd(3, '0').toLong()
    }

    private fun stamp(ms: Long) = "%02d:%02d:%02d,%03d".format(java.util.Locale.US, ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60, ms % 1000)
}
