/**
 * settings.js — PageSage Settings Page
 *
 * Handles:
 *  - API key save / validate / delete
 *  - Cache stats display and clear
 *  - Theme toggle (synced with popup)
 */

"use strict";

const $ = (id) => document.getElementById(id);

const el = {
  page:            $("page"),
  themeToggle:     $("themeToggle"),
  apiKeyInput:     $("apiKeyInput"),
  toggleVisibility:$("toggleVisibility"),
  keyStatus:       $("keyStatus"),
  saveKeyBtn:      $("saveKeyBtn"),
  deleteKeyBtn:    $("deleteKeyBtn"),
  cacheStats:      $("cacheStats"),
  clearCacheBtn:   $("clearCacheBtn"),
};

// ─── Init ─────────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", async () => {
  await applyTheme();
  await loadApiKey();
  await loadCacheStats();
  bindEvents();
});

async function applyTheme() {
  const { theme } = await chrome.storage.sync.get("theme");
  document.documentElement.setAttribute("data-theme", theme || "dark");
}

async function loadApiKey() {
  const { apiKey } = await chrome.storage.sync.get("apiKey");
  if (apiKey) {
    // Show masked key
    el.apiKeyInput.value = apiKey;
    setStatus("ok", "✓ API key is saved");
  } else {
    setStatus("info", "No API key set");
  }
}

async function loadCacheStats() {
  chrome.storage.local.getBytesInUse(null, (bytes) => {
    chrome.storage.local.get(null, (items) => {
      const cacheEntries = Object.keys(items).filter((k) => k.startsWith("ps_cache_")).length;
      const kb = (bytes / 1024).toFixed(1);
      el.cacheStats.textContent = cacheEntries > 0
        ? `${cacheEntries} cached page${cacheEntries !== 1 ? "s" : ""} · ${kb} KB used`
        : "No cached summaries";
    });
  });
}

// ─── Events ───────────────────────────────────────────────────────────────────

function bindEvents() {
  el.saveKeyBtn.addEventListener("click", saveKey);
  el.deleteKeyBtn.addEventListener("click", deleteKey);
  el.clearCacheBtn.addEventListener("click", clearAllCache);
  el.themeToggle.addEventListener("click", toggleTheme);
  el.toggleVisibility.addEventListener("click", toggleKeyVisibility);

  el.apiKeyInput.addEventListener("input", () => {
    const val = el.apiKeyInput.value.trim();
    if (!val) setStatus("info", "No API key set");
    else setStatus("info", "Press Save to apply");
  });

  el.apiKeyInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveKey();
  });
}

// ─── API Key ──────────────────────────────────────────────────────────────────

async function saveKey() {
  const key = el.apiKeyInput.value.trim();

  if (!key) {
    setStatus("err", "✗ Please enter an API key");
    return;
  }

  // Gemini keys are typically 39 chars and start with "AIza"
  if (key.length < 20) {
    setStatus("err", "✗ Key too short — paste the full key from Google AI Studio");
    return;
  }

  // Save the key immediately — don't block on validation
  await chrome.storage.sync.set({ apiKey: key });
  setStatus("loading", "Key saved. Validating…");
  el.saveKeyBtn.disabled = true;

  try {
    const response = await chrome.runtime.sendMessage({
      type: "VALIDATE_KEY",
      apiKey: key
    });

    if (response && response.valid) {
      setStatus("ok", "✓ API key saved and validated successfully");
    } else {
      // Key is saved — just warn the user it couldn't be confirmed
      setStatus("info", "✓ Key saved. Could not confirm it live — it will be tested on first summarize.");
    }
  } catch (e) {
    setStatus("ok", "✓ API key saved. It will be tested on first use.");
  } finally {
    el.saveKeyBtn.disabled = false;
  }
}

async function deleteKey() {
  if (!confirm("Remove the saved API key?")) return;
  await chrome.storage.sync.remove("apiKey");
  el.apiKeyInput.value = "";
  setStatus("info", "API key removed");
}

function toggleKeyVisibility() {
  const isPassword = el.apiKeyInput.type === "password";
  el.apiKeyInput.type = isPassword ? "text" : "password";
  el.toggleVisibility.querySelector(".eye-open").classList.toggle("hidden-svg", isPassword);
  el.toggleVisibility.querySelector(".eye-shut").classList.toggle("hidden-svg", !isPassword);
  el.toggleVisibility.setAttribute("aria-label", isPassword ? "Hide API key" : "Show API key");
}

// ─── Cache ────────────────────────────────────────────────────────────────────

async function clearAllCache() {
  if (!confirm("Clear all cached summaries?")) return;

  await chrome.runtime.sendMessage({ type: "CLEAR_ALL_CACHE" });
  el.cacheStats.textContent = "Cache cleared";

  setTimeout(loadCacheStats, 500);
}

// ─── Theme ────────────────────────────────────────────────────────────────────

async function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "dark";
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  await chrome.storage.sync.set({ theme: next });
}

// ─── Status Helper ────────────────────────────────────────────────────────────

function setStatus(type, text) {
  el.keyStatus.textContent = text;
  el.keyStatus.className = `status-row status-${type}`;
}
