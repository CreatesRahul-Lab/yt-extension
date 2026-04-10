// background.js — Service worker for YouTube Focus Mode
// Manages mode + God-mode persistence, tab-close recovery, and startup restore.

const DEFAULT_STATE = { mode: 'off' };
const VALID_MODES = new Set(['off', 'normal', 'advanced', 'god']);
const GOD_KEY = 'godState';

// Tabs currently under a God-mode lock. Not persisted — re-populated on
// GOD_LOCK messages from content scripts.
const godTabs = new Set();

function reinjectContentScript(tabId) {
  if (!chrome.scripting || !chrome.scripting.executeScript) return;
  chrome.scripting.executeScript({
    target: { tabId },
    files: ['content.js'],
  }).catch(() => {});
}

// ── Install / startup ───────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(['mode', GOD_KEY], (data) => {
    if (!VALID_MODES.has(data.mode)) {
      chrome.storage.local.set(DEFAULT_STATE);
    }
  });
});

// Restore a locked video after a restart (e.g., laptop was shut down).
chrome.runtime.onStartup.addListener(() => {
  chrome.storage.local.get(['mode', GOD_KEY], (data) => {
    const god = data[GOD_KEY];
    if (data.mode === 'god' && god && god.url && !god.completed) {
      chrome.tabs.create({ url: god.url, active: true });
    }
  });
});

// Also try to restore on service-worker wake if there's a stale lock but no
// open YouTube tab. Harmless if nothing to do.
(function restoreIfNeeded() {
  chrome.storage.local.get(['mode', GOD_KEY], (data) => {
    const god = data[GOD_KEY];
    if (data.mode !== 'god' || !god || !god.url || god.completed) return;
    chrome.tabs.query({ url: 'https://www.youtube.com/*' }, (tabs) => {
      const alreadyOpen = tabs.some((t) => t.url && t.url.startsWith(god.url.split('&')[0]));
      if (!alreadyOpen) chrome.tabs.create({ url: god.url, active: true });
    });
  });
})();

// ── Tab-close recovery ─────────────────────────────────────────────────────
// God mode cannot truly block tab close, but we reopen the tab immediately
// if the video had not yet completed.

chrome.tabs.onRemoved.addListener((tabId) => {
  if (!godTabs.has(tabId)) return;
  godTabs.delete(tabId);
  chrome.storage.local.get(['mode', GOD_KEY], (data) => {
    const god = data[GOD_KEY];
    if (data.mode === 'god' && god && god.url && !god.completed) {
      chrome.tabs.create({ url: god.url, active: true });
    }
  });
});

// ── Messaging ──────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'GET_STATE') {
    chrome.storage.local.get(['mode', GOD_KEY], (data) => {
      const mode = VALID_MODES.has(data.mode) ? data.mode : 'off';
      sendResponse({ mode, godState: data[GOD_KEY] ?? null });
    });
    return true;
  }

  if (message.type === 'SET_STATE') {
    const mode = VALID_MODES.has(message.mode) ? message.mode : 'off';
    const writes = { mode };
    const ops = [new Promise((r) => chrome.storage.local.set(writes, r))];
    if (mode !== 'god') {
      ops.push(new Promise((r) => chrome.storage.local.remove(GOD_KEY, r)));
      godTabs.clear();
    }
    Promise.all(ops).then(() => {
      chrome.tabs.query({ url: 'https://www.youtube.com/*' }, (tabs) => {
        tabs.forEach((tab) => {
          // Try to talk to the existing content script. If it's orphaned
          // (e.g. the extension was reloaded), re-inject it so the new mode
          // applies without a tab refresh.
          chrome.tabs.sendMessage(tab.id, { type: 'STATE_CHANGED', mode })
            .catch(() => reinjectContentScript(tab.id));
        });
      });
      sendResponse({ ok: true, mode });
    });
    return true;
  }

  if (message.type === 'GOD_LOCK') {
    const tabId = sender.tab?.id;
    if (tabId != null) godTabs.add(tabId);
    chrome.storage.local.set({ [GOD_KEY]: { ...message.state, completed: false } }, () => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message.type === 'GOD_PROGRESS') {
    chrome.storage.local.get(GOD_KEY, (data) => {
      const prev = data[GOD_KEY] ?? {};
      chrome.storage.local.set({
        [GOD_KEY]: { ...prev, ...message.state, completed: false },
      }, () => sendResponse({ ok: true }));
    });
    return true;
  }

  if (message.type === 'GOD_RELEASE') {
    const tabId = sender.tab?.id;
    if (tabId != null) godTabs.delete(tabId);
    chrome.storage.local.get(GOD_KEY, (data) => {
      const prev = data[GOD_KEY] ?? {};
      chrome.storage.local.set({
        [GOD_KEY]: { ...prev, completed: true },
      }, () => sendResponse({ ok: true }));
    });
    return true;
  }
});
