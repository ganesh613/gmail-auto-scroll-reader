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

const STORAGE_SETTINGS_KEY = 'gasr_settings';
const STORAGE_PROGRESS_KEY = 'gasr_progress';

function todayKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const els = {
  statusDot: document.getElementById('statusDot'),
  statusBadge: document.getElementById('statusBadge'),
  todayCount: document.getElementById('todayCount'),
  targetLabel: document.getElementById('targetLabel'),
  progressFill: document.getElementById('progressFill'),
  statusMsg: document.getElementById('statusMsg'),
  startBtn: document.getElementById('startBtn'),
  pauseBtn: document.getElementById('pauseBtn'),
  stopBtn: document.getElementById('stopBtn'),
  resetCountBtn: document.getElementById('resetCountBtn'),
  navMode: document.getElementById('navMode'),
  dailyLimit: document.getElementById('dailyLimit'),
  imageTimeoutSec: document.getElementById('imageTimeoutSec'),
  minDelaySec: document.getElementById('minDelaySec'),
  maxDelaySec: document.getElementById('maxDelaySec'),
  scrollSpeed: document.getElementById('scrollSpeed'),
  clickDisplayImages: document.getElementById('clickDisplayImages'),
  skipReadWhenStarting: document.getElementById('skipReadWhenStarting'),
  onlyToday: document.getElementById('onlyToday'),
  stopOnRead: document.getElementById('stopOnRead'),
  notice: document.getElementById('notice'),
};

let activeTabId = null;
let isGmailTab = false;
let currentState = {
  status: 'idle',
  paused: false,
  message: 'Open Gmail in the active tab, then click Start.',
  todayCount: 0,
  dailyLimit: DEFAULT_SETTINGS.dailyLimit,
};

function readSettingsFromUI() {
  const dailyLimit = clampNumber(els.dailyLimit.value, 1, 1000, DEFAULT_SETTINGS.dailyLimit);
  const imageTimeoutSec = clampNumber(els.imageTimeoutSec.value, 2, 60, DEFAULT_SETTINGS.imageTimeoutSec);
  let minDelaySec = clampNumber(els.minDelaySec.value, 0, 60, DEFAULT_SETTINGS.minDelaySec);
  let maxDelaySec = clampNumber(els.maxDelaySec.value, 0, 60, DEFAULT_SETTINGS.maxDelaySec);
  if (maxDelaySec < minDelaySec) {
    maxDelaySec = minDelaySec;
    els.maxDelaySec.value = String(maxDelaySec);
  }

  return {
    defaultsVersion: DEFAULTS_VERSION,
    navMode: els.navMode.value === 'list-unread' ? 'list-unread' : 'older',
    dailyLimit: Math.round(dailyLimit),
    imageTimeoutSec: Math.round(imageTimeoutSec),
    minDelaySec,
    maxDelaySec,
    scrollSpeed: ['slow', 'normal', 'fast'].includes(els.scrollSpeed.value)
      ? els.scrollSpeed.value
      : DEFAULT_SETTINGS.scrollSpeed,
    clickDisplayImages: Boolean(els.clickDisplayImages.checked),
    skipReadWhenStarting: Boolean(els.skipReadWhenStarting.checked),
    onlyToday: Boolean(els.onlyToday.checked),
    stopOnRead: Boolean(els.stopOnRead.checked),
  };
}

function clampNumber(raw, min, max, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function applySettingsToUI(settings) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  els.navMode.value = s.navMode;
  els.dailyLimit.value = String(s.dailyLimit);
  els.imageTimeoutSec.value = String(s.imageTimeoutSec);
  els.minDelaySec.value = String(s.minDelaySec);
  els.maxDelaySec.value = String(s.maxDelaySec);
  els.scrollSpeed.value = s.scrollSpeed;
  els.clickDisplayImages.checked = Boolean(s.clickDisplayImages);
  els.skipReadWhenStarting.checked = Boolean(s.skipReadWhenStarting);
  els.onlyToday.checked = Boolean(s.onlyToday);
  els.stopOnRead.checked = Boolean(s.stopOnRead);
  els.targetLabel.textContent = String(s.dailyLimit);
}

