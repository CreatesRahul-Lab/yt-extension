// content.js — YouTube Focus Mode
// Modes: off | normal | advanced | god
// Shorts are hidden in every mode except 'off'.

(function () {
  'use strict';

  // If a previous instance of this script is still alive on the page (e.g.,
  // after the extension was reloaded and the background re-injected us),
  // tear it down first so its observers and listeners don't fight the new
  // instance.
  if (window.__ytFocusModeCleanup) {
    try { window.__ytFocusModeCleanup(); } catch (_) {}
  }

  const STYLE_ID = 'yt-focus-mode-styles';
  const BANNER_ID = 'yt-focus-god-banner';
  const BLOCKER_ID = 'yt-focus-god-blocker';
  const RESUME_FLAG = '__godResumed';

  // ─── Shorts selectors (hidden in every active mode) ───────────────────────

  const SHORTS_SELECTORS = [
    // Shorts shelf on home / watch / search
    'ytd-reel-shelf-renderer',
    'ytd-rich-shelf-renderer[is-shorts]',
    'ytd-reel-item-renderer',
    'ytd-shorts',
    // Sidebar / guide entries that link to /shorts
    'ytd-guide-entry-renderer:has(a[title="Shorts"])',
    'ytd-mini-guide-entry-renderer[aria-label="Shorts"]',
    // Any video card/tile that targets /shorts/*
    'ytd-rich-item-renderer:has(a[href^="/shorts/"])',
    'ytd-video-renderer:has(a[href^="/shorts/"])',
    'ytd-grid-video-renderer:has(a[href^="/shorts/"])',
    'ytd-compact-video-renderer:has(a[href^="/shorts/"])',
  ];

  // ─── Normal mode selectors (watch-page recommendations) ───────────────────

  const NORMAL_SELECTORS = [
    // Right-side panel
    '#secondary',
    '#related',
    'ytd-watch-next-secondary-results-renderer',
    '#secondary-inner',

    // Below-player recommendations (scoped to avoid hiding watch-page wrapper)
    '#secondary ytd-item-section-renderer',
    '#items ytd-compact-video-renderer',
    '#items > ytd-shelf-renderer',
    '#below #items ytd-reel-shelf-renderer',
    'ytd-watch-next-secondary-results-renderer[shelf-pages]',
    '#secondary ytd-shelf-renderer',
    '#secondary ytd-horizontal-card-list-renderer',
    'ytd-browse ytd-rich-section-renderer',
    '#secondary #contents.ytd-item-section-renderer',

    // End-screen overlays
    '.html5-endscreen',
    '.videowall-endscreen',
    '.ytp-endscreen-content',
    '.ytp-endscreen-element',
    '.ytp-endscreen-previous',
    '.ytp-endscreen-next',
    'ytd-endscreen-element-renderer',

    // Creator end-cards
    '.ytp-ce-element',
    '.ytp-ce-covering-overlay',
    '.ytp-ce-covering-image',
    '.ytp-ce-expanding-overlay',
    '.ytp-ce-element-shadow',

    // Info / cards strip
    '.ytp-cards-teaser',
    '.ytp-cards-button',

    // Autoplay / up-next
    'ytd-compact-autoplay-renderer',
    '.ytp-autonav-endscreen',
    '.ytp-autonav-endscreen-upnext-header',
    '.ytp-autonav-endscreen-link-container',
    '.ytp-upnext',
    '.ytp-upnext-autoplay',
    '.ytp-upnext-mini',
    '.ytp-suggestion-set',
  ];

  // ─── Advanced mode additions (home feed, comments, suggestions) ───────────

  const ADVANCED_SELECTORS = [
    // Home page feed
    'ytd-browse[page-subtype="home"] ytd-rich-grid-renderer',
    'ytd-browse[page-subtype="home"] #contents.ytd-rich-grid-renderer',
    // Trending / Explore browse surfaces
    'ytd-browse[page-subtype="trending"] ytd-section-list-renderer',
    'ytd-browse[page-subtype="explore"] ytd-section-list-renderer',
    // Comments under a video
    '#comments',
    'ytd-comments',
    'ytd-comments-header-renderer',
    // Search autocomplete dropdown
    '.sbsb_a',
    '.ytd-searchbox-spt',
    // Notification panel & badge
    'ytd-notification-topbar-button-renderer .yt-spec-icon-badge-shape__badge',
    // Mini-guide items aside from the ones we want (we keep Home, Subs)
    'ytd-mini-guide-entry-renderer[aria-label="Trending"]',
    'ytd-guide-entry-renderer:has(a[title="Trending"])',
    'ytd-guide-entry-renderer:has(a[title="Explore"])',
    // Merch / channel promos below video
    'ytd-merch-shelf-renderer',
    'ytd-clarification-renderer',
  ];

  // ─── Selectors for DOM-guard class-name match ─────────────────────────────

  const BLOCK_FRAGMENTS = [
    'endscreen',
    'videowall',
    'autonav-endscreen',
    'ytp-upnext',
    'ytp-ce-element',
    'compact-autoplay',
    'cards-teaser',
  ];

  const BLOCK_IDS = new Set(['secondary', 'related']);

  // ─── Mode → selectors ─────────────────────────────────────────────────────

  function selectorsForMode(mode) {
    if (mode === 'off') return [];
    if (mode === 'normal') return [...SHORTS_SELECTORS, ...NORMAL_SELECTORS];
    // advanced and god share the same hide set
    return [...SHORTS_SELECTORS, ...NORMAL_SELECTORS, ...ADVANCED_SELECTORS];
  }

  function buildCss(selectors) {
    if (!selectors.length) return '';
    return `
      ${selectors.join(',\n')} {
        display: none !important;
        visibility: hidden !important;
        pointer-events: none !important;
        opacity: 0 !important;
      }
      #primary { max-width: 100% !important; }
      #columns { flex-wrap: wrap !important; }
      html, body {
        overscroll-behavior-x: none !important;
        overscroll-behavior-y: none !important;
      }
      ytd-player, #movie_player, .html5-video-player,
      #primary-inner, video {
        visibility: visible !important;
        opacity: 1 !important;
      }
    `;
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  function shouldBlock(el) {
    if (!(el instanceof Element)) return false;
    if (BLOCK_IDS.has(el.id)) return true;
    // Never block the video player or any element inside it — player overlays
    // like ytp-upnext-autoplay share class fragments with our block list but
    // must never be hidden (audio plays but video becomes invisible otherwise).
    if (el.id === 'movie_player') return false;
    if (el.closest && el.closest('ytd-player, #movie_player')) return false;
    const cls = el.className;
    if (typeof cls !== 'string') return false;
    return BLOCK_FRAGMENTS.some((f) => cls.includes(f));
  }

  function forceHide(el) {
    el.style.setProperty('display', 'none', 'important');
    el.style.setProperty('visibility', 'hidden', 'important');
    el.style.setProperty('opacity', '0', 'important');
    el.style.setProperty('pointer-events', 'none', 'important');
  }

  function forceShow(el) {
    el.style.removeProperty('display');
    el.style.removeProperty('visibility');
    el.style.removeProperty('opacity');
    el.style.removeProperty('pointer-events');
  }

  // ─── Style injection ──────────────────────────────────────────────────────

  function injectStyles() {
    const css = buildCss(selectorsForMode(currentMode));
    let el = document.getElementById(STYLE_ID);
    if (!css) { if (el) el.remove(); return; }
    if (el) {
      if (el.textContent !== css) el.textContent = css;
      return;
    }
    el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = css;
    (document.head || document.documentElement).appendChild(el);
  }

  function removeStyles() {
    const el = document.getElementById(STYLE_ID);
    if (el) el.remove();
  }

  // ─── DOM guard ────────────────────────────────────────────────────────────

  let domObserver = null;

  function scanAndHide(root) {
    const selectors = selectorsForMode(currentMode);
    if (!selectors.length) return;
    if (shouldBlock(root)) { forceHide(root); return; }
    selectors.forEach((sel) => {
      try { root.querySelectorAll(sel).forEach(forceHide); } catch (_) {}
    });
  }

  function startDomGuard() {
    if (domObserver) return;
    domObserver = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType === 1) scanAndHide(node);
        }
      }
    });
    domObserver.observe(document.documentElement, { childList: true, subtree: true });
    scanAndHide(document.documentElement);
  }

  function restoreAllHidden() {
    // Undo any inline forceHide styles across the union of every mode's
    // selectors. Used on mode transitions so nothing stays hidden by accident.
    [...SHORTS_SELECTORS, ...NORMAL_SELECTORS, ...ADVANCED_SELECTORS].forEach((sel) => {
      try { document.querySelectorAll(sel).forEach(forceShow); } catch (_) {}
    });
  }

  function stopDomGuard() {
    if (domObserver) { domObserver.disconnect(); domObserver = null; }
    restoreAllHidden();
  }

  // ─── Head guard (re-injects <style> if YouTube strips it) ─────────────────

  let headObserver = null;

  function startHeadGuard() {
    if (headObserver) return;
    headObserver = new MutationObserver(() => {
      if (currentMode !== 'off' && !document.getElementById(STYLE_ID)) injectStyles();
    });
    headObserver.observe(document.head || document.documentElement, { childList: true });
  }

  function stopHeadGuard() {
    if (headObserver) { headObserver.disconnect(); headObserver = null; }
  }

  // ─── Autoplay killer (normal + advanced + god) ────────────────────────────

  let autoplayInterval = null;

  function disableAutoplay() {
    const toggleBtn = document.querySelector('.ytp-autonav-toggle-button');
    if (toggleBtn && toggleBtn.getAttribute('aria-checked') === 'true') {
      toggleBtn.click();
    }
    const video = document.querySelector('video');
    if (video && !video.__focusModeEndHandler) {
      video.__focusModeEndHandler = () => {
        setTimeout(() => {
          if (currentMode !== 'off') {
            const player = document.querySelector('#movie_player');
            if (player && typeof player.cancelPlayback === 'function') {
              player.cancelPlayback();
            }
          }
        }, 100);
      };
      video.addEventListener('ended', video.__focusModeEndHandler);
    }
  }

  function startAutoplayKiller() {
    disableAutoplay();
    attachQueueEndedListener();
    if (!autoplayInterval) autoplayInterval = setInterval(() => {
      disableAutoplay();
      attachQueueEndedListener();
    }, 2000);
  }

  function stopAutoplayKiller() {
    if (autoplayInterval) { clearInterval(autoplayInterval); autoplayInterval = null; }
    const video = document.querySelector('video');
    if (video && video.__focusModeEndHandler) {
      video.removeEventListener('ended', video.__focusModeEndHandler);
      delete video.__focusModeEndHandler;
    }
  }

  // ─── God mode: video lock ─────────────────────────────────────────────────
  // Once a video starts playing, the user must watch it to completion.
  //   • pause is auto-resumed
  //   • seeking ahead of the furthest watched point is reverted
  //   • fullscreen toggle button / keys are intercepted
  //   • tab-close prompts a confirmation
  // Locks release as soon as the video ends.

  let godCurrentVideo = null;
  let godMaxWatched = 0;
  let godCompleted = false;
  let godKeyListener = null;
  let godKeyUpListener = null;
  let godClickListener = null;
  let godBeforeUnload = null;
  let godFsListener = null;
  let godPopstateListener = null;
  let godSaveInterval = null;
  let godWaitingFullscreen = false;
  let godKeyboardLocked = false;

  // Keys always blocked — even in non-fullscreen state — because they can
  // break out of God mode (Escape/F11 leave fullscreen, F toggles it, etc.).
  const ALWAYS_BLOCKED_KEYS = new Set([
    'Escape', 'Esc',
    'F11',
    'f', 'F',
    ' ', 'Spacebar', 'k', 'K',
    'j', 'J', 'l', 'L',
    'ArrowLeft', 'ArrowRight',
    '0','1','2','3','4','5','6','7','8','9',
  ]);

  function tryLockKeyboard() {
    // Keyboard Lock API captures keys like Escape and F11 while fullscreen,
    // preventing the browser from leaving fullscreen on those keypresses.
    try {
      if (navigator.keyboard && navigator.keyboard.lock && !godKeyboardLocked) {
        navigator.keyboard.lock(['Escape', 'F11']).then(() => {
          godKeyboardLocked = true;
        }).catch(() => {});
      }
    } catch (_) {}
  }

  function tryUnlockKeyboard() {
    try {
      if (navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock();
    } catch (_) {}
    godKeyboardLocked = false;
  }

  function godBlockedSelectorHit(target) {
    // Only block things that would break God mode entirely. Play/pause,
    // progress bar, and skip-ad are left clickable so the user can still
    // pause the video with their mouse.
    return !!(target.closest && target.closest(
      '.ytp-fullscreen-button, .ytp-size-button, .ytp-prev-button, .ytp-next-button'
    ));
  }

  function attachGodHandlers(video) {
    if (!video || video.__godAttached) return;
    video.__godAttached = true;
    godCurrentVideo = video;
    godMaxWatched = video.currentTime || 0;
    godCompleted = false;

    video.__godOnTime = () => {
      if (video.currentTime > godMaxWatched) godMaxWatched = video.currentTime;
      if (video.duration && video.currentTime >= video.duration - 0.5) {
        godCompleted = true;
        releaseGodLock();
      }
    };
    video.__godOnPause = () => {
      // Pause is allowed in God mode now — the user can click pause and it
      // stays paused. Only the completion check runs here.
      if (video.ended) godCompleted = true;
    };
    video.__godOnSeeking = () => {
      if (godCompleted || currentMode !== 'god') return;
      if (video.currentTime > godMaxWatched + 0.75) {
        video.currentTime = godMaxWatched;
      }
    };
    video.__godOnEnded = () => {
      godCompleted = true;
      releaseGodLock();
    };

    video.addEventListener('timeupdate', video.__godOnTime);
    video.addEventListener('pause', video.__godOnPause);
    video.addEventListener('seeking', video.__godOnSeeking);
    video.addEventListener('ended', video.__godOnEnded);
  }

  function detachGodHandlers() {
    const video = godCurrentVideo;
    if (video && video.__godAttached) {
      video.removeEventListener('timeupdate', video.__godOnTime);
      video.removeEventListener('pause', video.__godOnPause);
      video.removeEventListener('seeking', video.__godOnSeeking);
      video.removeEventListener('ended', video.__godOnEnded);
      delete video.__godAttached;
      delete video.__godOnTime;
      delete video.__godOnPause;
      delete video.__godOnSeeking;
      delete video.__godOnEnded;
    }
    godCurrentVideo = null;
    godMaxWatched = 0;
  }

  function startGodLock() {
    const video = document.querySelector('video');
    if (video && !video.paused && video.currentTime > 0) {
      attachGodHandlers(video);
    } else if (video) {
      // Attach lazily on first play
      const onPlay = () => {
        attachGodHandlers(video);
        video.removeEventListener('play', onPlay);
      };
      video.addEventListener('play', onPlay);
      video.__godPlayListener = onPlay;
    }

    if (!godKeyListener) {
      godKeyListener = (e) => {
        if (currentMode !== 'god' || godCompleted) return;
        // Allow typing in inputs / contenteditable (search box, comment drafts).
        const t = e.target;
        const inTextField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
        // Keys that can break God mode are blocked even inside inputs.
        const isBreakoutKey = e.key === 'Escape' || e.key === 'Esc' || e.key === 'F11';
        if (inTextField && !isBreakoutKey) return;
        // In God mode we disable the keyboard entirely for the page — only
        // plain typing inside text fields survives. Everything else is killed
        // so the user cannot leave fullscreen or otherwise break the lock.
        e.stopPropagation();
        e.stopImmediatePropagation();
        e.preventDefault();
      };
      document.addEventListener('keydown', godKeyListener, true);
    }
    if (!godKeyUpListener) {
      godKeyUpListener = (e) => {
        if (currentMode !== 'god' || godCompleted) return;
        const t = e.target;
        const inTextField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
        const isBreakoutKey = e.key === 'Escape' || e.key === 'Esc' || e.key === 'F11';
        if (inTextField && !isBreakoutKey) return;
        e.stopPropagation();
        e.stopImmediatePropagation();
        e.preventDefault();
      };
      document.addEventListener('keyup', godKeyUpListener, true);
      document.addEventListener('keypress', godKeyUpListener, true);
    }

    // Trap browser back/forward navigation and Chrome's edge-swipe gesture.
    // We push a fat buffer of sentinel history entries so a fast swipe can't
    // race past our popstate handler, and re-push on every popstate event.
    if (!godPopstateListener) {
      try {
        for (let i = 0; i < 25; i++) {
          history.pushState({ godLock: true, i }, '', location.href);
        }
      } catch (_) {}
      godPopstateListener = () => {
        if (currentMode !== 'god' || godCompleted) return;
        try {
          for (let i = 0; i < 5; i++) {
            history.pushState({ godLock: true, i }, '', location.href);
          }
        } catch (_) {}
      };
      window.addEventListener('popstate', godPopstateListener);
    }

    // Use the Keyboard Lock API so Escape/F11 cannot leave fullscreen.
    // Only works while the document is actually in fullscreen; we re-lock on
    // every fullscreenchange that enters fullscreen.
    tryLockKeyboard();

    if (!godClickListener) {
      godClickListener = (e) => {
        if (currentMode !== 'god' || godCompleted) return;
        if (godBlockedSelectorHit(e.target)) {
          e.stopPropagation();
          e.stopImmediatePropagation();
          e.preventDefault();
        }
      };
      document.addEventListener('click', godClickListener, true);
      document.addEventListener('dblclick', godClickListener, true);
    }

    if (!godBeforeUnload) {
      godBeforeUnload = (e) => {
        if (currentMode !== 'god' || godCompleted) return;
        const v = document.querySelector('video');
        if (v && v.currentTime > 0 && !v.ended) {
          e.preventDefault();
          e.returnValue = 'God Mode: the video is not finished yet.';
          return e.returnValue;
        }
      };
      window.addEventListener('beforeunload', godBeforeUnload);
    }

    if (!godFsListener) {
      godFsListener = () => {
        if (currentMode !== 'god' || godCompleted) return;
        if (!location.href.includes('youtube.com/watch')) return;
        if (document.fullscreenElement) {
          godWaitingFullscreen = false;
          hideGodBlocker();
          // Keyboard lock only applies while in fullscreen — re-arm it here.
          tryLockKeyboard();
          const v = document.querySelector('video');
          if (v && v.paused && !v.ended) v.play().catch(() => {});
        } else {
          godWaitingFullscreen = true;
          godKeyboardLocked = false;
          const v = document.querySelector('video');
          if (v && !v.ended) v.pause();
          showGodBlocker();
        }
      };
      document.addEventListener('fullscreenchange', godFsListener);
    }

    // Persistence — tell background, then save progress every few seconds.
    const v0 = document.querySelector('video');
    chrome.runtime.sendMessage({
      type: 'GOD_LOCK',
      state: {
        url: location.href,
        currentTime: v0?.currentTime ?? 0,
        duration: v0?.duration ?? 0,
        startedAt: Date.now(),
      },
    }).catch(() => {});
    startGodSave();

    showGodBanner();
  }

  function startGodSave() {
    if (godSaveInterval) return;
    godSaveInterval = setInterval(() => {
      if (currentMode !== 'god' || godCompleted) return;
      const v = document.querySelector('video');
      if (!v) return;
      chrome.runtime.sendMessage({
        type: 'GOD_PROGRESS',
        state: {
          url: location.href,
          currentTime: v.currentTime,
          duration: v.duration,
        },
      }).catch(() => {});
    }, 3000);
  }

  function stopGodSave() {
    if (godSaveInterval) { clearInterval(godSaveInterval); godSaveInterval = null; }
  }

  function releaseGodLock() {
    // Called when a single video completes. Keeps the global listeners so the
    // next video in the same session also locks, but drops per-video handlers.
    hideGodBanner();
    hideGodBlocker();
    detachGodHandlers();
    stopGodSave();
    tryUnlockKeyboard();
    chrome.runtime.sendMessage({ type: 'GOD_RELEASE' }).catch(() => {});
    // Exit fullscreen now that the video is done — this is allowed freely.
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    // Queue: mark video watched and advance to next (or show all-done screen).
    const _qVid = getCurrentVideoId();
    if (_qVid) onQueueVideoWatched(_qVid);
  }

  function stopGodLock() {
    detachGodHandlers();
    stopGodSave();
    if (godKeyListener) {
      document.removeEventListener('keydown', godKeyListener, true);
      godKeyListener = null;
    }
    if (godKeyUpListener) {
      document.removeEventListener('keyup', godKeyUpListener, true);
      document.removeEventListener('keypress', godKeyUpListener, true);
      godKeyUpListener = null;
    }
    if (godClickListener) {
      document.removeEventListener('click', godClickListener, true);
      document.removeEventListener('dblclick', godClickListener, true);
      godClickListener = null;
    }
    if (godBeforeUnload) {
      window.removeEventListener('beforeunload', godBeforeUnload);
      godBeforeUnload = null;
    }
    if (godFsListener) {
      document.removeEventListener('fullscreenchange', godFsListener);
      godFsListener = null;
    }
    if (godPopstateListener) {
      window.removeEventListener('popstate', godPopstateListener);
      godPopstateListener = null;
    }
    tryUnlockKeyboard();
    godCompleted = false;
    godWaitingFullscreen = false;
    hideGodBanner();
    hideGodBlocker();
    chrome.runtime.sendMessage({ type: 'GOD_RELEASE' }).catch(() => {});
  }

  function showGodBanner() {
    if (document.getElementById(BANNER_ID)) return;
    if (!location.href.includes('youtube.com/watch')) return;
    const b = document.createElement('div');
    b.id = BANNER_ID;
    b.textContent = 'GOD MODE — finish the video. Keyboard disabled. No skipping ahead. Stay fullscreen.';
    b.style.cssText = [
      'position:fixed','top:0','left:0','right:0',
      'background:linear-gradient(90deg,#b00020,#ff1744)',
      'color:#fff','padding:6px 12px','text-align:center',
      'font:600 12px -apple-system,Segoe UI,Roboto,sans-serif',
      'letter-spacing:0.4px','z-index:2147483647',
      'box-shadow:0 2px 10px rgba(0,0,0,0.4)',
    ].join(';');
    document.body.appendChild(b);
  }

  function hideGodBanner() {
    const b = document.getElementById(BANNER_ID);
    if (b) b.remove();
  }

  function showGodBlocker() {
    if (document.getElementById(BLOCKER_ID)) return;
    const o = document.createElement('div');
    o.id = BLOCKER_ID;
    o.style.cssText = [
      'position:fixed','inset:0',
      'background:rgba(0,0,0,0.96)',
      'z-index:2147483646',
      'display:flex','align-items:center','justify-content:center',
      'font-family:-apple-system,Segoe UI,Roboto,sans-serif',
    ].join(';');
    const box = document.createElement('div');
    box.style.cssText = 'text-align:center;color:#fff;max-width:480px;padding:0 24px;';
    const title = document.createElement('div');
    title.textContent = 'GOD MODE';
    title.style.cssText = 'font-size:34px;font-weight:800;letter-spacing:2px;margin-bottom:14px;color:#ff5b7a;';
    const msg = document.createElement('div');
    msg.textContent = 'You left fullscreen. Return to fullscreen to keep watching — the video will only unlock once it finishes.';
    msg.style.cssText = 'font-size:15px;color:#ccc;line-height:1.55;margin-bottom:26px;';
    const btn = document.createElement('button');
    btn.textContent = 'Re-enter Fullscreen';
    btn.style.cssText = 'background:#b00020;color:#fff;border:none;padding:12px 32px;font-size:15px;font-weight:600;border-radius:8px;cursor:pointer;font-family:inherit;';
    btn.addEventListener('click', () => {
      const player = document.querySelector('.html5-video-player')
                  || document.querySelector('#movie_player')
                  || document.documentElement;
      if (player && player.requestFullscreen) {
        player.requestFullscreen().catch(() => {});
      }
    });
    box.appendChild(title);
    box.appendChild(msg);
    box.appendChild(btn);
    o.appendChild(box);
    document.body.appendChild(o);
  }

  function hideGodBlocker() {
    const b = document.getElementById(BLOCKER_ID);
    if (b) b.remove();
  }

  // ─── God resume-on-load ───────────────────────────────────────────────────
  // If the user's machine went down mid-video, background.js will reopen the
  // tab. When that reopen lands here, we seek to the saved time and re-lock.

  function tryResumeFromStorage(godState) {
    if (!godState || !godState.url || godState.completed) return;
    if (!location.href.includes('youtube.com/watch')) return;
    if (window[RESUME_FLAG]) return;
    window[RESUME_FLAG] = true;

    const targetTime = typeof godState.currentTime === 'number' ? godState.currentTime : 0;
    let attempts = 0;
    const seek = () => {
      const v = document.querySelector('video');
      if (v && v.duration && !isNaN(v.duration)) {
        if (targetTime > 1 && targetTime < v.duration - 2) {
          try { v.currentTime = targetTime; } catch (_) {}
        }
        v.play().catch(() => {});
        return;
      }
      if (++attempts < 40) setTimeout(seek, 500);
    };
    seek();
  }

  // ─── Watch-time tracking & session timer ─────────────────────────────────

  const LIMIT_BLOCKER_ID = 'yt-focus-limit-blocker';
  let sessionWatchedSeconds = 0;
  let sessionAlertMins = 0;
  let dailyLimitMins = 0;
  let sessionAlerted = false;
  let watchTickAccum = 0;
  let watchTrackInterval = null;

  function startWatchTracking() {
    if (watchTrackInterval) return;
    watchTrackInterval = setInterval(() => {
      const video = document.querySelector('video');
      if (!video || video.paused || video.ended) return;
      sessionWatchedSeconds += 1;
      watchTickAccum += 1;
      // Session alert
      if (!sessionAlerted && sessionAlertMins > 0 &&
          sessionWatchedSeconds >= sessionAlertMins * 60) {
        sessionAlerted = true;
        showSessionAlert(sessionAlertMins);
      }
      // Flush to background every 10 s
      if (watchTickAccum >= 10) {
        const secs = watchTickAccum;
        watchTickAccum = 0;
        chrome.runtime.sendMessage({ type: 'WATCH_TICK', seconds: secs }).catch(() => {});
      }
    }, 1000);
  }

  function flushWatchTick() {
    if (watchTickAccum > 0) {
      const secs = watchTickAccum;
      watchTickAccum = 0;
      chrome.runtime.sendMessage({ type: 'WATCH_TICK', seconds: secs }).catch(() => {});
    }
  }

  function stopWatchTracking() {
    if (watchTrackInterval) { clearInterval(watchTrackInterval); watchTrackInterval = null; }
    flushWatchTick();
  }

  function showSessionAlert(mins) {
    const id = 'yt-focus-session-alert';
    if (document.getElementById(id)) return;
    const el = document.createElement('div');
    el.id = id;
    el.style.cssText = [
      'position:fixed', 'top:0', 'left:0', 'right:0',
      'background:linear-gradient(90deg,#e65100,#ff9800)',
      'color:#fff', 'padding:8px 16px', 'text-align:center',
      'font:600 13px -apple-system,Segoe UI,Roboto,sans-serif',
      'letter-spacing:0.2px', 'z-index:2147483643',
      'display:flex', 'align-items:center', 'justify-content:center', 'gap:12px',
    ].join(';');
    const text = document.createElement('span');
    text.textContent = `You've been watching for ${mins} minute${mins !== 1 ? 's' : ''}. Time to take a break?`;
    const dismiss = document.createElement('button');
    dismiss.textContent = 'Dismiss';
    dismiss.style.cssText = [
      'background:none', 'border:1px solid rgba(255,255,255,0.6)',
      'color:#fff', 'padding:3px 10px', 'border-radius:4px',
      'cursor:pointer', 'font-family:inherit', 'font-size:12px', 'font-weight:600',
    ].join(';');
    dismiss.addEventListener('click', () => el.remove());
    el.appendChild(text);
    el.appendChild(dismiss);
    (document.body || document.documentElement).appendChild(el);
  }

  function showLimitBlocker() {
    if (document.getElementById(LIMIT_BLOCKER_ID)) return;
    if (currentMode === 'god') return; // God mode takes precedence
    const overlay = document.createElement('div');
    overlay.id = LIMIT_BLOCKER_ID;
    overlay.style.cssText = [
      'position:fixed', 'inset:0',
      'background:rgba(0,0,0,0.97)',
      'z-index:2147483645',
      'display:flex', 'align-items:center', 'justify-content:center',
      'font-family:-apple-system,Segoe UI,Roboto,sans-serif',
    ].join(';');
    const box = document.createElement('div');
    box.style.cssText = 'text-align:center;color:#fff;max-width:480px;padding:0 24px;';
    const icon = document.createElement('div');
    icon.textContent = '⏰';
    icon.style.cssText = 'font-size:48px;margin-bottom:16px;';
    const title = document.createElement('div');
    title.textContent = 'Daily limit reached';
    title.style.cssText = 'font-size:28px;font-weight:800;margin-bottom:12px;color:#ff9800;';
    const msg = document.createElement('div');
    msg.textContent = `You've hit your ${dailyLimitMins}-minute daily watch limit. Come back tomorrow!`;
    msg.style.cssText = 'font-size:15px;color:#aaa;line-height:1.55;';
    box.appendChild(icon);
    box.appendChild(title);
    box.appendChild(msg);
    overlay.appendChild(box);
    (document.body || document.documentElement).appendChild(overlay);
    const v = document.querySelector('video');
    if (v && !v.paused) v.pause();
  }

  function hideLimitBlocker() {
    const el = document.getElementById(LIMIT_BLOCKER_ID);
    if (el) el.remove();
  }

  // ─── State ────────────────────────────────────────────────────────────────

  let currentMode = 'off';
  let currentQueue = [];

  // ─── Queue helpers ────────────────────────────────────────────────────────

  function isVideoInQueue(videoId) {
    return currentQueue.some((item) => item.id === videoId);
  }

  function hasActiveQueue() {
    return currentQueue.length > 0;
  }

  function isHomepage() {
    const p = location.pathname;
    return p === '/' || p === '/feed/trending' || p === '/feed/subscriptions' ||
           p === '/feed/explore' || p.startsWith('/feed/');
  }

  function getCurrentVideoId() {
    return new URLSearchParams(location.search).get('v') || null;
  }

  function loadQueue() {
    chrome.runtime.sendMessage({ type: 'GET_QUEUE' }, (resp) => {
      if (chrome.runtime.lastError) return;
      currentQueue = resp?.queue || [];
      checkQueueHomepage();
      checkVideoRestriction();
      applyQueueSearchFilter();
    });
  }

  // ─── Queue homepage overlay ───────────────────────────────────────────────

  const QUEUE_HOME_ID = 'yt-queue-homepage';

  function showQueueHomepage() {
    let el = document.getElementById(QUEUE_HOME_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = QUEUE_HOME_ID;
      el.style.cssText = [
        'position:fixed', 'inset:0', 'background:#0f0f0f',
        'z-index:10000', 'overflow-y:auto',
        'font-family:-apple-system,Segoe UI,Roboto,sans-serif',
        'padding:24px',
      ].join(';');
      (document.body || document.documentElement).appendChild(el);
    }

    el.innerHTML = '';

    const header = document.createElement('div');
    header.style.cssText = 'max-width:920px;margin:0 auto 24px;display:flex;align-items:center;justify-content:space-between;';
    const modeBadgeColor = currentMode === 'god' ? '#ff5b7a' : '#f5b454';
    header.innerHTML =
      `<div style="display:flex;align-items:center;gap:10px;">` +
        `<svg width="22" height="22" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#FF0000"/><polygon points="9.5,7.5 9.5,16.5 17,12" fill="white"/></svg>` +
        `<span style="font-size:20px;font-weight:700;color:#f1f1f1;">My Queue</span>` +
      `</div>` +
      `<span style="font-size:11px;font-weight:700;color:${modeBadgeColor};letter-spacing:1px;text-transform:uppercase;">${currentMode === 'god' ? 'God Mode' : 'Advanced Mode'}</span>`;
    el.appendChild(header);

    if (!currentQueue.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'max-width:920px;margin:80px auto;text-align:center;color:#717171;';
      empty.innerHTML =
        `<div style="font-size:48px;margin-bottom:16px;">📋</div>` +
        `<div style="font-size:18px;font-weight:600;margin-bottom:8px;color:#aaa;">Queue is empty</div>` +
        `<div style="font-size:14px;">Add videos from the extension popup</div>`;
      el.appendChild(empty);
      return;
    }

    const grid = document.createElement('div');
    grid.style.cssText = 'max-width:920px;margin:0 auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:16px;';

    currentQueue.forEach((item) => {
      const card = document.createElement('div');
      card.style.cssText = [
        'background:#1a1a1a', 'border-radius:12px', 'overflow:hidden',
        'border:1px solid #272727', 'transition:transform 0.15s,box-shadow 0.15s',
        item.watched ? 'opacity:0.5' : 'cursor:pointer',
      ].join(';');

      const thumbWrap = document.createElement('div');
      thumbWrap.style.cssText = 'position:relative;';
      thumbWrap.innerHTML =
        `<img src="${item.thumbnail}" alt="" style="width:100%;aspect-ratio:16/9;object-fit:cover;display:block;" />` +
        (item.watched
          ? `<div style="position:absolute;inset:0;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;"><span style="font-size:36px;color:#4caf50;">✓</span></div>`
          : '');

      const info = document.createElement('div');
      info.style.cssText = 'padding:12px;';
      info.innerHTML =
        `<div style="font-size:14px;font-weight:600;color:#f1f1f1;line-height:1.4;margin-bottom:4px;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;">${item.title.replace(/</g, '&lt;')}</div>` +
        `<div style="font-size:12px;color:#aaa;">${item.channel.replace(/</g, '&lt;')}</div>`;

      card.appendChild(thumbWrap);
      card.appendChild(info);

      if (!item.watched) {
        card.addEventListener('mouseenter', () => {
          card.style.transform = 'scale(1.02)';
          card.style.boxShadow = '0 8px 24px rgba(0,0,0,0.5)';
        });
        card.addEventListener('mouseleave', () => {
          card.style.transform = '';
          card.style.boxShadow = '';
        });
        card.addEventListener('click', () => {
          hideQueueHomepage(); // remove overlay before YouTube mounts the player
          location.href = item.url;
        });
      }

      grid.appendChild(card);
    });

    el.appendChild(grid);
  }

  function hideQueueHomepage() {
    const el = document.getElementById(QUEUE_HOME_ID);
    if (el) el.remove();
  }

  function checkQueueHomepage() {
    if (currentMode !== 'advanced' && currentMode !== 'god') {
      hideQueueHomepage();
      return;
    }
    if (!isHomepage() || !hasActiveQueue()) {
      hideQueueHomepage();
      return;
    }
    showQueueHomepage();
  }

  // ─── Video restriction overlay ────────────────────────────────────────────

  const NOT_IN_QUEUE_ID = 'yt-not-in-queue-overlay';

  function showNotInQueueOverlay() {
    if (document.getElementById(NOT_IN_QUEUE_ID)) return;
    const el = document.createElement('div');
    el.id = NOT_IN_QUEUE_ID;
    el.style.cssText = [
      'position:fixed', 'inset:0', 'background:rgba(0,0,0,0.97)',
      'z-index:2147483640',
      'display:flex', 'align-items:center', 'justify-content:center',
      'font-family:-apple-system,Segoe UI,Roboto,sans-serif',
    ].join(';');
    const modeLabel = currentMode === 'god' ? 'God' : 'Advanced';
    el.innerHTML =
      `<div style="text-align:center;color:#fff;max-width:480px;padding:24px;">` +
        `<div style="font-size:48px;margin-bottom:16px;">🚫</div>` +
        `<div style="font-size:22px;font-weight:800;margin-bottom:12px;color:#ff5b7a;">Yeh video tumhari list mein nahi hai</div>` +
        `<div style="font-size:14px;color:#aaa;line-height:1.55;margin-bottom:24px;">${modeLabel} mode mein sirf queue mein add ki hui videos dekh sakte ho.</div>` +
        `<button id="yt-back-to-queue-btn" style="background:#1f1f1f;color:#f1f1f1;border:1px solid #444;padding:10px 28px;font-size:14px;font-weight:600;border-radius:8px;cursor:pointer;font-family:inherit;">Queue pe wapas jao</button>` +
      `</div>`;
    (document.body || document.documentElement).appendChild(el);
    el.querySelector('#yt-back-to-queue-btn').addEventListener('click', () => {
      location.href = 'https://www.youtube.com/';
    });
    const v = document.querySelector('video');
    if (v && !v.paused) v.pause();
  }

  function hideNotInQueueOverlay() {
    const el = document.getElementById(NOT_IN_QUEUE_ID);
    if (el) el.remove();
  }

  function checkVideoRestriction() {
    if (currentMode !== 'advanced' && currentMode !== 'god') return;
    if (!location.pathname.startsWith('/watch')) return;
    if (!hasActiveQueue()) return;
    const videoId = getCurrentVideoId();
    if (!videoId) return;
    if (isVideoInQueue(videoId)) {
      hideNotInQueueOverlay();
    } else {
      showNotInQueueOverlay();
    }
  }

  // ─── Search result filter ─────────────────────────────────────────────────

  function applyQueueSearchFilter() {
    if (currentMode !== 'advanced' && currentMode !== 'god') return;
    if (!location.href.includes('/results')) return;
    if (!hasActiveQueue()) return;
    setTimeout(() => {
      document.querySelectorAll('ytd-video-renderer').forEach((renderer) => {
        const link = renderer.querySelector('a#video-title');
        if (!link) return;
        const m = (link.href || '').match(/[?&]v=([^&]+)/);
        const videoId = m?.[1];
        if (!videoId) return;
        if (isVideoInQueue(videoId)) {
          renderer.style.removeProperty('display');
          renderer.style.outline = '2px solid #4caf50';
          renderer.style.borderRadius = '8px';
        } else {
          renderer.style.display = 'none';
        }
      });
    }, 800);
  }

  // ─── Auto-fullscreen for God mode queue ───────────────────────────────────

  function autoEnterFullscreen() {
    if (!location.pathname.startsWith('/watch')) return;
    if (document.fullscreenElement) return;
    let attempts = 0;
    const tryFs = () => {
      if (document.fullscreenElement) return;
      const player = document.querySelector('.html5-video-player')
                  || document.querySelector('#movie_player');
      if (player && player.requestFullscreen) {
        player.requestFullscreen().catch(() => {
          const btn = document.querySelector('.ytp-fullscreen-button');
          if (btn) btn.click();
        });
        return;
      }
      const btn = document.querySelector('.ytp-fullscreen-button');
      if (btn) { btn.click(); return; }
      if (++attempts < 20) setTimeout(tryFs, 500);
    };
    setTimeout(tryFs, 1200);
  }

  // ─── Queue watch completion ───────────────────────────────────────────────

  function onQueueVideoWatched(videoId) {
    if (!videoId) return;
    // Optimistically mark local copy to prevent double-calling
    const item = currentQueue.find((i) => i.id === videoId);
    if (!item || item.watched) return;
    item.watched = true;

    chrome.runtime.sendMessage({ type: 'MARK_WATCHED', videoId }, (resp) => {
      if (chrome.runtime.lastError) return;
      currentQueue = resp?.queue || currentQueue;
      if (resp?.allDone) {
        showAllDoneScreen();
        return;
      }
      const next = currentQueue.find((i) => !i.watched);
      if (next) {
        setTimeout(() => { location.href = next.url; }, 1500);
      } else {
        showAllDoneScreen();
      }
    });
  }

  function attachQueueEndedListener() {
    if (!location.pathname.startsWith('/watch')) return;
    const video = document.querySelector('video');
    if (!video || video.__queueEndListener) return;
    video.__queueEndListener = () => {
      if (currentMode === 'god') return; // God mode is handled via releaseGodLock
      const videoId = getCurrentVideoId();
      if (videoId) onQueueVideoWatched(videoId);
    };
    video.addEventListener('ended', video.__queueEndListener);
  }

  // ─── All-done screen ──────────────────────────────────────────────────────

  const ALL_DONE_ID = 'yt-queue-all-done';

  function showAllDoneScreen() {
    if (document.getElementById(ALL_DONE_ID)) return;
    const el = document.createElement('div');
    el.id = ALL_DONE_ID;
    el.style.cssText = [
      'position:fixed', 'inset:0', 'background:#0f0f0f',
      'z-index:2147483647',
      'display:flex', 'align-items:center', 'justify-content:center',
      'font-family:-apple-system,Segoe UI,Roboto,sans-serif',
    ].join(';');
    const isGod = currentMode === 'god';
    el.innerHTML =
      `<div style="text-align:center;color:#fff;max-width:480px;padding:24px;">` +
        `<div style="font-size:72px;margin-bottom:20px;">🎉</div>` +
        `<div style="font-size:28px;font-weight:800;margin-bottom:12px;color:#4caf50;">Sab dekh liya!</div>` +
        `<div style="font-size:16px;color:#aaa;line-height:1.55;margin-bottom:${isGod ? '0' : '24px'};">` +
          (isGod
            ? 'Queue khatam! Tab 3 seconds mein band ho jaayega.'
            : 'Queue mein sab videos dekh li gayi.') +
        `</div>` +
        (!isGod
          ? `<button id="yt-queue-done-btn" style="background:#1f1f1f;color:#f1f1f1;border:1px solid #444;padding:10px 28px;font-size:14px;font-weight:600;border-radius:8px;cursor:pointer;font-family:inherit;margin-top:24px;">YouTube band karo</button>`
          : '') +
      `</div>`;
    (document.body || document.documentElement).appendChild(el);

    if (isGod) {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
      setTimeout(() => window.close(), 3000);
    } else {
      el.querySelector('#yt-queue-done-btn')?.addEventListener('click', () => window.close());
    }
  }

  function applyState(mode) {
    const prev = currentMode;
    currentMode = mode;

    if (mode === 'off') {
      removeStyles();
      stopHeadGuard();
      stopDomGuard();
      stopAutoplayKiller();
      stopGodLock();
      hideQueueHomepage();
      hideNotInQueueOverlay();
      return;
    }

    // When transitioning between active modes the previous mode may have
    // inlined forceHide onto elements that the new mode doesn't hide
    // (e.g., advanced → normal must re-show #comments). Restore first, then
    // let injectStyles + the DOM guard reapply the right set.
    if (prev !== mode && prev !== 'off') {
      restoreAllHidden();
    }

    injectStyles();
    startHeadGuard();
    startDomGuard();
    startAutoplayKiller();
    scanAndHide(document.documentElement);

    if (mode === 'god') {
      startGodLock();
    } else if (prev === 'god') {
      stopGodLock();
    }

    checkQueueHomepage();
    checkVideoRestriction();
    applyQueueSearchFilter();
    attachQueueEndedListener();
  }

  function loadAndApply() {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (response) => {
      if (chrome.runtime.lastError) return;
      const mode = response?.mode ?? 'off';
      applyState(mode);
      if (mode === 'god' && response?.godState) {
        tryResumeFromStorage(response.godState);
      } else if (mode === 'god' && location.pathname.startsWith('/watch') && !response?.godState) {
        // Fresh God mode session navigated here by popup — auto-enter fullscreen.
        autoEnterFullscreen();
      }
      if (response?.prefs) {
        sessionAlertMins = response.prefs.sessionAlertMins ?? 0;
        dailyLimitMins = response.prefs.dailyLimitMins ?? 0;
      }
      startWatchTracking();
      if (response?.limitReachedToday) showLimitBlocker();
      else hideLimitBlocker();
      loadQueue();
    });
  }

  // ─── Message listener ─────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'STATE_CHANGED') {
      applyState(message.mode);
      startWatchTracking(); // ensure tracking runs after mode change or re-injection
    }
    if (message.type === 'LIMIT_REACHED') showLimitBlocker();
    if (message.type === 'QUEUE_CHANGED') {
      currentQueue = message.queue || [];
      checkQueueHomepage();
      checkVideoRestriction();
      applyQueueSearchFilter();
    }
    if (message.type === 'QUEUE_ALL_DONE') {
      currentQueue = message.queue || [];
      showAllDoneScreen();
    }
    // PING is sent by background after SET_PREFS to verify this script is alive.
    // Responding here prevents a catch() → reinjectContentScript on a healthy tab.
  });

  // Sync prefs live when changed from the popup
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.sessionAlertMins) {
      sessionAlertMins = changes.sessionAlertMins.newValue ?? 30;
      sessionAlerted = false;
    }
    if (changes.dailyLimitMins) {
      dailyLimitMins = changes.dailyLimitMins.newValue ?? 0;
      if (dailyLimitMins === 0) hideLimitBlocker();
    }
  });

  // ─── Navigation events ────────────────────────────────────────────────────

  ['yt-navigate-finish', 'yt-page-data-updated', 'yt-player-updated'].forEach((evt) => {
    document.addEventListener(evt, () => {
      startWatchTracking(); // always track regardless of focus mode
      if (currentMode === 'off') return;
      injectStyles();
      scanAndHide(document.documentElement);
      disableAutoplay();
      checkQueueHomepage();
      checkVideoRestriction();
      applyQueueSearchFilter();
      attachQueueEndedListener();
      if (currentMode === 'god') {
        // New video — re-arm the lock
        detachGodHandlers();
        godCompleted = false;
        startGodLock();
        autoEnterFullscreen();
      }
    });
  });

  // URL-change fallback
  let lastUrl = location.href;
  const titleEl = document.querySelector('title');
  if (titleEl) {
    new MutationObserver(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        loadAndApply();
      }
    }).observe(titleEl, { childList: true, characterData: true });
  }

  // ─── Cleanup hook for re-injection ────────────────────────────────────────

  window.__ytFocusModeCleanup = function cleanup() {
    try {
      currentMode = 'off';
      removeStyles();
      stopHeadGuard();
      stopDomGuard();
      stopAutoplayKiller();
      stopGodLock();
      flushWatchTick();
      stopWatchTracking();
      restoreAllHidden();
      hideQueueHomepage();
      hideNotInQueueOverlay();
    } catch (_) {}
  };

  window.addEventListener('beforeunload', flushWatchTick);

  // ─── Boot ─────────────────────────────────────────────────────────────────
  loadAndApply();
})();
