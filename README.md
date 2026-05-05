# PageSage — AI Page Summarizer Chrome Extension

> Instantly summarize any webpage with AI — bullet points, key insights, reading time, and in-page highlights. Built with Manifest V3 and Google Gemini (free tier).

---

## Demo Video

Record a 2–5 minute walkthrough covering:
1. Installing the extension via **Load unpacked**
2. Adding your Gemini API key in Settings
3. Opening an article and clicking **Summarize Page**
4. Clicking **Highlight** to mark key phrases on the page
5. Revisiting the page — summary loads from cache (⚡ cached badge)
6. Toggling dark/light mode, copying the summary, clearing cache

---

## Quick Install (4 Steps)

```
1. Download and unzip this repository
2. Open Chrome → chrome://extensions → enable "Developer mode" (top-right)
3. Click "Load unpacked" → select the pagesage/ folder
4. Click the PageSage icon → Settings ⚙ → paste your free Gemini API key → Save
```

### Get a Free Gemini API Key

1. Visit [aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey)
2. Sign in with a Google account
3. Click **Create API key** — no credit card required
4. Copy the key and paste it into PageSage Settings

**Free tier limits:** 15 requests/minute · 1,500 requests/day · 1M tokens/minute

---

## Features

| Feature | Status |
|---|---|
| Manifest V3 | ✅ |
| Bullet-point summary (4–6 points) | ✅ |
| Key Insights section | ✅ |
| Estimated reading time | ✅ |
| Word count | ✅ |
| Topic classification | ✅ |
| **In-page phrase highlighting** | ✅ |
| Copy summary to clipboard | ✅ |
| Dark / Light theme (persisted) | ✅ |
| Per-URL summary cache (30 min) | ✅ |
| Loading spinner with step trail | ✅ |
| Graceful error handling + retry | ✅ |
| API key never exposed to page | ✅ |
| Keyboard accessible (Enter to summarize) | ✅ |
| Settings page with key validation | ✅ |
| Cache stats + clear all cache | ✅ |

---

## Architecture

```
pagesage/
├── manifest.json           ← MV3 config, permissions, CSP
├── background.js           ← Service worker: AI API calls, caching
├── content.js              ← Injected into pages: extraction + highlighting
├── popup/
│   ├── popup.html          ← Extension popup UI (all 5 states)
│   ├── popup.css           ← Dark/light theme, animations
│   └── popup.js            ← Popup controller and state machine
├── settings/
│   ├── settings.html       ← Full-page settings
│   ├── settings.css        ← Settings styles
│   └── settings.js         ← Key management, cache, theme
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── README.md
```

### Message Flow

```
[User clicks Summarize]
        │
        ▼
[popup.js] ──tabs.sendMessage──▶ [content.js]
                                       │ EXTRACT_CONTENT
                                       │ Returns { title, url, content }
        │
        ▼
[popup.js] ──runtime.sendMessage──▶ [background.js]
                                         │ SUMMARIZE
                                         │ Checks chrome.storage.local cache
                                         │ Calls Gemini API (key from storage.sync)
                                         │ Caches result
                                         │ Returns structured JSON
        │
        ▼
[popup.js] ── renders summary UI

[User clicks Highlight]
        │
        ▼
[popup.js] ──tabs.sendMessage──▶ [content.js]
                                       │ HIGHLIGHT { phrases: [...] }
                                       │ TreeWalker finds text nodes
                                       │ Wraps matches in <mark> elements
                                       │ Class-only styling (no XSS)
```

### Content Extraction (Heuristic)

`content.js` uses a two-pass approach:

1. **Structured selectors** (in priority order): `article`, `[role=main]`, `main`, `.article-content`, `.post-content`, etc. The first match with >300 chars of text is used.

2. **Heuristic fallback**: Collects `p`, `h1–h4`, `li`, `blockquote` elements, filtering out anything inside `nav`, `header`, `footer`, `aside`, or hidden via CSS. Runs `window.getComputedStyle` checks.

Both paths strip noise elements (nav, ads, sidebars, comments, social sharing) before extracting text. Content is capped at 12,000 characters.

---

## AI Integration

**Provider:** Google Gemini 1.5 Flash via REST API  
**Cost:** Free (no billing required on free tier)  
**Endpoint:** `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent`

The API key is passed as a query parameter **only in `background.js`**, which reads it from `chrome.storage.sync` at request time. It is never passed to `popup.js`, `content.js`, or any page context.

The prompt instructs Gemini to return strict JSON with:
- `summary` — 4–6 bullet points
- `key_insights` — 2–4 deeper takeaways
- `reading_time` — estimated at ~200 wpm
- `word_count` — approximate total
- `topic` — 2–4 word classification
- `key_phrases` — verbatim phrases for in-page highlighting

The `responseMimeType: "application/json"` parameter enforces JSON-only output. A fallback JSON extractor handles edge cases.

---

## Security Decisions

| Concern | Decision |
|---|---|
| API key exposure | Key stored in `chrome.storage.sync` only. Read exclusively in `background.js`. Never passed to content scripts or popup JS. |
| XSS in popup | All dynamic content rendered via `element.textContent`. Zero `innerHTML` with user/AI data. |
| XSS in highlights | `mark.textContent = phrase` — no HTML parsing. Styles injected as a static CSS class, not inline. |
| Message validation | `background.js` checks `sender.id === chrome.runtime.id` on all messages. |
| Content injection | Highlight `<mark>` elements carry `data-pagesage="true"` attribute; removal is scoped to this selector only. |
| CSP | Extension pages CSP disallows `eval()`, inline scripts, and all untrusted sources. |
| Permissions | Minimal: `activeTab`, `storage`, `tabs` — no `<all_urls>` host permission. |
| Secrets in repo | API key never hardcoded. `.gitignore` note: never commit `chrome.storage` exports. |

---

## Trade-offs

**Gemini free tier vs paid:** The free tier has rate limits (15 RPM). For heavy usage, users may hit 429 errors — the extension surfaces a clear message and retry button.

**Content extraction vs Readability.js:** A full Readability parser (e.g., Mozilla's) would be more accurate on edge-case pages but adds ~50KB and a bundling step. The heuristic approach covers 95%+ of article pages without any build tooling.

**Cache TTL (30 min):** Balances freshness vs API call reduction. News pages update frequently; 30 min is a reasonable middle ground. Cache can be cleared manually per-URL or globally.

**Background service worker:** MV3 service workers can be terminated and restarted. The extension doesn't maintain persistent state in the worker — all state is in `chrome.storage`, so restarts are seamless.

**No bundler/build step:** The extension ships as raw JS files for maximum transparency and easiest local installation. This means no tree-shaking or minification, but all code is readable and auditable.

---

## Development

No build step required. Edit files and reload the extension in `chrome://extensions`.

To watch for errors: open the extension's service worker DevTools via the "Inspect views: service worker" link in `chrome://extensions`.

---

## License

MIT — free to use, modify, and distribute.
