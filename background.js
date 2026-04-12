// background.js — Service worker for YouTube Focus Mode
// Manages mode + God-mode persistence, tab-close recovery, and startup restore.

const DEFAULT_STATE = { mode: 'off' };
const VALID_MODES = new Set(['off', 'normal', 'advanced', 'god']);
const GOD_KEY = 'godState';

// Tabs currently under a God-mode lock. Not persisted — re-populated on
// GOD_LOCK messages from content scripts.
const godTabs = new Set();

function getTodayKey() {
  return new Date().toISOString().slice(0, 10); // "YYYY-MM-DD"
}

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
    chrome.storage.local.get(['mode', GOD_KEY, 'sessionAlertMins', 'dailyLimitMins', 'watchStats'], (data) => {
      const mode = VALID_MODES.has(data.mode) ? data.mode : 'off';
      const todayKey = getTodayKey();
      const todaySecs = (data.watchStats || {})[todayKey] || 0;
      const limitMins = data.dailyLimitMins || 0;
      sendResponse({
        mode,
        godState: data[GOD_KEY] ?? null,
        prefs: {
          sessionAlertMins: data.sessionAlertMins ?? 0,
          dailyLimitMins: limitMins,
        },
        limitReachedToday: limitMins > 0 && todaySecs >= limitMins * 60,
      });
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

  if (message.type === 'WATCH_TICK') {
    const secs = typeof message.seconds === 'number' ? Math.min(Math.max(message.seconds, 0), 60) : 0;
    if (secs === 0) { sendResponse({ ok: true }); return true; }
    chrome.storage.local.get(['watchStats', 'dailyLimitMins'], (data) => {
      const key = getTodayKey();
      const stats = data.watchStats || {};
      stats[key] = (stats[key] || 0) + secs;
      const limitMins = data.dailyLimitMins || 0;
      chrome.storage.local.set({ watchStats: stats }, () => {
        if (limitMins > 0 && stats[key] >= limitMins * 60) {
          chrome.tabs.query({ url: 'https://www.youtube.com/*' }, (tabs) => {
            tabs.forEach((t) => {
              chrome.tabs.sendMessage(t.id, { type: 'LIMIT_REACHED' }).catch(() => {});
            });
          });
        }
        sendResponse({ ok: true });
      });
    });
    return true;
  }

  if (message.type === 'GET_STATS') {
    chrome.storage.local.get(['watchStats', 'sessionAlertMins', 'dailyLimitMins'], (data) => {
      sendResponse({
        watchStats: data.watchStats || {},
        sessionAlertMins: data.sessionAlertMins ?? 0,
        dailyLimitMins: data.dailyLimitMins ?? 0,
      });
    });
    return true;
  }

  if (message.type === 'GET_QUEUE') {
    chrome.storage.local.get('videoQueue', (data) => {
      sendResponse({ queue: data.videoQueue || [] });
    });
    return true;
  }

  if (message.type === 'SET_QUEUE') {
    const queue = Array.isArray(message.queue) ? message.queue : [];
    chrome.storage.local.set({ videoQueue: queue }, () => {
      sendResponse({ ok: true });
      chrome.tabs.query({ url: 'https://www.youtube.com/*' }, (tabs) => {
        tabs.forEach((t) =>
          chrome.tabs.sendMessage(t.id, { type: 'QUEUE_CHANGED', queue }).catch(() => {})
        );
      });
    });
    return true;
  }

  if (message.type === 'MARK_WATCHED') {
    chrome.storage.local.get(['videoQueue', 'mode'], (data) => {
      const queue = (data.videoQueue || []).map((item) =>
        item.id === message.videoId ? { ...item, watched: true } : item
      );
      const allDone = queue.length > 0 && queue.every((item) => item.watched);
      chrome.storage.local.set({ videoQueue: queue }, () => {
        sendResponse({ ok: true, queue, allDone });
        chrome.tabs.query({ url: 'https://www.youtube.com/*' }, (tabs) => {
          tabs.forEach((t) => {
            const msg = allDone
              ? { type: 'QUEUE_ALL_DONE', mode: data.mode, queue }
              : { type: 'QUEUE_CHANGED', queue };
            chrome.tabs.sendMessage(t.id, msg).catch(() => {});
          });
        });
      });
    });
    return true;
  }

  if (message.type === 'SET_PREFS') {
    const writes = {};
    if (typeof message.sessionAlertMins === 'number') writes.sessionAlertMins = message.sessionAlertMins;
    if (typeof message.dailyLimitMins === 'number') writes.dailyLimitMins = message.dailyLimitMins;
    if (Object.keys(writes).length === 0) { sendResponse({ ok: true }); return true; }
    chrome.storage.local.set(writes, () => {
      sendResponse({ ok: true });
      // Unconditionally re-inject all YouTube tabs so they pick up the new prefs.
      // A PING-based check doesn't work: orphaned/old content scripts still have
      // a message listener alive, so the send resolves instead of rejecting, and
      // .catch() is never triggered. Re-injection is the only reliable approach.
      // We skip God mode to avoid disrupting an active locked session.
      chrome.storage.local.get('mode', (modeData) => {
        if (modeData.mode === 'god') return;
        chrome.tabs.query({ url: 'https://www.youtube.com/*' }, (tabs) => {
          tabs.forEach((t) => reinjectContentScript(t.id));
        });
      });
      // If a daily limit was just set, check immediately whether today's
      // watch time already exceeds it and broadcast LIMIT_REACHED if so.
      const newLimit = writes.dailyLimitMins;
      if (typeof newLimit === 'number' && newLimit > 0) {
        chrome.storage.local.get('watchStats', (data) => {
          const key = getTodayKey();
          const todaySecs = (data.watchStats || {})[key] || 0;
          if (todaySecs >= newLimit * 60) {
            chrome.tabs.query({ url: 'https://www.youtube.com/*' }, (tabs) => {
              tabs.forEach((t) => {
                chrome.tabs.sendMessage(t.id, { type: 'LIMIT_REACHED' }).catch(() => {});
              });
            });
          }
        });
      }
    });
    return true;
  }
});
