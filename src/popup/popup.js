import { MESSAGE_TYPES, DEFAULT_SETTINGS } from '../shared/constants-esm.js';

const params = new URLSearchParams(location.search);
if (params.get('mode') === 'options') {
  document.body.classList.add('is-options-page');
}

const apiKeyInput = document.getElementById('apiKeyInput');
const toggleKeyBtn = document.getElementById('toggleKeyBtn');
const saveTestBtn = document.getElementById('saveTestBtn');
const keyFeedback = document.getElementById('keyFeedback');
const statusBadge = document.getElementById('statusBadge');

const modelSelect = document.getElementById('modelSelect');
const currencySelect = document.getElementById('currencySelect');
const webSearchToggle = document.getElementById('webSearchToggle');
const autoDetailToggle = document.getElementById('autoDetailToggle');
const autoCardsToggle = document.getElementById('autoCardsToggle');

const testCompany = document.getElementById('testCompany');
const testRole = document.getElementById('testRole');
const testLocation = document.getElementById('testLocation');
const runTestLookupBtn = document.getElementById('runTestLookupBtn');
const testResultBox = document.getElementById('testResultBox');

const cacheStats = document.getElementById('cacheStats');
const clearCacheBtn = document.getElementById('clearCacheBtn');

function sendMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { ok: false, error: 'No response from background.' });
    });
  });
}

function setFeedback(text, kind = '') {
  keyFeedback.textContent = text;
  keyFeedback.className = 'feedback';
  if (kind) keyFeedback.classList.add(kind);
}

function setStatusBadge(label, kind = 'is-warn') {
  statusBadge.textContent = label;
  statusBadge.className = `status-pill ${kind}`;
}

function populateModels(models = [], selectedModel = 'auto', recommendedModel = '') {
  const currentVal = selectedModel || 'auto';
  while (modelSelect.firstChild) {
    modelSelect.removeChild(modelSelect.firstChild);
  }

  const autoOpt = document.createElement('option');
  autoOpt.value = 'auto';
  autoOpt.textContent = recommendedModel
    ? `Auto (Recommended: ${recommendedModel})`
    : 'Auto (Best available Flash model)';
  modelSelect.appendChild(autoOpt);

  for (const m of models) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.displayName && m.displayName !== m.id ? `${m.id} (${m.displayName})` : m.id;
    modelSelect.appendChild(opt);
  }

  if (currentVal !== 'auto' && !models.some((m) => m.id === currentVal)) {
    const customOpt = document.createElement('option');
    customOpt.value = currentVal;
    customOpt.textContent = currentVal;
    modelSelect.appendChild(customOpt);
  }

  modelSelect.value = currentVal;
}

async function refreshCacheStats() {
  const res = await sendMessage({ type: MESSAGE_TYPES.GET_CACHE_STATS });
  if (res?.ok) {
    cacheStats.textContent = `${res.count} cached estimate${res.count === 1 ? '' : 's'}`;
  }
}

async function saveCurrentSettings(override = {}) {
  const payload = {
    apiKey: apiKeyInput.value.trim(),
    model: modelSelect.value || 'auto',
    currencyPreference: currencySelect.value || 'auto',
    enableWebSearch: webSearchToggle.checked,
    autoEstimateDetail: autoDetailToggle.checked,
    autoEstimateCards: autoCardsToggle.checked,
    ...override
  };
  await sendMessage({ type: MESSAGE_TYPES.SAVE_SETTINGS, settings: payload });
}

async function handleSaveAndTestKey() {
  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    await saveCurrentSettings({ apiKey: '' });
    setStatusBadge('Not Connected', 'is-warn');
    setFeedback('Please enter a Google AI API key.', 'is-err');
    return;
  }

  saveTestBtn.disabled = true;
  saveTestBtn.textContent = 'Testing connection…';
  setFeedback('Checking API key and discovering available Gemini models…');

  const res = await sendMessage({ type: MESSAGE_TYPES.TEST_API_KEY, apiKey });
  if (res?.ok) {
    await saveCurrentSettings({ apiKey });
    populateModels(res.models || [], modelSelect.value || 'auto', res.recommendedModel || '');
    setStatusBadge('Connected ✓', 'is-ok');
    const activeLabel = modelSelect.value === 'auto' ? res.recommendedModel : modelSelect.value;
    setFeedback(
      res.quotaVerified
        ? `Connected! Discovered ${res.models?.length || 0} Gemini models (verified active: ${activeLabel}).`
        : `Connected! Discovered ${res.models?.length || 0} Gemini models (active: ${activeLabel}).`,
      'is-ok'
    );
  } else {
    setStatusBadge('Key Error', 'is-err');
    setFeedback(res?.error || 'Could not validate API key.', 'is-err');
  }

  saveTestBtn.disabled = false;
  saveTestBtn.textContent = 'Save & Connect Key';
}

