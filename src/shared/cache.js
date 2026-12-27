import { CACHE_TTL_MS, MAX_CACHE_ENTRIES } from './constants-esm.js';

export function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractExperienceBucket(text) {
  const raw = String(text || '').toLowerCase();
  if (!raw) return '';
  const yrMatch = raw.match(/(\d{1,2})\s*(?:\+|to|-|–)?\s*(\d{1,2})?\s*(?:years?|yrs?)\b/);
  if (yrMatch) {
    const minYrs = parseInt(yrMatch[1], 10);
    if (minYrs <= 2) return 'exp:0-2';
    if (minYrs <= 5) return 'exp:3-5';
    if (minYrs <= 9) return 'exp:6-9';
    return 'exp:10+';
  }
  if (/\b(intern|internship|fresher|entry[- ]level|graduate)\b/.test(raw)) return 'exp:entry';
  if (/\b(principal|staff|director|vp|head of|architect)\b/.test(raw)) return 'exp:lead';
  if (/\b(senior|sr\.?|lead)\b/.test(raw)) return 'exp:senior';
  return '';
}

export function buildJobCacheKeys({
  title = '',
  company = '',
  location = '',
  currencyPreference = 'auto',
  experienceHints = ''
} = {}) {
  const normTitle = normalizeText(title);
  const normCompany = normalizeText(company);
  const normLocation = normalizeText(location);
  const normCurrency = normalizeText(currencyPreference || 'auto');
  const expBucket = extractExperienceBucket(`${title} ${experienceHints}`);

  const baseKey = [normCompany, normTitle, normLocation, normCurrency].join('||');
  const exactKey = expBucket ? `${baseKey}||${expBucket}` : baseKey;

  // Fallback city-level -> country-level key if needed
  const locParts = normLocation.split(',').map((s) => s.trim()).filter(Boolean);
  const countryOnly = locParts.length > 1 ? locParts[locParts.length - 1] : normLocation;
  const broadKey = [normCompany, normTitle, countryOnly, normCurrency].join('||');

  return { exactKey, baseKey, broadKey };
}

export function pruneExpiredEntries(cacheMap, now = Date.now(), ttlMs = CACHE_TTL_MS) {
  const cleaned = {};
  if (!cacheMap || typeof cacheMap !== 'object') return cleaned;

  for (const [key, entry] of Object.entries(cacheMap)) {
    if (!entry || typeof entry !== 'object') continue;
    const ts = Number(entry.updatedAt || 0);
    if (ts > 0 && now - ts <= ttlMs) {
      cleaned[key] = entry;
    }
  }
  return cleaned;
}

export function getCachedSalary(
  cacheMap,
  keyInfo,
  now = Date.now(),
  ttlMs = CACHE_TTL_MS,
  { allowStale = false, allowBroad = false } = {}
) {
  if (!cacheMap || typeof cacheMap !== 'object' || !keyInfo) return null;

  const candidates = [keyInfo.exactKey, keyInfo.baseKey, allowBroad ? keyInfo.broadKey : null].filter(Boolean);
  for (const key of candidates) {
    const entry = cacheMap[key];
    if (!entry || typeof entry !== 'object' || !entry.data) continue;
    const ts = Number(entry.updatedAt || 0);
    if (allowStale || (ts > 0 && now - ts <= ttlMs)) {
      return { key, entry, isStale: !(ts > 0 && now - ts <= ttlMs) };
    }
  }
  return null;
}

export function setCachedSalary(
  cacheMap,
  keyInfo,
  data,
  now = Date.now(),
  ttlMs = CACHE_TTL_MS,
  maxEntries = MAX_CACHE_ENTRIES
) {
  const next = pruneExpiredEntries(cacheMap, now, ttlMs);
  const record = {
    data,
    updatedAt: now,
    lastAccessedAt: now
  };

  if (keyInfo?.exactKey) {
    next[keyInfo.exactKey] = record;
  }
  if (keyInfo?.baseKey && keyInfo.baseKey !== keyInfo.exactKey) {
    next[keyInfo.baseKey] = record;
  }
  if (keyInfo?.broadKey && keyInfo.broadKey !== keyInfo.exactKey && keyInfo.broadKey !== keyInfo.baseKey && !next[keyInfo.broadKey]) {
    next[keyInfo.broadKey] = record;
  }

  const keys = Object.keys(next);
  if (keys.length > maxEntries) {
    keys.sort((a, b) => (next[a].lastAccessedAt || next[a].updatedAt || 0) - (next[b].lastAccessedAt || next[b].updatedAt || 0));
    const removeCount = keys.length - maxEntries;
    for (let i = 0; i < removeCount; i += 1) {
      delete next[keys[i]];
    }
  }

  return next;
}
