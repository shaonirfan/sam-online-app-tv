package com.shaonirfan.samonline.tv.data.explain

/**
 * The requests of the Subtitle Explainer web app (server.ts), word for word. ExplainerTest compares
 * them with requests recorded from the web app itself, so change both or neither.
 */
object ExplainPrompts {
    const val GUIDELINE = "Focus on introducing and explaining complex English metaphors, slang usages, idioms, cultural references, and simplifying heavy vocabulary so any language learner can understand easily."

    private const val CONTEXT_SYSTEM = "You are an expert film scholar, pop culture geek, and linguistic analyst. Your job is to research and analyze files metadata to output high-fidelity descriptions of titles, summaries, styles, and character relationships. Do not include markdown codeblocks; only produce raw valid JSON."

    private val explainSystem = """You are an AI assistant designed to simplify dialogue and explain subtitles for movies and shows in either English or Bangla. You output strictly Valid JSON representing an array of processed dialogue clarifications matching the requested Schema.
If the requested target language is Bangla, write both the 'simplified' field (as a clear Bangla translation/simplification) and the 'explanation' field (the linguistic study notes) entirely in Bangla characters.
Do not include markdown codeblocks (like ```json) in your final response text; only produce the raw valid JSON sequence."""

    private const val CONTEXT_CONFIG = """{"responseMimeType":"application/json","responseSchema":{"type":"OBJECT","properties":{"detectedTitle":{"type":"STRING","description":"The identified name of the television show/movie, season, and episode. E.g. 'Friends (Season 2, Episode 1) - The One with Ross's New Girlfriend'"},"synopsis":{"type":"STRING","description":"A summary of the episode's plot, setups, and key situations. Keep it to 2-3 sentences."},"toneAndStyle":{"type":"STRING","description":"A description of the communication styles, humor elements, jargon types, or era slang (e.g. sitcom banter, sarcasm, emotional tension)."},"characterRelationships":{"type":"STRING","description":"Key relationship dynamics relevant to the conversations here (e.g. Ross and Rachel romantic tension, Joey's dim-witted but loyal friendship)."}},"required":["detectedTitle","synopsis","toneAndStyle","characterRelationships"]}}"""

    private const val EXPLAIN_CONFIG = """{"responseMimeType":"application/json","responseSchema":{"type":"ARRAY","description":"Array of dialogue simplifications and scholastic explanation logs","items":{"type":"OBJECT","properties":{"id":{"type":"STRING","description":"The matching ID of the subtitle item from the input array"},"simplified":{"type":"STRING","description":"Simplified version of the dialogue. Translates slang/idiom/hard vocabulary to clear, natural sentence structure."},"explanation":{"type":"STRING","description":"Short post-mortem or explanation detailing cultural depth, sarcasm, humor, historical backdrop, or idioms."}},"required":["id","simplified","explanation"]}}}"""

    /** 10 lines from the start, the middle and the end. */
    fun samples(items: List<SubItem>): List<String> {
        if (items.size <= 30) return items.map { it.text }
        val mid = items.size / 2
        return (items.take(10) + items.subList(mid - 5, mid + 5) + items.takeLast(10)).map { it.text }
    }

    fun context(fileName: String, sampleLines: List<String>): String {
        val samples = if (sampleLines.isEmpty()) "[]" else sampleLines.joinToString(",\n", "[\n", "\n]") { "  " + quote(it) }
        return body("""
Given the subtitle file name: "$fileName"
And the following sampling of subtitle dialogue lines:
$samples

Please analyze these clues to identify what specific film, TV show, season, and/or episode this subtitle file is from.
If you recognize it (like "Friends Season 2 Episode 1" or similar matches), establish:
1. The exact show, season, and episode or film title.
2. The general plot synopsis, background, or episode context.
3. Specific humor, sarcasm, jokes, or dialogue styles (e.g. Chandler's dry sarcasm, Joey's simplified slang, 90s social sitcom pop-references).
4. Major character dynamics & relationships that affect speech subtext in this episode.

If the file name or lines are unfamiliar/generic, do your best to infer the genre (e.g., action, sitcom, thriller), character demographics, and linguistic tone based on the provided sample lines.

Output your final response STRICTLY in Valid JSON with no extra text surrounding it.
""", CONTEXT_SYSTEM, CONTEXT_CONFIG)
    }

    fun explain(items: List<SubItem>, ctx: MovieContext, language: String): String {
        val contextPrompt = """
--------------------------------------------------
CINEMATIC CONTEXT (USE THIS TO STRONGLY DECODE EMOTIONS, JOKES, REGIONAL DIALECTS, INTENTIONS, AND RELATIONSHIPS):
- Title/Show/Episode: ${ctx.title.ifEmpty { "Unknown movie/show" }}
- Key Plot Backdrop: ${ctx.synopsis.ifEmpty { "Unknown plot context" }}
- Major Character Dynamics: ${ctx.relationships.ifEmpty { "Unknown" }}
- Subtitle Dialogue Style & Tone: ${ctx.tone.ifEmpty { "Standard speech" }}
--------------------------------------------------
"""
        val list = items.joinToString(",\n", "[\n", "\n]") { "  {\n    \"id\": ${quote(it.id)},\n    \"text\": ${quote(it.text)}\n  }" }
        return body("""
You are a master linguistic scholar, cinematic interpreter, and language educator, fluent in both English and Bangla.
Explain the following subtitle dialogues.

$contextPrompt

Guidelines requested by user:
$GUIDELINE

We have ${items.size} items to explain. Keep explanations brief (1-2 sentences max), informative, and eye-opening for language learners. If the dialogue is extremely simple (e.g., "Yes", "No", "Thank you"), simplify it similarly, and for the explanation, briefly state the social situation (e.g., "A polite response of gratitude" or "An acknowledgment") or point out a useful context clue.

CRITICAL LANGUAGE REQUIREMENT:
The user selected target language is: $language.
- The "simplified" property MUST be written in $language. If Bangla was selected, rewrite and translate the core simplified English dialogue meaning into native, natural, clear Bangla so a Bangla speaker can easily understand.
- The "explanation" property MUST be written entirely in $language. If Bangla was selected, write the vocabulary notes, humor origin, sarcasm decoding, and cultural reference explanations entirely in clear, educational, fluent Bangla.

Here is the JSON list of dialogue items to process:
$list
""", explainSystem, EXPLAIN_CONFIG)
    }

    private fun body(prompt: String, system: String, config: String) =
        """{"contents":[{"parts":[{"text":${quote(prompt)}}],"role":"user"}],"systemInstruction":{"parts":[{"text":${quote(system)}}],"role":"user"},"generationConfig":$config}"""

    /** Same escaping as JavaScript's JSON.stringify. */
    fun quote(s: String): String = buildString(s.length + 2) {
        append('"')
        for (c in s) when (c) {
            '"' -> append("\\\"")
            '\\' -> append("\\\\")
            '\n' -> append("\\n")
            '\r' -> append("\\r")
            '\t' -> append("\\t")
            '\b' -> append("\\b")
            '\u000C' -> append("\\f")
            else -> if (c < ' ') append("\\u%04x".format(c.code)) else append(c)
        }
        append('"')
    }
}
