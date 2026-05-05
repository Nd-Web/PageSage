
  const chrome = {
    runtime: {
      onMessage: { addListener: () => {} },
      id: 'test-id'
    },
    storage: {
      sync: { get: async () => ({ apiKey: 'test-key' }) },
      local: { 
        get: (k, cb) => cb({}),
        set: (o, cb) => cb(),
        remove: (k, cb) => cb(),
        clear: (cb) => cb()
      }
    }
  };
  
  // Mock fetch
  global.fetch = async (url, options) => {
    if (url.includes('generateContent')) {
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            content: {
              parts: [{
                text: JSON.stringify({
                  summary: ["Test bullet"],
                  key_insights: ["Insight"],
                  reading_time: "5 min",
                  word_count: 100,
                  topic: "Testing",
                  key_phrases: ["exact phrase"]
                })
              }]
            }
          }]
        })
      };
    }
    return { ok: true };
  };

/**
 * background.js — PageSage Service Worker
 */

// Models confirmed available on this free tier account
const GEMINI_MODELS = [
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
  "gemini-2.5-flash",
];

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models/";
const CACHE_TTL_MS = 30 * 60 * 1000;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;

  switch (message.type) {
    case "SUMMARIZE":
      handleSummarize(message.payload)
        .then(sendResponse)
        .catch((err) => sendResponse({ error: normalizeError(err) }));
      return true;

    case "CLEAR_CACHE":
      clearUrlCache(message.url)
        .then(() => sendResponse({ success: true }))
        .catch(() => sendResponse({ success: false }));
      return true;

    case "CLEAR_ALL_CACHE":
      chrome.storage.local.clear(() => sendResponse({ success: true }));
      return true;

    case "VALIDATE_KEY":
      validateApiKey(message.apiKey)
        .then((valid) => sendResponse({ valid }))
        .catch(() => sendResponse({ valid: false }));
      return true;

    default:
      return false;
  }
});

async function handleSummarize({ url, content, title }) {
  if (!content || content.trim().length < 50) throw new Error("NOT_ENOUGH_CONTENT");

  const cacheKey = buildCacheKey(url);
  const cached = await getCache(cacheKey);
  if (cached) return { ...cached, fromCache: true };

  const { apiKey } = await chrome.storage.sync.get("apiKey");
  if (!apiKey || !apiKey.trim()) throw new Error("NO_API_KEY");

  const result = await callGeminiWithFallback(apiKey.trim(), title, content);
  await setCache(cacheKey, result);
  return { ...result, fromCache: false };
}

async function callGeminiWithFallback(apiKey, title, content) {
  let lastError = null;
  for (const model of GEMINI_MODELS) {
    try {
      return await callGeminiApi(apiKey, model, title, content);
    } catch (err) {
      lastError = err;
      if (err.message === "INVALID_KEY" || err.message === "NETWORK_ERROR") throw err;
      console.warn("PageSage: model", model, "failed:", err.message);
    }
  }
  throw lastError;
}

async function callGeminiApi(apiKey, model, title, content) {
  const truncated = content.slice(0, 12000);
  const endpoint = `${GEMINI_BASE}${model}:generateContent?key=${apiKey}`;

  const prompt = `You are a precise content analyst. Analyze this webpage and return structured JSON only.

Page Title: ${title}
Page Content:
${truncated}

Return ONLY valid JSON — no markdown, no code fences, no preamble. Use exactly this structure:
{
  "summary": ["bullet 1", "bullet 2", "bullet 3", "bullet 4", "bullet 5"],
  "key_insights": ["insight 1", "insight 2", "insight 3"],
  "reading_time": "X min read",
  "word_count": 500,
  "topic": "topic label",
  "key_phrases": ["exact phrase from text", "another exact phrase", "third phrase"]
}`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 1200 }
      })
    });
  } catch (_) {
    throw new Error("NETWORK_ERROR");
  }

  if (!response.ok) {
    let body = {};
    try { body = await response.json(); } catch (_) {}
    const apiMsg = body?.error?.message || "";
    if (response.status === 400 || response.status === 403) throw new Error("INVALID_KEY");
    if (response.status === 429) throw new Error(apiMsg.includes("quota") ? "QUOTA_EXCEEDED" : "RATE_LIMITED");
    if (response.status === 404) throw new Error("MODEL_NOT_FOUND");
    if (response.status >= 500) throw new Error("API_UNAVAILABLE");
    throw new Error(apiMsg || `API_ERROR_${response.status}`);
  }

  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) throw new Error("EMPTY_RESPONSE");

  return parseAiResponse(rawText);
}

