(() => {
  if (window.__GASR_INITIALIZED__) return;
  window.__GASR_INITIALIZED__ = true;

  const DEFAULTS_VERSION = 3;
  const DEFAULT_SETTINGS = {
    defaultsVersion: DEFAULTS_VERSION,
    navMode: 'older',
    dailyLimit: 100,
    imageTimeoutSec: 4,
    minDelaySec: 1,
    maxDelaySec: 2,
    scrollSpeed: 'fast',
    clickDisplayImages: true,
    skipReadWhenStarting: false,
    onlyToday: true,
    stopOnRead: false,
  };

  const EXTENSION_VERSION = '1.3.0';
  const STORAGE_SETTINGS_KEY = 'gasr_settings';
  const STORAGE_PROGRESS_KEY = 'gasr_progress';

  let settings = { ...DEFAULT_SETTINGS };
  let isRunning = false;
  let isPaused = false;
  let runToken = 0;
  let status = 'idle'; // 'idle' | 'running' | 'paused' | 'done' | 'error'
  let statusMessage = 'Ready.';
  let todayCount = 0;
  let hudDismissed = false;
  let lastOpenedRowKey = null;
  let lastOpenedThreadId = null;
  let lastOpenedSubject = '';
  const processedRowKeys = new Set();

  // ---- HUD ----
  let hud = null;
  function ensureHud() {
    if (hud && document.body.contains(hud)) return hud;
    hud = document.createElement('div');
    hud.className = 'gasr-hud gasr-hidden';
    hud.innerHTML = `
      <div class="gasr-hud-header">
        <div class="gasr-hud-title">
          <span class="gasr-hud-dot" id="gasrDot"></span>
          <span>Gmail Auto Reader v1.3</span>
        </div>
        <div class="gasr-hud-count" id="gasrCount">0 / 100</div>
      </div>
      <div class="gasr-hud-msg" id="gasrMsg">Ready.</div>
      <div class="gasr-hud-bar"><div class="gasr-hud-bar-fill" id="gasrBar" style="width:0%"></div></div>
      <div class="gasr-hud-actions">
        <button class="gasr-hud-btn" id="gasrPauseBtn" type="button">Pause</button>
        <button class="gasr-hud-btn gasr-stop" id="gasrStopBtn" type="button">Stop</button>
        <button class="gasr-hud-btn gasr-close" id="gasrCloseBtn" type="button" title="Hide">×</button>
      </div>
    `;
    document.body.appendChild(hud);

    hud.querySelector('#gasrPauseBtn').addEventListener('click', () => togglePause());
    hud.querySelector('#gasrStopBtn').addEventListener('click', () => stopRun('Stopped by user.'));
    hud.querySelector('#gasrCloseBtn').addEventListener('click', () => {
      hudDismissed = true;
      hud.classList.add('gasr-hidden');
    });

    return hud;
  }

  function updateHud() {
    const el = ensureHud();
    if (hudDismissed && !isRunning) {
      el.classList.add('gasr-hidden');
      return;
    }
    if (isRunning || status === 'done' || status === 'error') {
      if (!hudDismissed) el.classList.remove('gasr-hidden');
    } else {
      el.classList.add('gasr-hidden');
    }

    const dot = el.querySelector('#gasrDot');
    const countEl = el.querySelector('#gasrCount');
    const msgEl = el.querySelector('#gasrMsg');
    const barEl = el.querySelector('#gasrBar');
    const pauseBtn = el.querySelector('#gasrPauseBtn');
    const stopBtn = el.querySelector('#gasrStopBtn');

    dot.className = 'gasr-hud-dot';
    if (isRunning && !isPaused) dot.classList.add('running');
    else if (isRunning && isPaused) dot.classList.add('paused');
    else if (status === 'error') dot.classList.add('error');

    const limit = Math.max(1, settings.dailyLimit || 100);
    const pct = Math.min(100, Math.round((todayCount / limit) * 100));
    countEl.textContent = `${todayCount} / ${limit}`;
    msgEl.textContent = statusMessage;
    barEl.style.width = `${pct}%`;

    pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
    pauseBtn.disabled = !isRunning;
    stopBtn.disabled = !isRunning;
  }

  function getState() {
    return {
      version: EXTENSION_VERSION,
      status,
      paused: isPaused,
      message: statusMessage,
      todayCount,
      dailyLimit: settings.dailyLimit,
    };
  }

  function broadcastState() {
    updateHud();
    try {
      chrome.runtime.sendMessage({ type: 'STATE_UPDATE', state: getState() }).catch(() => { });
    } catch {
      // Popup may not be open.
    }
  }

  function setStatus(nextStatus, message) {
    status = nextStatus;
    statusMessage = message;
    broadcastState();
  }

  // ---- Storage ----
  function todayKey() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function clampNumber(raw, min, max, fallback) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function sanitizeSettings(raw) {
    const s = { ...DEFAULT_SETTINGS, ...(raw || {}) };
    const minDelaySec = clampNumber(s.minDelaySec, 0, 60, DEFAULT_SETTINGS.minDelaySec);
    const maxDelaySec = Math.max(
      minDelaySec,
      clampNumber(s.maxDelaySec, 0, 60, DEFAULT_SETTINGS.maxDelaySec)
    );
    return {
      ...s,
      defaultsVersion: DEFAULTS_VERSION,
      navMode: s.navMode === 'list-unread' ? 'list-unread' : 'older',
      dailyLimit: Math.round(clampNumber(s.dailyLimit, 1, 1000, DEFAULT_SETTINGS.dailyLimit)),
      imageTimeoutSec: Math.round(clampNumber(s.imageTimeoutSec, 2, 60, DEFAULT_SETTINGS.imageTimeoutSec)),
      minDelaySec,
      maxDelaySec,
      scrollSpeed: ['slow', 'normal', 'fast'].includes(s.scrollSpeed) ? s.scrollSpeed : DEFAULT_SETTINGS.scrollSpeed,
      clickDisplayImages: Boolean(s.clickDisplayImages),
      skipReadWhenStarting: Boolean(s.skipReadWhenStarting),
      onlyToday: s.onlyToday === undefined ? DEFAULT_SETTINGS.onlyToday : Boolean(s.onlyToday),
      stopOnRead: Boolean(s.stopOnRead),
    };
  }

  async function loadStorage() {
    const data = await chrome.storage.local.get([STORAGE_SETTINGS_KEY, STORAGE_PROGRESS_KEY]);
    const raw = data[STORAGE_SETTINGS_KEY];
    let shouldPersist = false;
    const base = { ...(raw || {}) };
    const prevVer = Number(base.defaultsVersion) || 0;
    if (prevVer < DEFAULTS_VERSION) {
      if (prevVer < 2) {
        base.imageTimeoutSec = DEFAULT_SETTINGS.imageTimeoutSec;
        base.minDelaySec = DEFAULT_SETTINGS.minDelaySec;
        base.maxDelaySec = DEFAULT_SETTINGS.maxDelaySec;
        base.scrollSpeed = DEFAULT_SETTINGS.scrollSpeed;
      }
      if (prevVer < 3) {
        base.onlyToday = DEFAULT_SETTINGS.onlyToday;
      }
      base.defaultsVersion = DEFAULTS_VERSION;
      shouldPersist = true;
    }
    settings = sanitizeSettings(base);
    if (
      raw &&
      (Number(raw.minDelaySec) > 60 ||
        Number(raw.maxDelaySec) > 60 ||
        Number(raw.minDelaySec) < 0 ||
        Number(raw.maxDelaySec) < 0)
    ) {
      shouldPersist = true;
    }
    if (shouldPersist) {
      await chrome.storage.local.set({ [STORAGE_SETTINGS_KEY]: settings });
    }
    const progress = data[STORAGE_PROGRESS_KEY];
    if (progress && progress.date === todayKey()) {
      todayCount = progress.count || 0;
    } else {
      todayCount = 0;
      await chrome.storage.local.set({
        [STORAGE_PROGRESS_KEY]: { date: todayKey(), count: 0 },
      });
    }
  }

  async function incrementCount() {
    const progressData = await chrome.storage.local.get([STORAGE_PROGRESS_KEY]);
    const progress = progressData[STORAGE_PROGRESS_KEY];
    if (progress && progress.date === todayKey()) {
      todayCount = (progress.count || 0) + 1;
    } else {
      todayCount = 1;
    }
    await chrome.storage.local.set({
      [STORAGE_PROGRESS_KEY]: { date: todayKey(), count: todayCount },
    });
    broadcastState();
  }

  // ---- Timing / Control ----
  function isAborted(token) {
    return token !== runToken || !isRunning;
  }

  async function waitWhilePaused(token) {
    while (isPaused && !isAborted(token)) {
      await rawSleep(250);
    }
  }

  function rawSleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function sleep(ms, token) {
    const step = 150;
    let elapsed = 0;
    while (elapsed < ms) {
      if (isAborted(token)) return false;
      if (isPaused) {
        await waitWhilePaused(token);
        continue;
      }
      const chunk = Math.min(step, ms - elapsed);
      await rawSleep(chunk);
      elapsed += chunk;
    }
    return !isAborted(token);
  }

  function randomDelayMs() {
    const minSec = clampNumber(settings.minDelaySec, 0, 60, DEFAULT_SETTINGS.minDelaySec);
    const maxSec = Math.max(
      minSec,
      clampNumber(settings.maxDelaySec, 0, 60, DEFAULT_SETTINGS.maxDelaySec)
    );
    const min = minSec * 1000;
    const max = maxSec * 1000;
    if (max === min) return Math.floor(min);
    return Math.floor(min + Math.random() * (max - min));
  }

  async function sleepWithCountdown(ms, token, prefix = 'Loaded. Waiting') {
    let remaining = ms;
    while (remaining > 0) {
      if (isAborted(token)) return false;
      if (isPaused) {
        await waitWhilePaused(token);
        continue;
      }
      setStatus('running', `${prefix} ${(remaining / 1000).toFixed(1)}s before previous/older email...`);
      const chunk = Math.min(500, remaining);
      await rawSleep(chunk);
      remaining -= chunk;
    }
    return !isAborted(token);
  }

  // ---- DOM Helpers ----
  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function humanClick(el) {
    if (!el) return false;
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch {
      // Ignore scrollIntoView errors.
    }
    const rect = el.getBoundingClientRect();
    const x = rect.left + Math.max(1, Math.min(rect.width / 2, 20));
    const y = rect.top + Math.max(1, Math.min(rect.height / 2, 10));
    const common = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
    };
    try {
      el.dispatchEvent(
        new PointerEvent('pointerdown', {
          ...common,
          pointerId: 1,
          button: 0,
          buttons: 1,
          isPrimary: true,
        })
      );
    } catch {
      // PointerEvent fallback.
    }
    el.dispatchEvent(new MouseEvent('mousedown', { ...common, button: 0, buttons: 1 }));
    try {
      el.dispatchEvent(
        new PointerEvent('pointerup', {
          ...common,
          pointerId: 1,
          button: 0,
          buttons: 0,
          isPrimary: true,
        })
      );
    } catch {
      // PointerEvent fallback.
    }
    el.dispatchEvent(new MouseEvent('mouseup', { ...common, button: 0, buttons: 0 }));
    el.click();
    return true;
  }

  function getMainContainer() {
    return document.querySelector('div[role="main"]') || document.body;
  }

  function getVisibleThreadSubject() {
    const subjects = document.querySelectorAll('div[role="main"] h2.hP, h2.hP');
    for (const h2 of subjects) {
      if (isVisible(h2)) return h2;
    }
    return null;
  }

  function getVisibleMessageBodies() {
    const bodies = getMainContainer().querySelectorAll('div.a3s');
    return Array.from(bodies).filter((el) => isVisible(el));
  }

  function isInThreadView() {
    return Boolean(getVisibleThreadSubject() && getVisibleMessageBodies().length > 0);
  }

  function isSplitPaneView() {
    return isInThreadView() && getVisibleThreadRows(false).length > 0;
  }

  function getCurrentThreadId() {
    const hash = window.location.hash || '';
    const parts = hash.replace(/^#/, '').split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const last = parts[parts.length - 1].split('?')[0];
    if (!last || /^p\d+$/i.test(last) || last.length < 10) return null;
    return last;
  }

  function getThreadSignature() {
    const subjectEl = getVisibleThreadSubject();
    const subject = subjectEl ? subjectEl.textContent.trim().slice(0, 80) : '';
    const bodies = getVisibleMessageBodies();
    const snippet = bodies.length > 0 ? bodies[bodies.length - 1].innerText.trim().slice(0, 100) : '';
    return `${window.location.hash}::${subject}::${bodies.length}::${snippet}`;
  }

  function getVisibleThreadRows(unreadOnly) {
    const selector = unreadOnly ? 'tr.zA.zE' : 'tr.zA';
    const rows = getMainContainer().querySelectorAll(selector);
    return Array.from(rows).filter((r) => isVisible(r));
  }

  function isRowUnread(row) {
    return Boolean(row && row.classList.contains('zE'));
  }

  function isDateObjToday(d) {
    if (!(d instanceof Date) || Number.isNaN(d.getTime())) return null;
    const now = new Date();
    return (
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    );
  }

  function isGmailDateToday(rawTitle, rawText) {
    if (rawTitle) {
      const cleanedTitle = rawTitle
        .replace(/\s*\([^)]*\)\s*$/, '')
        .replace(/\s+at\s+/i, ' ')
        .trim();
      const parsed = new Date(cleanedTitle);
      const result = isDateObjToday(parsed);
      if (result !== null) return result;
    }

    if (rawText) {
      const cleanedText = rawText.replace(/\s*\([^)]*\)\s*$/, '').trim();
      // Gmail displays time-only (e.g. "3:35 PM" or "14:20") for today's emails
      if (/^\d{1,2}:\d{2}(\s*[AP]M)?$/i.test(cleanedText)) {
        return true;
      }
      if (/\byesterday\b/i.test(cleanedText)) {
        return false;
      }
      const withYear = /\b\d{4}\b/.test(cleanedText)
        ? cleanedText.replace(/\s+at\s+/i, ' ')
        : `${cleanedText} ${new Date().getFullYear()}`;
      const parsedText = new Date(withYear);
      const result = isDateObjToday(parsedText);
      if (result !== null) return result;
    }

    return null;
  }

  function isRowFromToday(row) {
    if (!row) return null;
    const dateSpan = row.querySelector('td.xW.xY span[title], td.xW span[title], td.xW.xY span, td.xW span');
    if (!dateSpan) return null;
    return isGmailDateToday(dateSpan.getAttribute('title') || '', dateSpan.textContent || '');
  }

  function isCurrentThreadFromToday() {
    const dateEls = Array.from(getMainContainer().querySelectorAll('span.g3')).filter((el) =>
      isVisible(el)
    );
    if (!dateEls.length) return null;
    // Gmail sorts threads by the latest message, so check the last visible message timestamp
    const latest = dateEls[dateEls.length - 1];
    return isGmailDateToday(latest.getAttribute('title') || '', latest.textContent || '');
  }

  function getRowThreadId(row) {
    if (!row) return null;
    const legacy = row.querySelector('[data-legacy-thread-id]');
    if (legacy) return legacy.getAttribute('data-legacy-thread-id');
    const threadEl = row.querySelector('[data-thread-id]');
    if (threadEl) {
      const val = threadEl.getAttribute('data-thread-id') || '';
      return val.replace(/^#thread-f:/, '').replace(/^thread-f:/, '') || val;
    }
    return null;
  }

  function getRowSubject(row) {
    if (!row) return '';
    const subj = row.querySelector('span.bog');
    return subj ? subj.textContent.trim() : '';
  }

  function getRowKey(row) {
    const tid = getRowThreadId(row);
    if (tid) return tid;
    const subj = getRowSubject(row);
    if (subj) return `subj:${subj.slice(0, 80)}`;
    return (row.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  function markRowOpened(row) {
    if (!row) return;
    lastOpenedRowKey = getRowKey(row);
    lastOpenedThreadId = getRowThreadId(row) || getCurrentThreadId();
    lastOpenedSubject = getRowSubject(row);
    processedRowKeys.add(lastOpenedRowKey);
    if (lastOpenedThreadId) processedRowKeys.add(lastOpenedThreadId);
  }

  function findRowIndexForCurrent(rows, prevThreadId, prevRowKey, prevSubject) {
    if (!rows.length) return -1;
    if (prevThreadId) {
      const idx = rows.findIndex((r) => {
        const tid = getRowThreadId(r);
        return tid && (tid === prevThreadId || tid.includes(prevThreadId) || prevThreadId.includes(tid));
      });
      if (idx !== -1) return idx;
    }
    if (prevRowKey) {
      const idx = rows.findIndex((r) => getRowKey(r) === prevRowKey);
      if (idx !== -1) return idx;
    }
    if (prevSubject) {
      const target = prevSubject.trim().toLowerCase();
      const idx = rows.findIndex((r) => getRowSubject(r).trim().toLowerCase() === target);
      if (idx !== -1) return idx;
    }
    // Fall back to the last processed row visible on the page
    let lastProcessedIdx = -1;
    for (let i = 0; i < rows.length; i += 1) {
      const key = getRowKey(rows[i]);
      const tid = getRowThreadId(rows[i]);
      if (processedRowKeys.has(key) || (tid && processedRowKeys.has(tid))) {
        lastProcessedIdx = i;
      }
    }
    return lastProcessedIdx;
  }

  function findScrollContainer() {
    const bodies = getVisibleMessageBodies();
    if (bodies.length > 0) {
      let node = bodies[0].parentElement;
      while (node && node !== document.body) {
        const style = window.getComputedStyle(node);
        const overflowY = style.overflowY;
        const canScroll = overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
        if (canScroll && node.scrollHeight > node.clientHeight + 8) {
          return node;
        }
        node = node.parentElement;
      }
    }

    const candidates = document.querySelectorAll('.Tm.aeJ, div[role="main"] .aeJ, div[role="main"]');
    for (const el of candidates) {
      if (isVisible(el) && el.scrollHeight > el.clientHeight + 8) {
        return el;
      }
    }
    return document.scrollingElement || document.documentElement;
  }

  function isDisabledButton(btn) {
    if (!btn) return true;
    if (btn.getAttribute('aria-disabled') === 'true') return true;
    if (btn.classList.contains('T-I-JE')) return true;
    if (btn.hasAttribute('disabled')) return true;
    return false;
  }

  function findOlderButtonInScopes(scopes) {
    const selectors = [
      'div[role="button"][aria-label="Older"]',
      'div[role="button"][data-tooltip="Older"]',
      'div[role="button"][aria-label^="Older"]',
      'div[role="button"][data-tooltip^="Older"]',
      'div[role="button"][aria-label*="Older"]',
      'div[role="button"][data-tooltip*="Older"]',
    ];

    for (const scope of scopes) {
      if (!scope || !isVisible(scope)) continue;

      for (const sel of selectors) {
        const matches = scope.querySelectorAll(sel);
        for (const btn of matches) {
          if (isVisible(btn)) return btn;
        }
      }

      // Universal icon class for Gmail's Older (right arrow) button across all languages
      const olderIcons = scope.querySelectorAll('img.amJ, div.amJ');
      for (const icon of olderIcons) {
        const btn = icon.closest('div[role="button"]');
        if (btn && isVisible(btn)) return btn;
      }

      // Pagination pair inside .h0 / .iH: [Newer, Older]
      const pagers = scope.querySelectorAll('div.h0, div.iH');
      for (const pager of pagers) {
        if (!isVisible(pager)) continue;
        const btns = Array.from(pager.querySelectorAll('div[role="button"]')).filter((b) => isVisible(b));
        if (btns.length >= 2) {
          return btns[btns.length - 1];
        }
      }
    }
    return null;
  }

  function findOlderButton() {
    // Prefer visible thread toolbar container so we never grab a stale list toolbar
    const threadScopes = Array.from(
      document.querySelectorAll('div[gh="tm"], div.nH.aHU, div.iH, div.adx, div.G-tF')
    ).filter((el) => isVisible(el));
    const btn = findOlderButtonInScopes(threadScopes);
    if (btn) return btn;
    return findOlderButtonInScopes([document.body]);
  }

  function findListOlderButton() {
    const scopes = Array.from(document.querySelectorAll('div[gh="tm"], div.D.E.G-atb, div.nH')).filter((el) =>
      isVisible(el)
    );
    return findOlderButtonInScopes(scopes);
  }

  function findBackToListButton() {
    const selectors = [
      'div[role="button"][aria-label^="Back to"]',
      'div[role="button"][data-tooltip^="Back to"]',
      'div[role="button"].ar6',
      'div[gh="tm"] div[role="button"][act="19"]',
    ];
    for (const sel of selectors) {
      const matches = document.querySelectorAll(sel);
      for (const btn of matches) {
        if (isVisible(btn)) return btn;
      }
    }
    return null;
  }

  function triggerDisplayImagesIfNeeded() {
    if (!settings.clickDisplayImages) return false;
    const candidates = getMainContainer().querySelectorAll('span, a, div[role="link"], div[role="button"]');
    for (const el of candidates) {
      if (!isVisible(el)) continue;
      const text = (el.textContent || '').trim().toLowerCase();
      if (text === 'display images below') {
        humanClick(el);
        return true;
      }
    }
    return false;
  }

  function countPendingImages() {
    const bodies = getVisibleMessageBodies();
    let pending = 0;
    for (const body of bodies) {
      const imgs = body.querySelectorAll('img');
      for (const img of imgs) {
        const src = img.getAttribute('src') || '';
        if (!src || src.startsWith('data:')) continue;
        if (!img.complete) pending += 1;
      }
    }
    return pending;
  }

  async function waitForThreadContent(timeoutMs, token) {
    const deadline = Date.now() + timeoutMs;
    let clickedImages = false;
    let stableChecks = 0;
    let lastHeight = 0;

    while (Date.now() < deadline) {
      if (isAborted(token)) return false;
      if (isPaused) {
        await waitWhilePaused(token);
        continue;
      }

      if (!clickedImages && settings.clickDisplayImages) {
        if (triggerDisplayImagesIfNeeded()) {
          clickedImages = true;
          await sleep(500, token);
          continue;
        }
      }

      const pendingImages = countPendingImages();
      const container = findScrollContainer();
      const currentHeight = container ? container.scrollHeight : 0;

      if (pendingImages === 0 && currentHeight === lastHeight) {
        stableChecks += 1;
        if (stableChecks >= 2) return true;
      } else {
        stableChecks = 0;
        lastHeight = currentHeight;
      }

      await sleep(300, token);
    }
    return !isAborted(token);
  }

  async function scrollEmailToBottom(token) {
    const speedMap = {
      slow: { ratio: 0.45, stepDelay: 520 },
      normal: { ratio: 0.65, stepDelay: 320 },
      fast: { ratio: 0.85, stepDelay: 180 },
    };
    const cfg = speedMap[settings.scrollSpeed] || speedMap[DEFAULT_SETTINGS.scrollSpeed];
    const timeoutMs = Math.max(2000, (Number(settings.imageTimeoutSec) || DEFAULT_SETTINGS.imageTimeoutSec) * 1000);

    // Ensure initial content & images begin loading
    await waitForThreadContent(Math.min(timeoutMs, 6000), token);
    if (isAborted(token)) return false;

    const container = findScrollContainer();
    if (!container) return true;

    const maxSteps = 55;
    let steps = 0;
    let settledBottomCount = 0;
    let lastScrollHeight = container.scrollHeight;

    while (steps < maxSteps) {
      if (isAborted(token)) return false;
      if (isPaused) {
        await waitWhilePaused(token);
        continue;
      }

      const viewHeight = container.clientHeight || window.innerHeight;
      const scrollHeight = container.scrollHeight;
      const atBottom = container.scrollTop + viewHeight >= scrollHeight - 10;

      if (atBottom) {
        const pending = countPendingImages();
        if (pending > 0 || scrollHeight > lastScrollHeight + 20) {
          lastScrollHeight = scrollHeight;
          settledBottomCount = 0;
          await waitForThreadContent(Math.min(timeoutMs, 5000), token);
          continue;
        }
        settledBottomCount += 1;
        if (settledBottomCount >= 2) {
          break;
        }
        await sleep(350, token);
        continue;
      }

      settledBottomCount = 0;
      const delta = Math.max(260, Math.floor(viewHeight * cfg.ratio));
      container.scrollTo({
        top: Math.min(scrollHeight, container.scrollTop + delta),
        behavior: 'smooth',
      });
      steps += 1;
      await sleep(cfg.stepDelay, token);
    }

    // Final snap to absolute bottom in case smooth scroll fell slightly short
    if (!isAborted(token)) {
      const finalContainer = findScrollContainer();
      if (finalContainer) {
        finalContainer.scrollTop = finalContainer.scrollHeight;
      }
      await waitForThreadContent(Math.min(timeoutMs, 4000), token);
    }
    return !isAborted(token);
  }

  async function waitForThreadChange(prevSig, prevHash, timeoutMs, token) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (isAborted(token)) return false;
      if (isPaused) {
        await waitWhilePaused(token);
        continue;
      }
      if (isInThreadView()) {
        const newSig = getThreadSignature();
        const hashChanged = prevHash && window.location.hash !== prevHash;
        if (newSig !== prevSig || hashChanged) {
          // Give the new thread body a brief moment to settle
          await sleep(250, token);
          if (isInThreadView()) return true;
        }
      }
      await sleep(200, token);
    }
    return false;
  }

  async function waitForThreadView(timeoutMs, token) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (isAborted(token)) return false;
      if (isPaused) {
        await waitWhilePaused(token);
        continue;
      }
      if (isInThreadView()) return true;
      await sleep(250, token);
    }
    return false;
  }

  async function waitForListView(timeoutMs, token) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (isAborted(token)) return false;
      if (isPaused) {
        await waitWhilePaused(token);
        continue;
      }
      if (!isInThreadView() && getVisibleThreadRows(false).length > 0) return true;
      await sleep(250, token);
    }
    return !isInThreadView();
  }

  function dispatchShortcutKey(key) {
    const active = document.activeElement;
    if (active && ['INPUT', 'TEXTAREA'].includes(active.tagName)) return;
    if (active && active.isContentEditable) return;
    const code = key === 'j' ? 74 : 75;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, keyCode: code, which: code, bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent('keyup', { key, code: `Key${key.toUpperCase()}`, keyCode: code, which: code, bubbles: true }));
  }

  async function clickRowAndWait(row, prevSig, prevHash, token) {
    const wasSplitPane = isSplitPaneView();
    markRowOpened(row);
    const clickTarget = row.querySelector('td.xY.a4W, span.bog') || row;
    humanClick(clickTarget);
    if (wasSplitPane) {
      const changed = await waitForThreadChange(prevSig, prevHash, 7000, token);
      return changed
        ? { ok: true }
        : { ok: false, reason: 'Timed out waiting for the next email to load.' };
    }
    const opened = await waitForThreadView(8000, token);
    if (!opened) {
      return { ok: false, reason: 'Timed out waiting for email to open.' };
    }
    return { ok: true };
  }

  async function waitForListPageChange(prevFirstKey, timeoutMs, token) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (isAborted(token)) return false;
      if (isPaused) {
        await waitWhilePaused(token);
        continue;
      }
      const rows = getVisibleThreadRows(false);
      if (rows.length > 0 && getRowKey(rows[0]) !== prevFirstKey) return true;
      await sleep(250, token);
    }
    return false;
  }

  async function selectNextRowFromList(prevThreadId, prevRowKey, prevSubject, prevSig, prevHash, token) {
    const isUnreadMode = settings.navMode === 'list-unread';
    let rows = getVisibleThreadRows(isUnreadMode);
    let nextRow = null;

    if (isUnreadMode) {
      nextRow = rows.find((r) => {
        const key = getRowKey(r);
        const tid = getRowThreadId(r);
        return !processedRowKeys.has(key) && (!tid || !processedRowKeys.has(tid));
      });
    } else {
      const idx = findRowIndexForCurrent(rows, prevThreadId, prevRowKey, prevSubject);
      if (idx >= 0 && idx + 1 < rows.length) {
        nextRow = rows[idx + 1];
      } else if (idx === -1) {
        nextRow = rows.find((r) => {
          const key = getRowKey(r);
          const tid = getRowThreadId(r);
          return !processedRowKeys.has(key) && (!tid || !processedRowKeys.has(tid));
        });
      }
    }

    // If we reached the bottom of the current list page, paginate to Older emails
    if (!nextRow && rows.length > 0) {
      const listOlderBtn = findListOlderButton();
      if (listOlderBtn && !isDisabledButton(listOlderBtn)) {
        const prevFirstKey = getRowKey(rows[0]);
        setStatus('running', 'Loading next page of older emails...');
        humanClick(listOlderBtn);
        const pageChanged = await waitForListPageChange(prevFirstKey, 6000, token);
        if (pageChanged) {
          await sleep(400, token);
          rows = getVisibleThreadRows(isUnreadMode);
          nextRow = rows[0] || null;
        }
      }
    }

    if (!nextRow) {
      return {
        ok: false,
        done: true,
        reason: isUnreadMode
          ? 'No more unread emails found.'
          : 'Reached the oldest email in this view.',
      };
    }

    if (settings.onlyToday && isRowFromToday(nextRow) === false) {
      return {
        ok: false,
        done: true,
        reason: 'Reached emails older than today.',
      };
    }

    if (settings.stopOnRead && !isRowUnread(nextRow)) {
      return {
        ok: false,
        done: true,
        reason: 'Reached an already-read email.',
      };
    }

    const clicked = await clickRowAndWait(nextRow, prevSig, prevHash, token);
    if (!clicked.ok) return { ok: false, done: false, reason: clicked.reason };
    return { ok: true };
  }

  async function advanceViaListView(prevThreadId, prevRowKey, prevSubject, prevSig, prevHash, token) {
    setStatus('running', 'Going back to list for previous/older email...');
    const backBtn = findBackToListButton();
    if (backBtn) {
      humanClick(backBtn);
    } else {
      window.history.back();
    }
    const inList = await waitForListView(7000, token);
    if (isAborted(token)) return { ok: false, done: true, reason: 'Stopped.' };
    if (!inList) {
      return { ok: false, done: false, reason: 'Could not return to email list view.' };
    }
    await sleep(450, token);
    return selectNextRowFromList(prevThreadId, prevRowKey, prevSubject, prevSig, prevHash, token);
  }

  async function openFirstEmailFromList(token) {
    const unreadOnly = settings.navMode === 'list-unread' || settings.skipReadWhenStarting;
    const rows = getVisibleThreadRows(unreadOnly);
    const targetRow = unreadOnly
      ? rows.find((r) => !processedRowKeys.has(getRowKey(r)))
      : rows[0];

    if (!targetRow) {
      return {
        ok: false,
        reason: unreadOnly
          ? 'No unread emails found in the current view.'
          : 'No emails found in the current view.',
      };
    }

    if (settings.onlyToday && isRowFromToday(targetRow) === false) {
      return {
        ok: false,
        reason: 'No emails from today found in the current view.',
      };
    }

    if (settings.stopOnRead && unreadOnly === false && !isRowUnread(targetRow)) {
      return {
        ok: false,
        reason: 'Most recent email is already read.',
      };
    }

    const opened = await clickRowAndWait(targetRow, '', '', token);
    if (!opened.ok) return opened;
    return { ok: true };
  }

  // ---- Main Loop ----
  async function runLoop(token) {
    try {
      await loadStorage();
      if (isAborted(token)) return;

      if (todayCount >= settings.dailyLimit) {
        isRunning = false;
        isPaused = false;
        setStatus('done', `Daily limit already reached (${todayCount}/${settings.dailyLimit}).`);
        return;
      }

      if (!isInThreadView()) {
        setStatus('running', 'Opening most recent email...');
        const opened = await openFirstEmailFromList(token);
        if (isAborted(token)) return;
        if (!opened.ok) {
          isRunning = false;
          setStatus('done', opened.reason);
          return;
        }
      } else {
        // Record the currently open email so list-view fallback can locate the next older row
        lastOpenedThreadId = getCurrentThreadId();
        const subjEl = getVisibleThreadSubject();
        lastOpenedSubject = subjEl ? subjEl.textContent.trim() : '';
        if (lastOpenedThreadId) processedRowKeys.add(lastOpenedThreadId);
        if (lastOpenedSubject) processedRowKeys.add(`subj:${lastOpenedSubject.slice(0, 80)}`);
      }

      while (!isAborted(token)) {
        if (isPaused) {
          await waitWhilePaused(token);
          continue;
        }

        const subjectEl = getVisibleThreadSubject();
        const currentSubject = subjectEl ? subjectEl.textContent.trim() : '';
        const currentThreadId = getCurrentThreadId() || lastOpenedThreadId;
        const currentRowKey = lastOpenedRowKey || currentThreadId || (currentSubject ? `subj:${currentSubject.slice(0, 80)}` : null);
        const subjectLabel = currentSubject ? currentSubject.slice(0, 42) : 'Email';

        if (currentThreadId) processedRowKeys.add(currentThreadId);
        if (currentRowKey) processedRowKeys.add(currentRowKey);

        if (settings.onlyToday && isCurrentThreadFromToday() === false) {
          isRunning = false;
          isPaused = false;
          setStatus('done', `Reached emails older than today. Processed ${todayCount} today.`);
          return;
        }

        setStatus('running', `Loading & scrolling: ${subjectLabel}`);

        const scrolled = await scrollEmailToBottom(token);
        if (isAborted(token) || !scrolled) break;

        await incrementCount();
        if (isAborted(token)) break;

        if (todayCount >= settings.dailyLimit) {
          isRunning = false;
          isPaused = false;
          setStatus('done', `Completed daily limit (${todayCount}/${settings.dailyLimit}).`);
          return;
        }

        const delayMs = randomDelayMs();
        if (delayMs > 0) {
          const ok = await sleepWithCountdown(delayMs, token);
          if (!ok || isAborted(token)) break;
        }

        const prevSig = getThreadSignature();
        const prevHash = window.location.hash;

        if (isSplitPaneView()) {
          setStatus('running', 'Opening previous/older email...');
          const next = await selectNextRowFromList(
            currentThreadId,
            currentRowKey,
            currentSubject,
            prevSig,
            prevHash,
            token
          );
          if (isAborted(token)) break;
          if (!next.ok) {
            isRunning = false;
            setStatus(next.done ? 'done' : 'error', `${next.reason} Processed ${todayCount} today.`);
            return;
          }
          continue;
        }

        if (settings.navMode === 'list-unread' || settings.stopOnRead) {
          const next = await advanceViaListView(
            currentThreadId,
            currentRowKey,
            currentSubject,
            prevSig,
            prevHash,
            token
          );
          if (isAborted(token)) break;
          if (!next.ok) {
            isRunning = false;
            setStatus(next.done ? 'done' : 'error', `${next.reason} Processed ${todayCount} today.`);
            return;
          }
          continue;
        }

        // Standard Older/previous email mode with 3-tier fallback:
        // 1) Older toolbar button -> 2) 'j' shortcut -> 3) Back to list & open next older row
        setStatus('running', 'Moving to previous/older email...');
        let changed = false;
        const olderBtn = findOlderButton();
        if (olderBtn && !isDisabledButton(olderBtn)) {
          humanClick(olderBtn);
          changed = await waitForThreadChange(prevSig, prevHash, 3500, token);
        }

        if (!changed && !isAborted(token)) {
          dispatchShortcutKey('j');
          changed = await waitForThreadChange(prevSig, prevHash, 2000, token);
        }

        if (!changed && !isAborted(token)) {
          const next = await advanceViaListView(
            currentThreadId,
            currentRowKey,
            currentSubject,
            prevSig,
            prevHash,
            token
          );
          if (isAborted(token)) break;
          if (!next.ok) {
            isRunning = false;
            setStatus(next.done ? 'done' : 'error', `${next.reason} Processed ${todayCount} today.`);
            return;
          }
        }
      }
    } catch (err) {
      isRunning = false;
      isPaused = false;
      setStatus('error', `Error: ${err && err.message ? err.message : String(err)}`);
    }
  }

  async function startRun(nextSettings) {
    hudDismissed = false;
    if (nextSettings) {
      settings = sanitizeSettings(nextSettings);
    }
    if (isRunning && isPaused) {
      isPaused = false;
      setStatus('running', 'Resumed.');
      return getState();
    }
    if (isRunning) {
      return getState();
    }

    processedRowKeys.clear();
    lastOpenedRowKey = null;
    lastOpenedThreadId = null;
    lastOpenedSubject = '';
    runToken += 1;
    const token = runToken;
    isRunning = true;
    isPaused = false;
    setStatus('running', 'Starting...');
    runLoop(token);
    return getState();
  }

  function togglePause() {
    if (!isRunning) return getState();
    isPaused = !isPaused;
    if (isPaused) {
      setStatus('paused', 'Paused.');
    } else {
      setStatus('running', 'Resumed.');
    }
    return getState();
  }

  function stopRun(msg = 'Stopped.') {
    runToken += 1;
    isRunning = false;
    isPaused = false;
    setStatus('idle', msg);
    return getState();
  }

  // ---- Message Listener ----
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;

    if (msg.type === 'GET_STATE') {
      loadStorage().then(() => sendResponse({ state: getState() }));
      return true;
    }

    if (msg.type === 'START') {
      startRun(msg.settings).then((state) => sendResponse({ state }));
      return true;
    }

    if (msg.type === 'TOGGLE_PAUSE') {
      sendResponse({ state: togglePause() });
      return false;
    }

    if (msg.type === 'STOP') {
      sendResponse({ state: stopRun('Stopped by user.') });
      return false;
    }

    if (msg.type === 'RESET_COUNT') {
      todayCount = 0;
      broadcastState();
      sendResponse({ state: getState() });
      return false;
    }
  });

  loadStorage().then(() => updateHud());
})();
