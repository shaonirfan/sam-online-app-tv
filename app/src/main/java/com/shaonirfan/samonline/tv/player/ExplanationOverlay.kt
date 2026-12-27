package com.shaonirfan.samonline.tv.player

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Text
import com.shaonirfan.samonline.tv.data.explain.Explained
import com.shaonirfan.samonline.tv.data.explain.Srt
import com.shaonirfan.samonline.tv.data.explain.SubItem
import kotlinx.coroutines.delay

private val gold = Color(0xFFFBBF24)

/** The line on screen at [positionMs]; the later one where two overlap. */
fun lineAt(items: List<SubItem>, positionMs: Long): SubItem? =
    items.lastOrNull { positionMs >= it.startMs && positionMs < it.endMs }

/**
 * The second subtitle, at the top so it never covers the first one: simplified line, then the note,
 * in the web app's gold. The original line is added when the first subtitle is switched off.
 */
@Composable
fun ExplanationOverlay(
    items: List<SubItem>,
    done: Map<String, Explained>,
    positionMs: () -> Long,
    withOriginal: () -> Boolean,
    modifier: Modifier = Modifier,
) {
    var line by remember { mutableStateOf<SubItem?>(null) }
    var original by remember { mutableStateOf(false) }
    LaunchedEffect(items) {
        while (true) {
            line = lineAt(items, positionMs())
            original = withOriginal()
            delay(100)
        }
    }
    val item = line ?: return
    val e = done[item.id] ?: return
    Column(
        modifier
            .padding(horizontal = 60.dp)
            .widthIn(max = 780.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(Color.Black.copy(alpha = 0.62f))
            .padding(horizontal = 18.dp, vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (original) Line(Srt.plain(item.text), Color.White, 20)
        Line("💡 " + Srt.plain(e.simplified), gold, 21)
        if (e.explanation.isNotBlank()) Line("📝 " + Srt.plain(e.explanation), gold.copy(alpha = 0.92f), 17)
    }
}

@Composable
private fun Line(text: String, color: Color, size: Int) = Text(
    text, color = color, fontSize = size.sp, lineHeight = (size * 1.35f).sp, textAlign = TextAlign.Center,
    modifier = Modifier.padding(vertical = 1.dp),
)
