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

    // Below-player recommendations
    'ytd-item-section-renderer',
    '#items ytd-compact-video-renderer',
    '#items > ytd-shelf-renderer',
    '#below #items ytd-reel-shelf-renderer',
    'ytd-watch-next-secondary-results-renderer[shelf-pages]',
    'ytd-shelf-renderer',
    'ytd-horizontal-card-list-renderer',
    'ytd-rich-section-renderer',
    '#contents.ytd-item-section-renderer',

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
    `;
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  function shouldBlock(el) {
    if (!(el instanceof Element)) return false;
    if (BLOCK_IDS.has(el.id)) return true;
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
    if (!autoplayInterval) autoplayInterval = setInterval(disableAutoplay, 2000);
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

  // ─── State ────────────────────────────────────────────────────────────────

  let currentMode = 'off';

  function applyState(mode) {
    const prev = currentMode;
    currentMode = mode;

    if (mode === 'off') {
      removeStyles();
      stopHeadGuard();
      stopDomGuard();
      stopAutoplayKiller();
      stopGodLock();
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
  }

  function loadAndApply() {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (response) => {
      if (chrome.runtime.lastError) return;
      const mode = response?.mode ?? 'off';
      applyState(mode);
      if (mode === 'god' && response?.godState) {
        tryResumeFromStorage(response.godState);
      }
    });
  }

  // ─── Message listener ─────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'STATE_CHANGED') applyState(message.mode);
  });

  // ─── Navigation events ────────────────────────────────────────────────────

  ['yt-navigate-finish', 'yt-page-data-updated', 'yt-player-updated'].forEach((evt) => {
    document.addEventListener(evt, () => {
      if (currentMode === 'off') return;
      injectStyles();
      scanAndHide(document.documentElement);
      disableAutoplay();
      if (currentMode === 'god') {
        // New video — re-arm the lock
        detachGodHandlers();
        godCompleted = false;
        startGodLock();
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
      restoreAllHidden();
    } catch (_) {}
  };

  // ─── Boot ─────────────────────────────────────────────────────────────────
  loadAndApply();
})();
