/**
 * popup.js — PageSage Popup Controller
 *
 * Manages all UI states and orchestrates:
 *  - Page info retrieval
 *  - Content extraction (via content script)
 *  - AI summarization (via background)
 *  - In-page highlighting (via content script)
 *  - Theme toggling, copy, cache clearing
 *  - Keyboard accessibility
 */

"use strict";

// ─── DOM Refs ─────────────────────────────────────────────────────────────────

const $ = (id) => document.getElementById(id);

const el = {
  root:            $("root"),
  pageTitle:       $("pageTitle"),
  // Panes
  paneNoKey:       $("paneNoKey"),
  paneIdle:        $("paneIdle"),
  paneLoading:     $("paneLoading"),
  paneError:       $("paneError"),
  paneSummary:     $("paneSummary"),
  // Idle
  summarizeBtn:    $("summarizeBtn"),
  // Loading steps
  loadingLabel:    $("loadingLabel"),
  stepRead:        $("stepRead"),
  stepSend:        $("stepSend"),
  stepGen:         $("stepGen"),
  // Error
  errorTitle:      $("errorTitle"),
  errorBody:       $("errorBody"),
  retryBtn:        $("retryBtn"),
  errorSettingsBtn:$("errorSettingsBtn"),
  // Summary meta
  metaTopic:       $("metaTopic"),
  metaTime:        $("metaTime"),
  metaWords:       $("metaWords"),
  cacheBadge:      $("cacheBadge"),
  // Summary content
  summaryList:     $("summaryList"),
  insightsList:    $("insightsList"),
  // Actions
  highlightBtn:    $("highlightBtn"),
  copyBtn:         $("copyBtn"),
  copyLabel:       $("copyLabel"),
  refreshBtn:      $("refreshBtn"),
  clearBtn:        $("clearBtn"),
  // Header
  themeToggle:     $("themeToggle"),
  settingsBtn:     $("settingsBtn"),
  openSettingsFromNoKey: $("openSettingsFromNoKey"),
};

// ─── App State ────────────────────────────────────────────────────────────────

let currentTab    = null;
let currentSummary = null;
let isHighlighted  = false;

// ─── Init ─────────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", async () => {
  applyTheme(await getTheme());
  bindEvents();
  await init();
});

async function init() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTab = tab;

    // Show page title
    const title = tab.title || tab.url || "Unknown page";
    el.pageTitle.textContent = title.length > 60 ? title.slice(0, 60) + "…" : title;
    el.pageTitle.title = tab.title || "";

    // Check API key
    const { apiKey } = await chrome.storage.sync.get("apiKey");
    if (!apiKey) {
      showPane("nokey");
      return;
    }

    showPane("idle");
    el.summarizeBtn.focus();

  } catch (err) {
    showError("Initialization Error", "Could not access the current tab. Try reopening the extension.");
  }
}

// ─── Event Bindings ───────────────────────────────────────────────────────────

function bindEvents() {
  el.summarizeBtn.addEventListener("click", startSummarize);
  el.retryBtn.addEventListener("click", startSummarize);
  el.refreshBtn.addEventListener("click", () => startSummarize(true));
  el.clearBtn.addEventListener("click", handleClear);
  el.highlightBtn.addEventListener("click", toggleHighlight);
  el.copyBtn.addEventListener("click", copySummary);

  el.settingsBtn.addEventListener("click", openSettings);
  el.openSettingsFromNoKey.addEventListener("click", openSettings);
  el.errorSettingsBtn.addEventListener("click", openSettings);

  el.themeToggle.addEventListener("click", toggleTheme);

  // Keyboard: Enter triggers summarize from idle pane
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && el.paneIdle.classList.contains("hidden") === false) {
      startSummarize();
    }
  });
}

// ─── Summarize Flow ───────────────────────────────────────────────────────────

async function startSummarize(forceRefresh = false) {
  if (!currentTab) return;

  try {
    // Step 1: Read page
    showPane("loading");
    setStep("read", "active");

    let content, title;

    try {
      const extracted = await sendToContentScript({ type: "EXTRACT_CONTENT" });
      content = extracted?.content || "";
      title   = extracted?.title || currentTab.title || "";
    } catch (e) {
      // Content script may not be injected on special pages
      content = "";
      title = currentTab.title || "";
    }

    const url = currentTab.url;

    // Step 2: Clear cache if refreshing
    if (forceRefresh) {
      await chrome.runtime.sendMessage({ type: "CLEAR_CACHE", url });
    }

    setStep("read", "done");
    setStep("send", "active");
    el.loadingLabel.textContent = "Contacting AI…";

    // Step 3: Request summary from background
    setStep("send", "done");
    setStep("gen", "active");
    el.loadingLabel.textContent = "Generating summary…";

    const result = await chrome.runtime.sendMessage({
      type: "SUMMARIZE",
      payload: { url, content, title }
    });

    setStep("gen", "done");

    if (result.error) {
      showError("Summarization Failed", result.error);
      return;
    }

    currentSummary = result;
    isHighlighted  = false;
    renderSummary(result);
    showPane("summary");

  } catch (err) {
    showError("Unexpected Error", err.message || "Something went wrong. Please try again.");
  }
}

// ─── Render Summary ───────────────────────────────────────────────────────────

