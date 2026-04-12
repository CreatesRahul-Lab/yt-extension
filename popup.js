// popup.js — mode selector + info panel

const MODE_INFO = {
  off: {
    title: 'Off',
    desc: 'YouTube behaves normally. Nothing is hidden or locked.',
    allows: [],
    blocks: [],
  },
  normal: {
    title: 'Normal Mode',
    desc: 'A calmer watch page with no recommendations pulling you away.',
    allows: [
      'Home feed, search, and comments',
      'Pause, seek, and fullscreen controls',
    ],
    blocks: [
      'Shorts everywhere (home, sidebar, watch)',
      'Right-side related videos',
      'End-screen overlays & info cards',
      'Autoplay / up-next suggestions',
    ],
  },
  advanced: {
    title: 'Advanced Mode',
    desc: 'Queue wali videos hi dikhegi. Homepage replace ho jaayega queue se. Non-queue videos blocked. Search mein sirf queue wali videos.',
    allows: [
      'Queue mein add ki hui videos dekhna',
      'Full player controls (pause, seek, fullscreen)',
    ],
    blocks: [
      'Everything hidden in Normal Mode',
      'Homepage feed (replaced by your queue)',
      'Non-queue video access (redirect back)',
      'Comments section under videos',
      'Search results not in your queue',
    ],
  },
  god: {
    title: 'God Mode',
    desc: 'Queue mein videos add karo. God mode pehli queued video fullscreen mein auto-play karega. Skip nahi kar sakte. Video khatam hone pe next queue video chalegi. Tab band karo toh wapas khulega.',
    allows: [
      'Queue wali videos dekhna (in order)',
      'Volume control',
    ],
    blocks: [
      'Everything hidden in Advanced Mode',
      'Seeking past furthest watched point',
      'Leaving fullscreen until video finishes',
      'Non-queue video URLs (redirect back)',
      'Closing the tab before queue finishes',
    ],
  },
};

const buttons = document.querySelectorAll('.mode-btn');
const statusPill = document.getElementById('status-pill');
const infoTitle = document.getElementById('info-title');
const infoDesc = document.getElementById('info-desc');
const allowTitle = document.getElementById('allow-title');
const blockTitle = document.getElementById('block-title');
const allowList = document.getElementById('allow-list');
const blockList = document.getElementById('block-list');
const pageNote = document.getElementById('page-note');

function renderList(ul, title, items) {
  ul.innerHTML = '';
  if (!items.length) {
    title.hidden = true;
    ul.hidden = true;
    return;
  }
  title.hidden = false;
  ul.hidden = false;
  for (const text of items) {
    const li = document.createElement('li');
    li.textContent = text;
    ul.appendChild(li);
  }
}

function updateUI(mode) {
  const info = MODE_INFO[mode] ?? MODE_INFO.off;
  statusPill.textContent = info.title;
  statusPill.dataset.mode = mode;
  infoTitle.textContent = info.title;
  infoDesc.textContent = info.desc;
  renderList(allowList, allowTitle, info.allows);
  renderList(blockList, blockTitle, info.blocks);

  buttons.forEach((btn) => {
    const isActive = btn.dataset.mode === mode;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
  });
}

// Load current state directly from storage (MV3-safe)
chrome.storage.local.get('mode', (data) => {
  updateUI(data.mode ?? 'off');
});

// React to mode changes coming from anywhere (background, other popup, another
// tab) so the on/off state is always live.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.mode) return;
  updateUI(changes.mode.newValue ?? 'off');
});

// Check if the active tab is a YouTube page
chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  const url = tabs[0]?.url ?? '';
  if (!url.includes('youtube.com')) {
    pageNote.textContent = 'Open YouTube to see the effect';
    pageNote.style.color = '#f28b28';
  }
});

function showToast(msg) {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(showToast._hideT);
  showToast._hideT = setTimeout(() => t.classList.remove('show'), 4500);
}

function enterFullscreenInTab() {
  const player = document.querySelector('.html5-video-player')
              || document.querySelector('#movie_player');
  const video = document.querySelector('video');
  if (video && video.paused) video.play().catch(() => {});
  if (document.fullscreenElement) return;
  if (player && player.requestFullscreen) {
    player.requestFullscreen().catch(() => {
      const btn = document.querySelector('.ytp-fullscreen-button');
      if (btn) btn.click();
    });
  } else {
    const btn = document.querySelector('.ytp-fullscreen-button');
    if (btn) btn.click();
  }
}