function renderTestResult(box, res) {
  while (box.firstChild) box.removeChild(box.firstChild);
  box.hidden = false;
  box.className = 'test-result';

  if (!res?.ok || !res.data) {
    box.classList.add('is-error');
    box.textContent = res?.error || 'Lookup failed.';
    return;
  }

  const d = res.data;
  const rangeEl = document.createElement('div');
  rangeEl.className = 'test-range';
  rangeEl.textContent = d.formattedRange;
  box.appendChild(rangeEl);

  const metaEl = document.createElement('div');
  metaEl.className = 'test-meta';
  const tags = [
    d.grounded ? 'Web Search + Gemini' : 'AI Estimate',
    d.modelUsed,
    d.confidence ? `${d.confidence} confidence` : ''
  ].filter(Boolean);
  metaEl.textContent = tags.join(' · ');
  box.appendChild(metaEl);

  if (d.summary) {
    const sumEl = document.createElement('div');
    sumEl.textContent = d.summary;
    box.appendChild(sumEl);
  }

  if (Array.isArray(d.sources) && d.sources.length > 0) {
    const srcWrap = document.createElement('div');
    srcWrap.className = 'test-meta';
    srcWrap.style.marginTop = '5px';
    srcWrap.textContent = `Sources: ${d.sources.map((s) => s.title).join(', ')}`;
    box.appendChild(srcWrap);
  }
}

async function handleRunTestLookup() {
  const company = testCompany.value.trim();
  const title = testRole.value.trim();
  const location = testLocation.value.trim();

  if (!company || !title) {
    renderTestResult(testResultBox, { ok: false, error: 'Enter both company and role title.' });
    return;
  }

  await saveCurrentSettings();
  runTestLookupBtn.disabled = true;
  runTestLookupBtn.textContent = 'Searching web via Gemini…';

  const res = await sendMessage({
    type: MESSAGE_TYPES.ESTIMATE_SALARY,
    job: { company, title, location },
    priority: 'high',
    forceRefresh: true
  });

  renderTestResult(testResultBox, res);
  await refreshCacheStats();
  runTestLookupBtn.disabled = false;
  runTestLookupBtn.textContent = 'Test Salary Lookup';
}

async function init() {
  const res = await sendMessage({ type: MESSAGE_TYPES.GET_SETTINGS });
  const settings = { ...DEFAULT_SETTINGS, ...(res?.settings || {}) };
  const discovered = res?.discoveredModels;

  apiKeyInput.value = settings.apiKey || '';
  currencySelect.value = settings.currencyPreference || 'auto';
  webSearchToggle.checked = Boolean(settings.enableWebSearch);
  autoDetailToggle.checked = Boolean(settings.autoEstimateDetail);
  autoCardsToggle.checked = Boolean(settings.autoEstimateCards);

  populateModels(discovered?.models || [], settings.model || 'auto', discovered?.recommendedModel || '');

  if (settings.apiKey) {
    setStatusBadge('Key Saved', 'is-ok');
  } else {
    setStatusBadge('Not Connected', 'is-warn');
  }

  await refreshCacheStats();
}

toggleKeyBtn.addEventListener('click', () => {
  const isPwd = apiKeyInput.type === 'password';
  apiKeyInput.type = isPwd ? 'text' : 'password';
  toggleKeyBtn.textContent = isPwd ? 'Hide' : 'Show';
});

saveTestBtn.addEventListener('click', handleSaveAndTestKey);

for (const control of [modelSelect, currencySelect, webSearchToggle, autoDetailToggle, autoCardsToggle]) {
  control.addEventListener('change', () => {
    saveCurrentSettings();
  });
}

runTestLookupBtn.addEventListener('click', handleRunTestLookup);

clearCacheBtn.addEventListener('click', async () => {
  await sendMessage({ type: MESSAGE_TYPES.CLEAR_CACHE });
  await refreshCacheStats();
  setFeedback('Salary cache cleared.', 'is-ok');
});

init();
