import {
  STORAGE_KEYS,
  DEFAULT_SETTINGS,
  MESSAGE_TYPES,
  CACHE_TTL_MS,
  MAX_CACHE_ENTRIES
} from '../shared/constants-esm.js';
import { buildJobCacheKeys, getCachedSalary, setCachedSalary, pruneExpiredEntries } from '../shared/cache.js';
import {
  listAvailableModels,
  probeWorkingModel,
  hydrateDiscoveredModels,
  estimateSalaryWithGemini,
  GeminiApiError
} from '../shared/gemini-client.js';

const inFlightRequests = new Map();
const cardQueue = [];
let cardQueueRunning = false;
let lastCardRequestAt = 0;
let rateLimitedUntil = 0;
let cacheWriteLock = Promise.resolve();

const CARD_QUEUE_GAP_MS = 1200;

async function getSettings() {
  const stored = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  return {
    ...DEFAULT_SETTINGS,
    ...(stored?.[STORAGE_KEYS.SETTINGS] || {})
  };
}

async function saveSettings(partial) {
  const current = await getSettings();
  const next = {
    ...current,
    ...(partial || {})
  };
  if (typeof next.apiKey === 'string') {
    next.apiKey = next.apiKey.trim();
  }
  if (next.apiKey !== current.apiKey) {
    rateLimitedUntil = 0;
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

async function readCacheMap() {
  const stored = await chrome.storage.local.get(STORAGE_KEYS.CACHE);
  return stored?.[STORAGE_KEYS.CACHE] || {};
}

function writeCacheEntrySerialized(keyInfo, data) {
  cacheWriteLock = cacheWriteLock
    .then(async () => {
      const current = await readCacheMap();
      const updated = setCachedSalary(current, keyInfo, data, Date.now(), CACHE_TTL_MS, MAX_CACHE_ENTRIES);
      await chrome.storage.local.set({ [STORAGE_KEYS.CACHE]: updated });
    })
    .catch(() => {});
  return cacheWriteLock;
}

function serializeError(err) {
  if (err instanceof GeminiApiError) {
    return {
      ok: false,
      errorCode: err.code,
      error: err.message,
      status: err.status
    };
  }
  return {
    ok: false,
    errorCode: 'UNKNOWN_ERROR',
    error: err?.message || 'Unexpected extension error.'
  };
}

async function executeEstimate(job, settings, forceRefresh = false) {
  const keyInfo = buildJobCacheKeys({
    title: job.title,
    company: job.company,
    location: job.location,
    currencyPreference: settings.currencyPreference,
    experienceHints: job.experienceHints || job.descriptionSnippet || ''
  });

  if (!forceRefresh) {
    const cacheMap = await readCacheMap();
    const hit = getCachedSalary(cacheMap, keyInfo, Date.now(), CACHE_TTL_MS);
    if (hit) {
      return { ok: true, cached: true, data: hit.entry.data };
    }
  }

  if (!settings.apiKey) {
    return {
      ok: false,
      errorCode: 'MISSING_API_KEY',
      error: 'Connect your Google AI (Gemini) API key to estimate salaries.'
    };
  }

  if (Date.now() < rateLimitedUntil) {
    const cacheMap = await readCacheMap();
    const fallbackHit = getCachedSalary(cacheMap, keyInfo, Date.now(), CACHE_TTL_MS, {
      allowStale: true,
      allowBroad: true
    });
    if (fallbackHit) {
      return {
        ok: true,
        cached: true,
        staleFallback: true,
        fallbackReason: 'Showing cached salary while API rate limit resets.',
        data: fallbackHit.entry.data
      };
    }
    const waitSec = Math.ceil((rateLimitedUntil - Date.now()) / 1000);
    return {
      ok: false,
      errorCode: 'RATE_LIMIT',
      error: `Rate limit cooldown (${waitSec}s remaining). Click Retry shortly.`
    };
  }

  const dedupeKey = `${keyInfo.exactKey}::${settings.model}::${settings.enableWebSearch ? 1 : 0}`;
  if (!forceRefresh && inFlightRequests.has(dedupeKey)) {
    return inFlightRequests.get(dedupeKey);
  }

  const promise = (async () => {
    try {
      const storedModels = await chrome.storage.local.get(STORAGE_KEYS.DISCOVERED_MODELS);
      if (storedModels?.[STORAGE_KEYS.DISCOVERED_MODELS]) {
        hydrateDiscoveredModels(settings.apiKey, storedModels[STORAGE_KEYS.DISCOVERED_MODELS]);
      }

      const result = await estimateSalaryWithGemini({
        apiKey: settings.apiKey,
        model: settings.model,
        enableWebSearch: settings.enableWebSearch,
        currencyPreference: settings.currencyPreference,
        job
      });

      // Persist the model that succeeded across MV3 service-worker restarts
      if (settings.model === 'auto' && result.modelUsed) {
        const currentStored = storedModels?.[STORAGE_KEYS.DISCOVERED_MODELS] || {};
        if (currentStored.workingModel !== result.modelUsed) {
          await chrome.storage.local.set({
            [STORAGE_KEYS.DISCOVERED_MODELS]: {
              ...currentStored,
              workingModel: result.modelUsed,
              recommendedModel: result.modelUsed,
              checkedAt: Date.now()
            }
          });
        }
      }

      await writeCacheEntrySerialized(keyInfo, result);
      return { ok: true, cached: false, data: result };
    } catch (err) {
      if (err?.code === 'RATE_LIMIT') {
        rateLimitedUntil = Date.now() + 20000;
      }
      // If the live API fails (429 / timeout / network), still serve any matching cached salary
      const cacheMap = await readCacheMap();
      const fallbackHit = getCachedSalary(cacheMap, keyInfo, Date.now(), CACHE_TTL_MS, {
        allowStale: true,
        allowBroad: true
      });
      if (fallbackHit) {
        return {
          ok: true,
          cached: true,
          staleFallback: true,
          fallbackReason: err?.message || 'Live API unavailable — showing cached salary.',
          data: fallbackHit.entry.data
        };
      }
      return serializeError(err);
    } finally {
      inFlightRequests.delete(dedupeKey);
    }
  })();

  inFlightRequests.set(dedupeKey, promise);
  return promise;
}

function enqueueCardEstimate(job, settings) {
  return new Promise((resolve) => {
    cardQueue.push({ job, settings, resolve });
    drainCardQueue();
  });
}

async function drainCardQueue() {
  if (cardQueueRunning) return;
  cardQueueRunning = true;

  try {
    while (cardQueue.length > 0) {
      const item = cardQueue.shift();
      if (!item) continue;

      // Refresh settings in case user changed API key while queue had pending cards
      const freshSettings = await getSettings();
      if (!freshSettings.apiKey || !freshSettings.autoEstimateCards) {
        item.resolve({
          ok: false,
          errorCode: !freshSettings.apiKey ? 'MISSING_API_KEY' : 'DISABLED',
          error: !freshSettings.apiKey ? 'API key missing.' : 'Auto-estimate cards disabled.'
        });
        continue;
      }

      if (Date.now() < rateLimitedUntil) {
        item.resolve({
          ok: false,
          errorCode: 'RATE_LIMIT',
          error: 'Rate limit pause active.'
        });
        continue;
      }

      // Check cache again before waiting for throttle gap
      const keyInfo = buildJobCacheKeys({
        title: item.job.title,
        company: item.job.company,
        location: item.job.location,
        currencyPreference: freshSettings.currencyPreference,
        experienceHints: item.job.experienceHints || ''
      });
      const cacheMap = await readCacheMap();
      const hit = getCachedSalary(cacheMap, keyInfo, Date.now(), CACHE_TTL_MS);
      if (hit) {
        item.resolve({ ok: true, cached: true, data: hit.entry.data });
        continue;
      }

      const elapsed = Date.now() - lastCardRequestAt;
      if (elapsed < CARD_QUEUE_GAP_MS) {
        await new Promise((r) => setTimeout(r, CARD_QUEUE_GAP_MS - elapsed));
      }

      lastCardRequestAt = Date.now();
      const res = await executeEstimate(item.job, freshSettings, false);
      item.resolve(res);
    }
  } finally {
    cardQueueRunning = false;
  }
}

async function handleMessage(message) {
  const type = message?.type;

  switch (type) {
    case MESSAGE_TYPES.GET_SETTINGS: {
      const settings = await getSettings();
      const storedModels = await chrome.storage.local.get(STORAGE_KEYS.DISCOVERED_MODELS);
      return {
        ok: true,
        settings,
        discoveredModels: storedModels?.[STORAGE_KEYS.DISCOVERED_MODELS] || null
      };
    }

    case MESSAGE_TYPES.SAVE_SETTINGS: {
      const next = await saveSettings(message.settings);
      return { ok: true, settings: next };
    }

    case MESSAGE_TYPES.TEST_API_KEY: {
      const apiKey = String(message.apiKey || '').trim();
      try {
        const result = await probeWorkingModel(apiKey);
        await chrome.storage.local.set({
          [STORAGE_KEYS.DISCOVERED_MODELS]: {
            models: result.models,
            recommendedModel: result.recommendedModel,
            workingModel: result.quotaVerified ? result.recommendedModel : null,
            quotaVerified: result.quotaVerified,
            checkedAt: Date.now()
          }
        });
        return {
          ok: true,
          models: result.models,
          recommendedModel: result.recommendedModel,
          quotaVerified: result.quotaVerified
        };
      } catch (err) {
        return serializeError(err);
      }
    }

    case MESSAGE_TYPES.LIST_MODELS: {
      const settings = await getSettings();
      const apiKey = String(message.apiKey || settings.apiKey || '').trim();
      try {
        const result = await listAvailableModels(apiKey);
        await chrome.storage.local.set({
          [STORAGE_KEYS.DISCOVERED_MODELS]: {
            models: result.models,
            recommendedModel: result.recommendedModel,
            checkedAt: Date.now()
          }
        });
        return { ok: true, ...result };
      } catch (err) {
        return serializeError(err);
      }
    }

    case MESSAGE_TYPES.GET_CACHED_SALARY: {
      const settings = await getSettings();
      const job = message.job || {};
      const keyInfo = buildJobCacheKeys({
        title: job.title,
        company: job.company,
        location: job.location,
        currencyPreference: settings.currencyPreference,
        experienceHints: job.experienceHints || job.descriptionSnippet || ''
      });
      const cacheMap = await readCacheMap();
      const hit = getCachedSalary(cacheMap, keyInfo, Date.now(), CACHE_TTL_MS);
      if (hit) {
        return { ok: true, cached: true, data: hit.entry.data };
      }
      return { ok: true, cached: false, data: null };
    }

    case MESSAGE_TYPES.ESTIMATE_SALARY: {
      const settings = await getSettings();
      const job = message.job || {};
      if (!job.title || !job.company) {
        return {
          ok: false,
          errorCode: 'INVALID_JOB',
          error: 'Could not extract job title and company from page.'
        };
      }
      if (message.priority === 'normal' && !message.forceRefresh) {
        return enqueueCardEstimate(job, settings);
      }
      return executeEstimate(job, settings, Boolean(message.forceRefresh));
    }

    case MESSAGE_TYPES.GET_CACHE_STATS: {
      const cacheMap = pruneExpiredEntries(await readCacheMap(), Date.now(), CACHE_TTL_MS);
      return {
        ok: true,
        count: Object.keys(cacheMap).length
      };
    }

    case MESSAGE_TYPES.CLEAR_CACHE: {
      await chrome.storage.local.set({ [STORAGE_KEYS.CACHE]: {} });
      return { ok: true };
    }

    case MESSAGE_TYPES.OPEN_SETUP: {
      await chrome.runtime.openOptionsPage();
      return { ok: true };
    }

    default:
      return { ok: false, error: `Unknown message type: ${type}` };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message)
    .then(sendResponse)
    .catch((err) => sendResponse(serializeError(err)));
  return true;
});

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  if (!existing?.[STORAGE_KEYS.SETTINGS]) {
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: DEFAULT_SETTINGS });
  }
});