async function saveSettings() {
  const settings = readSettingsFromUI();
  await chrome.storage.local.set({ [STORAGE_SETTINGS_KEY]: settings });
  currentState.dailyLimit = settings.dailyLimit;
  renderState();
  els.notice.textContent = 'Settings saved.';
  setTimeout(() => {
    if (els.notice.textContent === 'Settings saved.') {
      els.notice.textContent = 'All settings save automatically.';
    }
  }, 1400);
}

function renderState() {
  const count = currentState.todayCount || 0;
  const limit = currentState.dailyLimit || DEFAULT_SETTINGS.dailyLimit;
  const pct = Math.min(100, Math.round((count / Math.max(1, limit)) * 100));

  els.todayCount.textContent = String(count);
  els.targetLabel.textContent = String(limit);
  els.progressFill.style.width = `${pct}%`;
  els.statusMsg.textContent = currentState.message || '';

  els.statusDot.className = 'dot';
  const running = currentState.status === 'running';
  const paused = Boolean(currentState.paused) || currentState.status === 'paused';

  if (!isGmailTab) {
    els.statusBadge.textContent = 'Not Gmail';
    els.startBtn.disabled = true;
    els.pauseBtn.disabled = true;
    els.stopBtn.disabled = true;
    return;
  }

  if (running && !paused) {
    els.statusDot.classList.add('running');
    els.statusBadge.textContent = 'Running';
    els.startBtn.textContent = 'Start';
    els.startBtn.disabled = true;
    els.pauseBtn.textContent = 'Pause';
    els.pauseBtn.disabled = false;
    els.stopBtn.disabled = false;
  } else if (running && paused) {
    els.statusDot.classList.add('paused');
    els.statusBadge.textContent = 'Paused';
    els.startBtn.textContent = 'Resume';
    els.startBtn.disabled = false;
    els.pauseBtn.textContent = 'Resume';
    els.pauseBtn.disabled = false;
    els.stopBtn.disabled = false;
  } else if (currentState.status === 'done') {
    els.statusBadge.textContent = 'Done';
    els.startBtn.textContent = 'Start';
    els.startBtn.disabled = false;
    els.pauseBtn.textContent = 'Pause';
    els.pauseBtn.disabled = true;
    els.stopBtn.disabled = true;
  } else if (currentState.status === 'error') {
    els.statusDot.classList.add('error');
    els.statusBadge.textContent = 'Stopped';
    els.startBtn.textContent = 'Start';
    els.startBtn.disabled = false;
    els.pauseBtn.textContent = 'Pause';
    els.pauseBtn.disabled = true;
    els.stopBtn.disabled = true;
  } else {
    els.statusBadge.textContent = 'Idle';
    els.startBtn.textContent = 'Start';
    els.startBtn.disabled = false;
    els.pauseBtn.textContent = 'Pause';
    els.pauseBtn.disabled = true;
    els.stopBtn.disabled = true;
  }
}

function sendToTab(payload) {
  return new Promise((resolve) => {
    if (!activeTabId) {
      resolve(null);
      return;
    }
    chrome.tabs.sendMessage(activeTabId, payload, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ error: chrome.runtime.lastError.message });
      } else {
        resolve(response || null);
      }
    });
  });
}

