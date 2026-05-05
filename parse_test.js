// parse_test.js — verifies the full Gemini response pipeline

function sanitizeResponse(data) {
  return {
    summary: Array.isArray(data.summary) ? data.summary.slice(0, 8).map(s => String(s).trim()) : ["Summary unavailable"],
    key_insights: Array.isArray(data.key_insights) ? data.key_insights.slice(0, 6).map(s => String(s).trim()) : [],
    reading_time: String(data.reading_time || "—").trim(),
    word_count: parseInt(data.word_count, 10) || 0,
    topic: String(data.topic || "General").trim().slice(0, 40),
    key_phrases: Array.isArray(data.key_phrases) ? data.key_phrases.slice(0, 6).map(s => String(s).trim()) : []
  };
}

function parseAiResponse(text) {
  const t = text.trim();
  try { return sanitizeResponse(JSON.parse(t)); } catch (_) { }
  const fenceStripped = t
    .replace(/^```(?:json)?[^\S\r\n]*\r?\n?/is, "")
    .replace(/\r?\n?```\s*$/is, "")
    .trim();
  try { return sanitizeResponse(JSON.parse(fenceStripped)); } catch (_) { }
  const clean = fenceStripped.replace(/^[^{["'\d-]*/, "").replace(/[^}"'\d]*$/, "").trim();
  try { return sanitizeResponse(JSON.parse(clean)); } catch (_) { }
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try { return sanitizeResponse(JSON.parse(text.slice(firstBrace, lastBrace + 1))); } catch (_) { }
  }
  throw new Error("PARSE_ERROR");
}

// Simulates the full callGeminiApi response handling (the parts extraction fix)
function extractRawText(apiResponseData) {
  const parts = apiResponseData?.candidates?.[0]?.content?.parts || [];
  const responsePart = parts.find(p => !p.thought && p.text) || parts.find(p => p.text);
  return responsePart?.text || null;
}

// ── Shared valid JSON payload ─────────────────────────────────────────────────
const VALID_JSON = JSON.stringify({
  summary: ["Gurugeeks Royalty is hiring", "Based in Nigeria"],
  key_insights: ["Tech-focused company"],
  reading_time: "3 min read",
  word_count: 320,
  topic: "Jobs in Nigeria",
  key_phrases: ["software engineer", "Nigeria"]
});

// ── Test cases ────────────────────────────────────────────────────────────────

const cases = [
  // --- Parts extraction tests (thinking model fix) ---
  {
    name: "1. Normal model: JSON in parts[0]",
    apiResponse: { candidates: [{ content: { parts: [{ text: VALID_JSON }] } }] }
  },
  {
    name: "2. Thinking model: thought in parts[0], JSON in parts[1]",
    apiResponse: {
      candidates: [{
        content: {
          parts: [
            { thought: true, text: "Let me analyse this job listing carefully..." },
            { text: VALID_JSON }
          ]
        }
      }]
    }
  },
  {
    name: "3. Thinking model: multiple thought parts, JSON last",
    apiResponse: {
      candidates: [{
        content: {
          parts: [
            { thought: true, text: "First I will read the page title..." },
            { thought: true, text: "Now I will count the words..." },
            { text: VALID_JSON }
          ]
        }
      }]
    }
  },
  // --- parseAiResponse format tests ---
  {
    name: "4. Fenced ```json...```",
    apiResponse: { candidates: [{ content: { parts: [{ text: "```json\n" + VALID_JSON + "\n```" }] } }] }
  },
  {
    name: "5. Preamble + fenced block",
    apiResponse: { candidates: [{ content: { parts: [{ text: "Sure! Here is the result:\n```json\n" + VALID_JSON + "\n```" }] } }] }
  },
  {
    name: "6. Thinking model with fenced JSON in response part",
    apiResponse: {
      candidates: [{
        content: {
          parts: [
            { thought: true, text: "I should format this as JSON..." },
            { text: "```json\n" + VALID_JSON + "\n```" }
          ]
        }
      }]
    }
  },
  {
    name: "7. CRLF line endings in fences",
    apiResponse: { candidates: [{ content: { parts: [{ text: "```json\r\n" + VALID_JSON + "\r\n```" }] } }] }
  },
];

let passed = 0;
for (const { name, apiResponse } of cases) {
  try {
    const rawText = extractRawText(apiResponse);
    if (!rawText) throw new Error("EMPTY_RESPONSE");
    const result = parseAiResponse(rawText);
    if (!result.summary || result.summary[0] === "Summary unavailable") {
      console.log(`[FAIL] ${name} — summary was empty`);
    } else {
      console.log(`[PASS] ${name} — topic: "${result.topic}", bullets: ${result.summary.length}`);
      passed++;
    }
  } catch (e) {
    console.log(`[FAIL] ${name} — threw: ${e.message}`);
  }
}

console.log(`\n${passed}/${cases.length} tests passed`);
if (passed < cases.length) process.exit(1);
