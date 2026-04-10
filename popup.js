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
    desc: 'A much stricter cut: only the video you came for, nothing else.',
    allows: [
      'Playing the video you opened',
      'Full player controls (pause, seek, fullscreen)',
    ],
    blocks: [
      'Everything hidden in Normal Mode',
      'The home feed (Trending, Explore)',
      'Comments section under videos',
      'Search autocomplete suggestions',
      'Merch shelves & channel promos',
    ],
  },
  god: {
    title: 'God Mode',
    desc: 'Pick a video first (start Normal mode for a clean watch page). Activate God mode and the video goes fullscreen and locks until it ends — even across shutdowns.',
    allows: [
      'Watching the video through to completion',
      'Volume control',
    ],
    blocks: [
      'Everything hidden in Advanced Mode',
      'Pausing the video (auto-resumes)',
      'Seeking past the furthest watched point',
      'Leaving fullscreen until the video finishes',
      'Closing the tab (reopens automatically)',
      'Losing progress after a shutdown (resumes on next launch)',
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

// Load current state
chrome.runtime.sendMessage({ type: 'GET_STATE' }, (response) => {
  if (chrome.runtime.lastError) return;
  updateUI(response?.mode ?? 'off');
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
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    const url = tab?.url ?? '';
    if (!url.includes('youtube.com/watch')) {
      showToast('Open a video, start Normal mode, then activate God mode.');
      updateUI(prevMode);
      return;
    }
    chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: enterFullscreenInTab,
    }).then(() => {
      updateUI('god');
      chrome.runtime.sendMessage({ type: 'SET_STATE', mode: 'god' }, () => {
        if (chrome.runtime.lastError) {
          updateUI(prevMode);
          return;
        }
        // Close the popup so the fullscreen video takes over.
        setTimeout(() => window.close(), 250);
      });
    }).catch((err) => {
      showToast('Could not start God mode: ' + (err?.message || 'unknown error'));
      updateUI(prevMode);
    });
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
    chrome.runtime.sendMessage({ type: 'SET_STATE', mode }, () => {
      if (chrome.runtime.lastError) updateUI(prevMode);
    });
  });
});