function renderSummary(data) {
  // Meta
  el.metaTopic.textContent = data.topic || "General";

  el.metaTime.innerHTML = `
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
    </svg>
    ${escapeText(data.reading_time || "—")}
  `;

  el.metaWords.innerHTML = `
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>
    </svg>
    ${data.word_count ? data.word_count.toLocaleString() + " words" : "—"}
  `;

  if (data.fromCache) {
    el.cacheBadge.classList.remove("hidden");
  } else {
    el.cacheBadge.classList.add("hidden");
  }

  // Summary bullets
  el.summaryList.innerHTML = "";
  (data.summary || []).forEach((point) => {
    const li = document.createElement("li");
    li.textContent = point; // textContent — no XSS
    el.summaryList.appendChild(li);
  });

  // Key insights
  el.insightsList.innerHTML = "";
  (data.key_insights || []).forEach((insight) => {
    const li = document.createElement("li");
    li.textContent = insight;
    el.insightsList.appendChild(li);
  });

  // Reset highlight button
  el.highlightBtn.setAttribute("aria-pressed", "false");
  el.highlightBtn.classList.remove("act-btn--accent");
  // Re-add accent class (it's always accent-styled, aria-pressed controls fill)
  el.highlightBtn.classList.add("act-btn--accent");
}

// ─── Highlighting ─────────────────────────────────────────────────────────────

async function toggleHighlight() {
  if (!currentTab || !currentSummary) return;

  if (isHighlighted) {
    await sendToContentScript({ type: "CLEAR_HIGHLIGHTS" });
    isHighlighted = false;
    el.highlightBtn.setAttribute("aria-pressed", "false");
    el.highlightBtn.querySelector("span").textContent = "Highlight";
  } else {
    const phrases = currentSummary.key_phrases || [];
    if (phrases.length === 0) return;
    await sendToContentScript({ type: "HIGHLIGHT", phrases });
    isHighlighted = true;
    el.highlightBtn.setAttribute("aria-pressed", "true");
    el.highlightBtn.querySelector("span").textContent = "Clear HL";
  }
}

// ─── Copy ─────────────────────────────────────────────────────────────────────

async function copySummary() {
  if (!currentSummary) return;

  const lines = [];
  lines.push(`📄 ${currentTab?.title || "Page Summary"}`);
  lines.push(`🏷 ${currentSummary.topic || "General"} · ${currentSummary.reading_time || ""} · ${currentSummary.word_count ? currentSummary.word_count + " words" : ""}`);
  lines.push("");
  lines.push("── Summary ──");
  (currentSummary.summary || []).forEach((b) => lines.push(`• ${b}`));

  if (currentSummary.key_insights?.length) {
    lines.push("");
    lines.push("── Key Insights ──");
    (currentSummary.key_insights || []).forEach((i) => lines.push(`» ${i}`));
  }

  lines.push("");
  lines.push(`Source: ${currentTab?.url || ""}`);
  lines.push("Summarized with PageSage");

  try {
    await navigator.clipboard.writeText(lines.join("\n"));
    el.copyLabel.textContent = "Copied!";
    setTimeout(() => { el.copyLabel.textContent = "Copy"; }, 1800);
  } catch (_) {
    el.copyLabel.textContent = "Failed";
    setTimeout(() => { el.copyLabel.textContent = "Copy"; }, 1800);
  }
}

// ─── Clear / Reset ────────────────────────────────────────────────────────────

async function handleClear() {
  // Clear highlights from page
  if (isHighlighted && currentTab) {
    try { await sendToContentScript({ type: "CLEAR_HIGHLIGHTS" }); } catch (_) {}
    isHighlighted = false;
  }

  // Clear cached summary for this URL
  if (currentTab?.url) {
    chrome.runtime.sendMessage({ type: "CLEAR_CACHE", url: currentTab.url });
  }

  currentSummary = null;
  showPane("idle");
  setTimeout(() => el.summarizeBtn.focus(), 50);
}

// ─── State / Pane Management ──────────────────────────────────────────────────

const PANES = {
  nokey:   el.paneNoKey,
  idle:    el.paneIdle,
  loading: el.paneLoading,
  error:   el.paneError,
  summary: el.paneSummary,
};

function showPane(name) {
  Object.values(PANES).forEach((p) => p.classList.add("hidden"));
  const pane = PANES[name];
  if (pane) {
    pane.classList.remove("hidden");
  }
}

function showError(title, body) {
  el.errorTitle.textContent = title;
  el.errorBody.textContent  = body;
  showPane("error");
  el.retryBtn.focus();
}

function setStep(step, state) {
  const map = { read: el.stepRead, send: el.stepSend, gen: el.stepGen };
  const el_ = map[step];
  if (!el_) return;
  el_.classList.remove("active", "done");
  if (state) el_.classList.add(state);
}

// ─── Content Script Messaging ─────────────────────────────────────────────────

function sendToContentScript(msg) {
  return new Promise((resolve, reject) => {
    if (!currentTab?.id) return reject(new Error("No tab"));
    chrome.tabs.sendMessage(currentTab.id, msg, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(response);
      }
    });
  });
}

// ─── Settings ─────────────────────────────────────────────────────────────────

function openSettings() {
  chrome.runtime.openOptionsPage();
}

// ─── Theme ────────────────────────────────────────────────────────────────────

async function getTheme() {
  const { theme } = await chrome.storage.sync.get("theme");
  return theme || "dark";
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
}

async function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "dark";
  const next = current === "dark" ? "light" : "dark";
  applyTheme(next);
  await chrome.storage.sync.set({ theme: next });
}

// ─── Utils ────────────────────────────────────────────────────────────────────

function escapeText(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