function activateGodMode(prevMode) {
  // Read queue directly from storage — avoids service-worker sleep issues in MV3
  chrome.storage.local.get('videoQueue', (data) => {
    const queue = data.videoQueue || [];
    const firstUnwatched = queue.find((item) => !item.watched);

    if (firstUnwatched) {
      // Queue-based God mode: set mode in storage directly, then navigate.
      updateUI('god');
      chrome.storage.local.set({ mode: 'god' }, () => {
        // Also notify background so it can track godTabs
        chrome.runtime.sendMessage({ type: 'SET_STATE', mode: 'god' }).catch(() => {});
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          const tab = tabs[0];
          if (tab?.url?.includes('youtube.com')) {
            chrome.tabs.update(tab.id, { url: firstUnwatched.url });
          } else {
            chrome.tabs.create({ url: firstUnwatched.url, active: true });
          }
          setTimeout(() => window.close(), 200);
        });
      });
    } else if (queue.length > 0) {
      // All videos watched — nothing to play
      showToast('All queue videos are already watched. Add new videos.');
      updateUI(prevMode);
    } else {
      // No queue — fallback: must already be on a watch page.
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs[0];
        const url = tab?.url ?? '';
        if (!url.includes('youtube.com/watch')) {
          showToast('Add videos to queue first, or open a YouTube video for God mode.');
          updateUI(prevMode);
          return;
        }
        // Set mode directly in storage first, then try fullscreen
        updateUI('god');
        chrome.storage.local.set({ mode: 'god' }, () => {
          chrome.runtime.sendMessage({ type: 'SET_STATE', mode: 'god' }).catch(() => {});
          chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: enterFullscreenInTab,
          }).catch(() => {});
          setTimeout(() => window.close(), 250);
        });
      });
    }
  });
}

buttons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode;
    const prevMode = statusPill.dataset.mode ?? 'off';
    if (mode === 'god') {
      activateGodMode(prevMode);
      return;
    }
    updateUI(mode);
    // Write directly to storage, then notify background
    chrome.storage.local.set({ mode }, () => {
      // Also tell background so it can broadcast STATE_CHANGED to content scripts
      chrome.runtime.sendMessage({ type: 'SET_STATE', mode }).catch(() => {});
    });
  });
});

// ── Tab switching ──────────────────────────────────────────────────────────

const tabBtns = document.querySelectorAll('.tab-btn');
const tabPanels = document.querySelectorAll('.tab-panel');

tabBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    tabBtns.forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    tabPanels.forEach((p) => { p.hidden = p.id !== `tab-${tab}`; });
    if (tab === 'stats') loadStats();
    if (tab === 'queue') loadQueue();
  });
});

// ── Stats helpers ──────────────────────────────────────────────────────────

function formatTime(seconds) {
  if (!seconds || seconds < 1) return '0m';
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm > 0 ? `${h}h ${rm}m` : `${h}h`;
}

