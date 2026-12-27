package com.shaonirfan.samonline.tv.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.shaonirfan.samonline.tv.data.local.KeyPage
import com.shaonirfan.samonline.tv.ui.theme.SamColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext

/** Asks for the Gemini API key: pasted on a phone (QR code) or typed with the remote. */
@Composable
fun GeminiKeyDialog(onSaved: () -> Unit, onDismiss: () -> Unit) {
    val container = LocalAppContainer.current
    val scope = rememberCoroutineScope()
    val had = remember { container.settings.geminiKey.isNotBlank() }
    var typed by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var address by remember { mutableStateOf<String?>(null) }
    val fieldFocus = remember { FocusRequester() }

    /** Null when Google accepts the key (it is stored then), else what's wrong. */
    suspend fun trySave(key: String): String? = runCatching { container.gemini.check(key) }.fold(
        onSuccess = { container.settings.geminiKey = key; null },
        onFailure = {
            if (it is java.io.IOException) "The TV couldn't reach Google to check the key. Is it connected to the internet?" else it.message ?: "The key couldn't be checked"
        },
    )

    DisposableEffect(Unit) {
        val page = runCatching {
            KeyPage { key ->
                runBlocking { trySave(key) }.also { error -> scope.launch { if (error == null) onSaved() else status = error } }
            }
        }.getOrNull()
        address = page?.address
        // Closing a socket counts as network use on some Android versions.
        onDispose { kotlin.concurrent.thread { page?.close() } }
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(
            Modifier.width(700.dp).clip(RoundedCornerShape(16.dp)).background(SamColors.Surface).padding(28.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text("Gemini API key", style = MaterialTheme.typography.headlineSmall, color = SamColors.TextPrimary)
            Row(horizontalArrangement = Arrangement.spacedBy(24.dp), verticalAlignment = Alignment.CenterVertically) {
                address?.let { Qr(it, Modifier.size(150.dp)) }
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    address?.let {
                        Text("With a phone on the same Wi-Fi", style = MaterialTheme.typography.titleMedium, color = SamColors.TextPrimary)
                        Text(
                            "Scan the code, or open $it, and paste the key there. Leave this window open until it's done.",
                            style = MaterialTheme.typography.bodyMedium, color = SamColors.TextSecondary,
                        )
                    }
                    Text(
                        "Google gives keys at aistudio.google.com/apikey. The key is kept on this TV only.",
                        style = MaterialTheme.typography.bodyMedium, color = SamColors.TextSecondary,
                    )
                }
            }
            TvTextField(typed, { typed = it }, if (address != null) "Or type it here" else "Type the key here", Modifier.focusRequester(fieldFocus))
            if (status.isNotBlank()) Text(status, style = MaterialTheme.typography.bodyMedium, color = SamColors.AccentSoft)
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                PrimaryActionButton(if (busy) "Checking…" else "Save key", Icons.Filled.Check, {
                    if (busy || typed.isBlank()) return@PrimaryActionButton
                    busy = true
                    status = ""
                    scope.launch {
                        val error = withContext(Dispatchers.IO) { trySave(typed.trim()) }
                        busy = false
                        if (error == null) onSaved() else status = error
                    }
                })
                if (had) SecondaryActionButton("Remove key", Icons.Filled.Delete, { container.settings.geminiKey = ""; onDismiss() })
                SecondaryActionButton("Close", Icons.Filled.Close, onDismiss)
            }
        }
    }
    LaunchedEffect(Unit) { runCatching { fieldFocus.requestFocus() } }
}

@Composable
private fun Qr(text: String, modifier: Modifier) {
    val m = remember(text) { QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0, mapOf(EncodeHintType.MARGIN to 3)) }
    Canvas(modifier.clip(RoundedCornerShape(8.dp)).background(Color.White)) {
        val cell = size.width / m.width
        for (y in 0 until m.height) for (x in 0 until m.width) {
            if (m.get(x, y)) drawRect(Color.Black, Offset(x * cell, y * cell), Size(cell + 0.5f, cell + 0.5f))
        }
    }
}