function parseAiResponse(text) {
  // 1. Raw parse
  try { return sanitizeResponse(JSON.parse(text.trim())); } catch (_) {}

  // 2. Strip markdown fences
  const fenceStripped = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
  try { return sanitizeResponse(JSON.parse(fenceStripped)); } catch (_) {}

  // 3. Extract outermost { ... } block
  const firstBrace = text.indexOf("{");
  const lastBrace  = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try { return sanitizeResponse(JSON.parse(text.slice(firstBrace, lastBrace + 1))); } catch (_) {}
  }

  throw new Error("PARSE_ERROR");
}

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

async function validateApiKey(apiKey) {
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
    return r.ok;
  } catch (_) { return false; }
}

function buildCacheKey(url) {
  try { const p = new URL(url); p.hash = ""; return `ps_cache_${p.toString()}`; }
  catch (_) { return `ps_cache_${url}`; }
}

function getCache(key) {
  return new Promise((resolve) => {
    chrome.storage.local.get(key, (result) => {
      const entry = result[key];
      if (!entry) return resolve(null);
      if (Date.now() - entry.ts > CACHE_TTL_MS) { chrome.storage.local.remove(key); return resolve(null); }
      resolve(entry.data);
    });
  });
}

function setCache(key, data) {
  return new Promise((resolve) => chrome.storage.local.set({ [key]: { data, ts: Date.now() } }, resolve));
}

function clearUrlCache(url) {
  return new Promise((resolve) => chrome.storage.local.remove(buildCacheKey(url), resolve));
}

function normalizeError(err) {
  const map = {
    NO_API_KEY:         "No API key found. Please add your Gemini API key in Settings.",
    INVALID_KEY:        "Invalid API key. Go to Settings and re-paste your key.",
    RATE_LIMITED:       "Too many requests. Please wait 1 minute and try again.",
    QUOTA_EXCEEDED:     "Daily free quota exceeded. Try again tomorrow.",
    NETWORK_ERROR:      "Network error. Check your internet connection.",
    API_UNAVAILABLE:    "Gemini API is temporarily unavailable. Try again shortly.",
    EMPTY_RESPONSE:     "AI returned an empty response. Please retry.",
    PARSE_ERROR:        "Could not parse AI response. Please retry.",
    NOT_ENOUGH_CONTENT: "Not enough readable content found on this page.",
    MODEL_NOT_FOUND:    "Model unavailable. All fallback models failed.",
  };
  return map[err.message] || err.message || "An unexpected error occurred.";
}


  async function runTests() {
    console.log("Running tests...");
    try {
      const result = await handleSummarize({ url: 'https://example.com', content: 'This is a long enough content piece for testing purposes, hopefully at least 50 chars. '.repeat(10), title: 'Test' });
      console.log("handleSummarize successful:", result);
      
      const parsed = parseAiResponse('{"summary":["test"],"key_insights":[],"reading_time":"1 min","word_count":10,"topic":"test","key_phrases":[]}');
      console.log("parseAiResponse successful:", parsed);
      
      console.log("ALL TESTS PASSED!");
    } catch (e) {
      console.error("Test failed:", e);
      process.exit(1);
    }
  }
  runTests();