function getDateKey(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

function getDayLabel(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'][d.getDay()];
}

function renderStats(data) {
  const stats = data.watchStats || {};

  // Today
  const todayKey = getDateKey(0);
  document.getElementById('today-time').textContent = formatTime(stats[todayKey] || 0);

  // This week
  let weekSecs = 0;
  for (let i = 0; i < 7; i++) weekSecs += stats[getDateKey(i)] || 0;
  document.getElementById('week-time').textContent = formatTime(weekSecs);

  // 7-day bar chart (oldest → newest: index 6 → 0)
  const days = [];
  for (let i = 6; i >= 0; i--) {
    days.push({ key: getDateKey(i), label: getDayLabel(i), secs: stats[getDateKey(i)] || 0 });
  }
  const maxSecs = Math.max(...days.map((d) => d.secs), 1);

  const barsEl = document.getElementById('chart-bars');
  const labelsEl = document.getElementById('chart-labels');
  barsEl.innerHTML = '';
  labelsEl.innerHTML = '';

  days.forEach((day) => {
    const bar = document.createElement('div');
    bar.className = 'chart-bar' + (day.key === todayKey ? ' today' : '');
    bar.style.height = `${Math.max(2, Math.round((day.secs / maxSecs) * 100))}%`;
    bar.title = formatTime(day.secs);
    barsEl.appendChild(bar);

    const label = document.createElement('span');
    label.className = 'chart-label' + (day.key === todayKey ? ' today' : '');
    label.textContent = day.label;
    labelsEl.appendChild(label);
  });

  // Pref controls
  const sessionAlertMins = data.sessionAlertMins ?? 0;
  const dailyLimitMins = data.dailyLimitMins ?? 0;

  const sessionToggle = document.getElementById('session-alert-toggle');
  const sessionInput = document.getElementById('session-alert-input');
  sessionToggle.checked = sessionAlertMins > 0;
  sessionInput.value = sessionAlertMins > 0 ? sessionAlertMins : 30;
  sessionInput.disabled = !sessionToggle.checked;

  const limitToggle = document.getElementById('daily-limit-toggle');
  const limitInput = document.getElementById('daily-limit-input');
  limitToggle.checked = dailyLimitMins > 0;
  limitInput.value = dailyLimitMins > 0 ? dailyLimitMins : 60;
  limitInput.disabled = !limitToggle.checked;
}

function loadStats() {
  // Read directly from storage — no service-worker round-trip that can fail
  // in MV3 when the worker is sleeping between send and sendResponse.
  chrome.storage.local.get(['watchStats', 'sessionAlertMins', 'dailyLimitMins'], (data) => {
    renderStats({
      watchStats: data.watchStats || {},
      sessionAlertMins: data.sessionAlertMins ?? 0,
      dailyLimitMins: data.dailyLimitMins ?? 0,
    });
  });
}

// ── Pref save ─────────────────────────────────────────────────────────────

function savePrefs() {
  const sessionToggle = document.getElementById('session-alert-toggle');
  const sessionInput = document.getElementById('session-alert-input');
  const limitToggle = document.getElementById('daily-limit-toggle');
  const limitInput = document.getElementById('daily-limit-input');

  const sessionAlertMins = sessionToggle.checked
    ? Math.max(1, parseInt(sessionInput.value, 10) || 30)
    : 0;
  const dailyLimitMins = limitToggle.checked
    ? Math.max(1, parseInt(limitInput.value, 10) || 60)
    : 0;

  // Write directly to storage — service worker may be sleeping in MV3
  chrome.storage.local.set({ sessionAlertMins, dailyLimitMins }, () => {
    // Also notify background so it can check daily limit immediately
    chrome.runtime.sendMessage({ type: 'SET_PREFS', sessionAlertMins, dailyLimitMins }).catch(() => {});
  });
}

['session-alert-toggle', 'session-alert-input', 'daily-limit-toggle', 'daily-limit-input'].forEach((id) => {
  const el = document.getElementById(id);
  el.addEventListener('change', () => {
    if (id.includes('toggle')) {
      const inputId = id.replace('toggle', 'input');
      document.getElementById(inputId).disabled = !el.checked;
    }
    savePrefs();
    // Re-read storage after a short delay so the stats panel stays accurate
    // (e.g. if daily limit was just toggled off, the toggle state reflects that)
    setTimeout(loadStats, 300);
  });
});

// ── Queue management ───────────────────────────────────────────────────────

let currentQueue = [];
let draggingIdx = -1;

function extractVideoId(url) {
  try {
    const u = new URL(url.trim());
    // Standard watch URL: youtube.com/watch?v=VIDEO_ID
    if (u.hostname.includes('youtube.com') && u.pathname === '/watch') {
      return u.searchParams.get('v');
    }
    // Live, shorts, embed, v URLs: youtube.com/live/ID, /shorts/ID, /embed/ID, /v/ID
    if (u.hostname.includes('youtube.com')) {
      const pathMatch = u.pathname.match(/^\/(live|shorts|embed|v)\/([a-zA-Z0-9_-]+)/);
      if (pathMatch) return pathMatch[2];
    }
    // Short URL: youtu.be/VIDEO_ID
    if (u.hostname === 'youtu.be') {
      return u.pathname.slice(1).split('?')[0] || null;
    }
  } catch (_) {}
  return null;
}

async function fetchVideoMeta(videoId) {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`
    );
    if (!res.ok) throw new Error('bad response');
    const data = await res.json();
    return { title: data.title || `Video ${videoId}`, channel: data.author_name || 'YouTube' };
  } catch (_) {
    return { title: `Video ${videoId}`, channel: 'YouTube' };
  }
}

function renderQueue(queue) {
  const listEl = document.getElementById('queue-list');
  const emptyEl = document.getElementById('queue-empty');
  listEl.innerHTML = '';

  if (!queue.length) {
    emptyEl.hidden = false;
    return;
  }
  emptyEl.hidden = true;

  queue.forEach((item, index) => {
    const card = document.createElement('div');
    card.className = 'queue-item' + (item.watched ? ' watched' : '');
    card.dataset.index = index;
    card.draggable = true;

    card.innerHTML =
      `<span class="queue-drag-handle">⠿</span>` +
      `<img class="queue-thumb" src="https://img.youtube.com/vi/${item.id}/mqdefault.jpg" alt="" />` +
      `<div class="queue-info">` +
        `<div class="queue-title">${item.title.replace(/</g, '&lt;')}</div>` +
        `<div class="queue-channel">${item.channel.replace(/</g, '&lt;')}</div>` +
      `</div>` +
      (item.watched ? `<span class="queue-watched-badge">✓</span>` : '') +
      `<button class="queue-remove-btn" data-index="${index}" title="Remove">✕</button>`;

    // Drag-and-drop handlers
    card.addEventListener('dragstart', (e) => {
      draggingIdx = index;
      e.dataTransfer.effectAllowed = 'move';
      setTimeout(() => card.classList.add('dragging'), 0);
    });
    card.addEventListener('dragend', () => {
      draggingIdx = -1;
      card.classList.remove('dragging');
      listEl.querySelectorAll('.queue-item').forEach((c) => c.classList.remove('drag-over'));
    });
    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      listEl.querySelectorAll('.queue-item').forEach((c) => c.classList.remove('drag-over'));
      card.classList.add('drag-over');
    });
    card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('drag-over');
      if (draggingIdx === -1 || draggingIdx === index) return;
      const reordered = [...currentQueue];
      const [moved] = reordered.splice(draggingIdx, 1);
      reordered.splice(index, 0, moved);
      saveQueue(reordered);
    });

    // Remove button
    card.querySelector('.queue-remove-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = parseInt(e.currentTarget.dataset.index, 10);
      saveQueue(currentQueue.filter((_, i) => i !== idx));
    });

    listEl.appendChild(card);
  });
}

function saveQueue(queue) {
  currentQueue = queue;
  // Write directly to storage for reliability, then notify background
  chrome.storage.local.set({ videoQueue: queue }, () => {
    renderQueue(queue);
    // Also notify background so it can broadcast QUEUE_CHANGED to content scripts
    chrome.runtime.sendMessage({ type: 'SET_QUEUE', queue }).catch(() => {});
  });
}

function loadQueue() {
  // Read directly from storage — no service-worker round-trip
  chrome.storage.local.get('videoQueue', (data) => {
    currentQueue = data.videoQueue || [];
    renderQueue(currentQueue);
  });
}

async function addVideoToQueue(url) {
  const videoId = extractVideoId(url);
  if (!videoId) { showToast('Invalid YouTube URL'); return; }
  if (currentQueue.some((item) => item.id === videoId)) {
    showToast('Video is already in queue');
    return;
  }

  const addBtn = document.getElementById('queue-add-btn');
  const input = document.getElementById('queue-url-input');
  addBtn.disabled = true;
  addBtn.textContent = '…';

  const { title, channel } = await fetchVideoMeta(videoId);
  const newItem = {
    id: videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    title,
    channel,
    thumbnail: `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`,
    watched: false,
    addedAt: Date.now(),
  };

  saveQueue([...currentQueue, newItem]);
  input.value = '';
  addBtn.disabled = false;
  addBtn.textContent = 'Add';
}

document.getElementById('queue-add-btn').addEventListener('click', () => {
  const url = document.getElementById('queue-url-input').value.trim();
  if (url) addVideoToQueue(url);
});

document.getElementById('queue-url-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const url = e.target.value.trim();
    if (url) addVideoToQueue(url);
  }
});