async function init() {
  const stored = await chrome.storage.local.get([STORAGE_SETTINGS_KEY, STORAGE_PROGRESS_KEY]);
  const rawSettings = stored[STORAGE_SETTINGS_KEY] || {};
  const settings = { ...DEFAULT_SETTINGS, ...rawSettings };
  let shouldPersist = false;
  // One-time migration for v1.3 defaults
  const prevVer = Number(rawSettings.defaultsVersion) || 0;
  if (prevVer < DEFAULTS_VERSION) {
    if (prevVer < 2) {
      settings.imageTimeoutSec = DEFAULT_SETTINGS.imageTimeoutSec;
      settings.minDelaySec = DEFAULT_SETTINGS.minDelaySec;
      settings.maxDelaySec = DEFAULT_SETTINGS.maxDelaySec;
      settings.scrollSpeed = DEFAULT_SETTINGS.scrollSpeed;
    }
    if (prevVer < 3) {
      settings.onlyToday = DEFAULT_SETTINGS.onlyToday;
    }
    settings.defaultsVersion = DEFAULTS_VERSION;
    shouldPersist = true;
  }
  // Self-heal corrupted/oversized delays saved in storage
  const needsHeal =
    !Number.isFinite(Number(settings.minDelaySec)) ||
    !Number.isFinite(Number(settings.maxDelaySec)) ||
    Number(settings.minDelaySec) < 0 ||
    Number(settings.minDelaySec) > 60 ||
    Number(settings.maxDelaySec) < 0 ||
    Number(settings.maxDelaySec) > 60;
  if (needsHeal) {
    settings.minDelaySec = DEFAULT_SETTINGS.minDelaySec;
    settings.maxDelaySec = DEFAULT_SETTINGS.maxDelaySec;
    shouldPersist = true;
  }
  if (shouldPersist) {
    await chrome.storage.local.set({ [STORAGE_SETTINGS_KEY]: settings });
  }
  applySettingsToUI(settings);

  const progress = stored[STORAGE_PROGRESS_KEY];
  const todayCount = progress && progress.date === todayKey() ? progress.count || 0 : 0;
  currentState.todayCount = todayCount;
  currentState.dailyLimit = settings.dailyLimit;

  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (tab && tab.id && tab.url && tab.url.startsWith('https://mail.google.com/')) {
    activeTabId = tab.id;
    isGmailTab = true;
    const res = await sendToTab({ type: 'GET_STATE' });
    if (res && !res.error && res.state) {
      currentState = { ...currentState, ...res.state };
      if (res.state.version !== '1.3.0') {
        currentState.message = 'Old script loaded in this Gmail tab. Please refresh Gmail (Cmd+R), then click Start.';
      }
    } else if (res && res.error) {
      currentState.message = 'Refresh the Gmail tab once after installing the extension.';
    } else {
      currentState.message = 'Ready. Open your Inbox or search view, then click Start.';
    }
  } else {
    isGmailTab = false;
    currentState.message = 'Switch to an open Gmail tab (mail.google.com) to start.';
  }

  renderState();
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'STATE_UPDATE' && msg.state) {
    currentState = { ...currentState, ...msg.state };
    renderState();
  }
});

els.startBtn.addEventListener('click', async () => {
  const settings = readSettingsFromUI();
  await chrome.storage.local.set({ [STORAGE_SETTINGS_KEY]: settings });
  const res = await sendToTab({ type: 'START', settings });
  if (res && res.error) {
    currentState.status = 'error';
    currentState.message = 'Could not reach Gmail tab. Please refresh Gmail and try again.';
    renderState();
    return;
  }
  if (res && res.state) {
    currentState = { ...currentState, ...res.state };
    renderState();
  }
});

els.pauseBtn.addEventListener('click', async () => {
  const res = await sendToTab({ type: 'TOGGLE_PAUSE' });
  if (res && res.state) {
    currentState = { ...currentState, ...res.state };
    renderState();
  }
});

els.stopBtn.addEventListener('click', async () => {
  const res = await sendToTab({ type: 'STOP' });
  if (res && res.state) {
    currentState = { ...currentState, ...res.state };
    renderState();
  }
});

els.resetCountBtn.addEventListener('click', async () => {
  const progress = { date: todayKey(), count: 0 };
  await chrome.storage.local.set({ [STORAGE_PROGRESS_KEY]: progress });
  currentState.todayCount = 0;
  currentState.message = "Today's counter reset to 0.";
  renderState();
  if (isGmailTab) {
    await sendToTab({ type: 'RESET_COUNT' });
  }
});

[
  els.navMode,
  els.dailyLimit,
  els.imageTimeoutSec,
  els.minDelaySec,
  els.maxDelaySec,
  els.scrollSpeed,
  els.clickDisplayImages,
  els.skipReadWhenStarting,
  els.onlyToday,
  els.stopOnRead,
].forEach((input) => {
  input.addEventListener('change', saveSettings);
});

init();
