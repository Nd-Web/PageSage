/**
 * content.js — PageSage Content Script
 *
 * Injected into every page at document_idle.
 * Responsibilities:
 *  - Extract readable page content (heuristic + structured)
 *  - Highlight key phrases in the DOM on request
 *  - Clear highlights on request
 *
 * Security: never executes arbitrary HTML; all DOM writes use textContent.
 */

(function () {
  "use strict";

  // Guard: prevent double-injection
  if (window.__pagesageInjected) return;
  window.__pagesageInjected = true;

  // ─── Message Listener ───────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Only accept messages from our extension
    if (sender.id !== chrome.runtime.id && !sender.tab) return false;

    switch (message.type) {
      case "EXTRACT_CONTENT":
        sendResponse(extractContent());
        return false;

      case "HIGHLIGHT":
        if (Array.isArray(message.phrases) && message.phrases.length > 0) {
          highlightPhrases(message.phrases);
          sendResponse({ success: true });
        } else {
          sendResponse({ success: false, reason: "No phrases provided" });
        }
        return false;

      case "CLEAR_HIGHLIGHTS":
        clearHighlights();
        sendResponse({ success: true });
        return false;

      default:
        return false;
    }
  });

  // ─── Content Extraction ─────────────────────────────────────────────────────

  function extractContent() {
    return {
      title: document.title || "",
      url: window.location.href,
      content: extractReadableText()
    };
  }

  function extractReadableText() {
    // 1. Try structured article selectors in priority order
    const articleSelectors = [
      "article",
      "[role='main']",
      "main",
      "#article-body",
      "#article-content",
      ".article-content",
      ".article-body",
      ".post-content",
      ".post-body",
      ".entry-content",
      ".content-body",
      ".story-body",
      ".story-content",
      ".news-article",
      "#main-content",
      "#content",
      ".content"
    ];

    for (const selector of articleSelectors) {
      const el = document.querySelector(selector);
      if (!el) continue;
      const text = cleanText(el);
      if (text.length > 300) {
        return truncate(text, 12000);
      }
    }

    // 2. Heuristic fallback: gather high-signal text nodes
    return truncate(heuristicExtract(), 12000);
  }

  /**
   * Clones the element, strips noise children, returns clean text.
   */
  function cleanText(el) {
    const clone = el.cloneNode(true);

    // Remove all noise elements
    [
      "nav", "header", "footer", "aside",
      "script", "style", "noscript", "iframe",
      "svg", "canvas", "video", "audio",
      ".nav", ".navbar", ".navigation", ".menu",
      ".sidebar", ".side-bar", ".widget",
      ".ad", ".ads", ".advertisement", ".sponsor",
      ".social", ".share", ".sharing",
      ".comments", ".comment", ".comment-section",
      ".related", ".recommended", ".more-stories",
      ".newsletter", ".subscribe", ".subscription",
      ".cookie", ".popup", ".modal", ".overlay",
      "[aria-hidden='true']", "[role='navigation']",
      "[role='complementary']", "[role='banner']"
    ].forEach((sel) => {
      try {
        clone.querySelectorAll(sel).forEach((n) => n.remove());
      } catch (_) {}
    });

    return (clone.innerText || clone.textContent || "")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  }

  /**
   * Fallback: collect p, h1–h4, li elements with meaningful content,
   * skipping anything inside nav/header/footer/aside.
   */
  function heuristicExtract() {
    const blocks = [];

    document.querySelectorAll("h1, h2, h3, h4, p, li, blockquote, td, th").forEach((el) => {
      if (isInsideNoise(el)) return;
      if (isHidden(el)) return;

      const text = (el.innerText || el.textContent || "").trim();
      if (text.length < 25) return;
      if (text.split(" ").length < 5) return; // Skip very short fragments

      // Prefer elements with more text density
      blocks.push(text);
    });

    return blocks.join("\n\n");
  }

  function isInsideNoise(el) {
    const noiseTags = new Set(["nav", "header", "footer", "aside"]);
    const noiseClasses = ["nav", "navbar", "sidebar", "advertisement", "ad", "menu", "footer", "header"];

    let node = el.parentElement;
    while (node && node !== document.body) {
      const tag = node.tagName?.toLowerCase();
      if (noiseTags.has(tag)) return true;
      const cl = node.className;
      if (typeof cl === "string" && noiseClasses.some((c) => cl.toLowerCase().includes(c))) return true;
      node = node.parentElement;
    }
    return false;
  }

  function isHidden(el) {
    try {
      const style = window.getComputedStyle(el);
      return style.display === "none" || style.visibility === "hidden" || style.opacity === "0";
    } catch (_) {
      return false;
    }
  }

  function truncate(str, maxLen) {
    if (str.length <= maxLen) return str;
    return str.slice(0, maxLen) + "…";
  }

  // ─── In-Page Highlighting ───────────────────────────────────────────────────

  const MARK_CLASS = "pagesage-hl";
  const MARK_ATTR = "data-pagesage";
  const STYLES_ID = "pagesage-styles";

  function injectStyles() {
    if (document.getElementById(STYLES_ID)) return;

    const style = document.createElement("style");
    style.id = STYLES_ID;
    // All styling via class only — no user content in styles
    style.textContent = [
      `.${MARK_CLASS}[${MARK_ATTR}]{`,
      "  background:rgba(0,220,255,0.22)!important;",
      "  color:inherit!important;",
      "  border-bottom:2px solid rgba(0,200,240,0.75)!important;",
      "  border-radius:3px!important;",
      "  padding:0 2px!important;",
      "  cursor:default!important;",
      "  transition:background 0.15s ease!important;",
      "}",
      `.${MARK_CLASS}[${MARK_ATTR}]:hover{`,
      "  background:rgba(0,220,255,0.40)!important;",
      "}"
    ].join("");

    (document.head || document.documentElement).appendChild(style);
  }

  function highlightPhrases(phrases) {
    clearHighlights();
    injectStyles();

    // Normalise phrases: filter short/empty, deduplicate
    const clean = [...new Set(
      phrases
        .map((p) => String(p).trim())
        .filter((p) => p.length >= 4)
    )];

    if (clean.length === 0) return;

    // Walk all text nodes in body
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;

          const tag = parent.tagName?.toLowerCase();
          const skipTags = new Set(["script", "style", "noscript", "code", "pre", "textarea", "input"]);
          if (skipTags.has(tag)) return NodeFilter.FILTER_REJECT;

          // Skip already-highlighted nodes
          if (parent.classList.contains(MARK_CLASS)) return NodeFilter.FILTER_REJECT;

          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    // Collect all text nodes first to avoid mutation during walk
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      textNodes.push(node);
    }

    // Process each text node
    for (const textNode of textNodes) {
      const original = textNode.textContent;
      if (!original.trim()) continue;

      // Find first matching phrase
      let matched = false;
      for (const phrase of clean) {
        const lowerOriginal = original.toLowerCase();
        const lowerPhrase = phrase.toLowerCase();
        const idx = lowerOriginal.indexOf(lowerPhrase);

        if (idx === -1) continue;

        try {
          const before = original.slice(0, idx);
          const match = original.slice(idx, idx + phrase.length);
          const after = original.slice(idx + phrase.length);

          const frag = document.createDocumentFragment();

          if (before) frag.appendChild(document.createTextNode(before));

          const mark = document.createElement("mark");
          mark.className = MARK_CLASS;
          mark.setAttribute(MARK_ATTR, "true");
          mark.textContent = match; // textContent only — no XSS possible

          frag.appendChild(mark);
          if (after) frag.appendChild(document.createTextNode(after));

          textNode.parentNode.replaceChild(frag, textNode);
          matched = true;
        } catch (_) {
          // Skip if DOM manipulation fails (e.g., detached node)
        }

        if (matched) break; // One highlight per text node
      }
    }
  }

  function clearHighlights() {
    const marks = document.querySelectorAll(`.${MARK_CLASS}[${MARK_ATTR}]`);
    marks.forEach((mark) => {
      const parent = mark.parentNode;
      if (!parent) return;
      const text = document.createTextNode(mark.textContent);
      parent.replaceChild(text, mark);
      try { parent.normalize(); } catch (_) {}
    });
  }
})();
