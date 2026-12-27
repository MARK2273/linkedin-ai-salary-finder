const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const LIST_TIMEOUT_MS = 8000;
const PROBE_TIMEOUT_MS = 5000;
const GENERATE_TIMEOUT_MS = 12000;

const EXCLUDED_MODEL_PATTERNS = [
  /embedding/i,
  /imagen/i,
  /veo/i,
  /tts/i,
  /aqa/i,
  /audio/i,
  /image/i,
  /robotics/i,
  /computer-use/i,
  /nano-banana/i,
  /gemma/i,
  /lyria/i,
  /transcribe/i,
  /customtools/i,
  /omni/i
];

const PREFERRED_MODEL_ORDER = [
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3-flash-preview',
  'gemini-2.0-flash',
  'gemini-3.1-pro-preview',
  'gemini-2.5-pro'
];

// Session cache of discovered models keyed by a safe prefix/hash of apiKey
const discoveredModelCache = new Map();

export class GeminiApiError extends Error {
  constructor(message, code, status = 0, details = null) {
    super(message);
    this.name = 'GeminiApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function clearDiscoveredModelCache() {
  discoveredModelCache.clear();
}

export function stripModelPrefix(name) {
  return String(name || '').replace(/^models\//, '');
}

export function scoreModelId(modelId) {
  const id = stripModelPrefix(modelId).toLowerCase();
  for (let i = 0; i < PREFERRED_MODEL_ORDER.length; i += 1) {
    const target = PREFERRED_MODEL_ORDER[i];
    if (id === target) return 1000 - i * 10;
    if (id.startsWith(`${target}-`) && !id.includes('exp')) return 995 - i * 10;
  }

  let score = 500;
  const versionMatch = id.match(/gemini-(\d+(?:\.\d+)?)/);
  if (versionMatch) {
    score += parseFloat(versionMatch[1]) * 40;
  }
  if (id.includes('flash') && !id.includes('lite')) score += 60;
  else if (id.includes('flash-lite') || id.includes('lite')) score += 40;
  else if (id.includes('pro')) score += 20;

  if (id.includes('preview')) score -= 5;
  if (id.includes('exp')) score -= 25;
  if (id.includes('latest')) score += 5;
  return score;
}

export function isEligibleTextModel(modelObj) {
  if (!modelObj || !modelObj.name) return false;
  const id = stripModelPrefix(modelObj.name);
  if (!id.toLowerCase().includes('gemini')) return false;
  if (EXCLUDED_MODEL_PATTERNS.some((pattern) => pattern.test(id))) return false;
  const methods = modelObj.supportedGenerationMethods || [];
  return methods.includes('generateContent');
}

async function fetchWithTimeout(fetchFn, url, options, timeoutMs) {
  if (typeof AbortController === 'undefined' || !timeoutMs) {
    return fetchFn(url, options);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function listAvailableModels(apiKey, fetchFn = fetch) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new GeminiApiError('Google AI API key is required.', 'MISSING_API_KEY', 0);
  }

  let response;
  try {
    response = await fetchWithTimeout(
      fetchFn,
      `${GEMINI_API_BASE}/models?pageSize=100`,
      {
        method: 'GET',
        headers: {
          'x-goog-api-key': cleanKey
        }
      },
      LIST_TIMEOUT_MS
    );
  } catch (err) {
    const msg = err?.name === 'AbortError' ? 'Timed out connecting to Google AI API.' : err.message;
    throw new GeminiApiError(`Network error connecting to Google AI API: ${msg}`, 'NETWORK_ERROR', 0);
  }

  const payload = await safeJson(response);
  if (!response.ok) {
    throw mapHttpError(response.status, payload);
  }

  const rawModels = Array.isArray(payload?.models) ? payload.models : [];
  const models = rawModels
    .filter(isEligibleTextModel)
    .map((m) => ({
      id: stripModelPrefix(m.name),
      displayName: m.displayName || stripModelPrefix(m.name),
      description: m.description || '',
      score: scoreModelId(m.name)
    }))
    .sort((a, b) => b.score - a.score);

  const recommendedModel = models[0]?.id || null;
  const prev = discoveredModelCache.get(cleanKey);
  discoveredModelCache.set(cleanKey, {
    models,
    recommendedModel,
    workingModel: prev?.workingModel && models.some((m) => m.id === prev.workingModel) ? prev.workingModel : null,
    fetchedAt: Date.now()
  });

  return { models, recommendedModel };
}

export function hydrateDiscoveredModels(apiKey, storedInfo) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey || !storedInfo || !Array.isArray(storedInfo.models)) return;
  discoveredModelCache.set(cleanKey, {
    models: storedInfo.models,
    recommendedModel: storedInfo.recommendedModel || storedInfo.models[0]?.id || null,
    workingModel: storedInfo.workingModel || null,
    fetchedAt: Number(storedInfo.checkedAt || Date.now())
  });
}

export async function probeWorkingModel(apiKey, fetchFn = fetch) {
  const cleanKey = String(apiKey || '').trim();
  const { models, recommendedModel } = await listAvailableModels(cleanKey, fetchFn);
  const candidates = models.slice(0, 8).map((m) => m.id);

  // Probe top candidates in parallel so key verification completes in <= 5s
  const results = await Promise.all(
    candidates.map(async (candidateId) => {
      try {
        const resp = await fetchWithTimeout(
          fetchFn,
          `${GEMINI_API_BASE}/models/${encodeURIComponent(candidateId)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': cleanKey
            },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: 'Reply OK' }] }],
              generationConfig: { maxOutputTokens: 8, temperature: 0 }
            })
          },
          PROBE_TIMEOUT_MS
        );
        if (resp.ok) {
          return { candidateId, ok: true };
        }
        const errPayload = await safeJson(resp);
        const mapped = mapHttpError(resp.status, errPayload);
        return { candidateId, ok: false, err: mapped };
      } catch (err) {
        return { candidateId, ok: false, err };
      }
    })
  );

  const authFailure = results.find((r) => r.err instanceof GeminiApiError && r.err.code === 'AUTH_ERROR');
  if (authFailure) {
    throw authFailure.err;
  }

  const firstWorking = results.find((r) => r.ok);
  const workingModel = firstWorking?.candidateId || null;

  const cached = discoveredModelCache.get(cleanKey);
  if (cached && workingModel) {
    cached.workingModel = workingModel;
    cached.recommendedModel = workingModel;
  }

  return {
    models,
    recommendedModel: workingModel || recommendedModel,
    quotaVerified: Boolean(workingModel)
  };
}

export async function resolveTargetCandidates(apiKey, preferredModel = 'auto', fetchFn = fetch) {
  const cleanPreferred = stripModelPrefix(preferredModel || 'auto').trim();
  if (cleanPreferred && cleanPreferred !== 'auto') {
    return [cleanPreferred];
  }

  let cached = discoveredModelCache.get(apiKey);
  if (!cached || Date.now() - cached.fetchedAt >= 30 * 60 * 1000) {
    await listAvailableModels(apiKey, fetchFn);
    cached = discoveredModelCache.get(apiKey);
  }

  const ordered = [];
  if (cached?.workingModel) ordered.push(cached.workingModel);
  for (const m of cached?.models || []) {
    if (!ordered.includes(m.id)) ordered.push(m.id);
  }
  if (ordered.length === 0) ordered.push('gemini-2.5-flash-lite', 'gemini-2.5-flash');
  return ordered.slice(0, 10);
}

export function formatCompactSalaryAmount(amount, currency = 'USD') {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return '';
  const code = String(currency || 'USD').toUpperCase();

  if (code === 'INR') {
    if (num >= 10000000) {
      const cr = +(num / 10000000).toFixed(2);
      return `₹${cr}Cr`;
    }
    if (num >= 100000) {
      const lpa = +(num / 100000).toFixed(1);
      return `₹${lpa}L`;
    }
    return `₹${Math.round(num).toLocaleString('en-IN')}`;
  }

  const symbolMap = {
    USD: '$',
    EUR: '€',
    GBP: '£',
    CAD: 'CA$',
    AUD: 'A$',
    SGD: 'S$',
    AED: 'AED '
  };
  const sym = symbolMap[code] || `${code} `;

  if (num >= 1000000) {
    return `${sym}${+(num / 1000000).toFixed(2)}M`;
  }
  if (num >= 1000) {
    return `${sym}${Math.round(num / 1000)}k`;
  }
  return `${sym}${Math.round(num).toLocaleString('en-US')}`;
}

export function formatSalaryRange(minSalary, maxSalary, currency = 'USD', period = 'year') {
  const minStr = formatCompactSalaryAmount(minSalary, currency);
  const maxStr = formatCompactSalaryAmount(maxSalary, currency);
  const periodSuffix = period === 'month' ? '/ mo' : period === 'hour' ? '/ hr' : '/ yr';

  if (minStr && maxStr) {
    if (minStr === maxStr) return `${minStr} ${periodSuffix}`;
    return `${minStr} – ${maxStr} ${periodSuffix}`;
  }
  if (minStr) return `${minStr}+ ${periodSuffix}`;
  if (maxStr) return `Up to ${maxStr} ${periodSuffix}`;
  return 'Estimate unavailable';
}

export function buildSalaryPrompt(job = {}, currencyPreference = 'auto') {
  const {
    title = '',
    company = '',
    location = '',
    workplaceType = '',
    employmentType = '',
    experienceHints = '',
    descriptionSnippet = '',
    listedSalary = ''
  } = job;

  const currencyInstruction =
    currencyPreference && currencyPreference !== 'auto'
      ? `Report all compensation numbers in ${currencyPreference.toUpperCase()} per year (unless clearly hourly/monthly).`
      : 'Choose the standard local currency for the job location (e.g., INR for India using annual total numbers like 650000 and Lakhs like ₹6.5L – ₹11.5L / yr; USD for USA; GBP for UK; EUR for Eurozone).';

  const lines = [
    'Search the web for the current expected market salary / total compensation range for this specific role and company.',
    '',
    `Role Title: ${title || 'Unknown'}`,
    `Company: ${company || 'Unknown'}`,
    `Location: ${location || 'Not specified'}`,
    workplaceType ? `Workplace Type: ${workplaceType}` : null,
    employmentType ? `Employment Type: ${employmentType}` : null,
    experienceHints ? `Experience / Level Signals: ${experienceHints}` : null,
    listedSalary ? `Salary Already Shown on Posting: ${listedSalary}` : null,
    descriptionSnippet ? `Job Description Excerpt:\n${descriptionSnippet.slice(0, 1500)}` : null,
    '',
    currencyInstruction,
    'Use reliable web compensation benchmarks (such as AmbitionBox, Glassdoor, Levels.fyi, Payscale, Indeed, or company pay bands) for this company, job level, and city/country.',
    'Return ONLY a single valid JSON object (no markdown commentary outside the JSON) matching this exact schema:',
    '{',
    '  "minSalary": <number, annual numeric amount in chosen currency, e.g. 650000 or 120000>,',
    '  "maxSalary": <number, annual numeric amount in chosen currency, e.g. 1150000 or 160000>,',
    '  "medianSalary": <number, midpoint or typical median amount>,',
    '  "currency": <3-letter ISO currency code string, e.g. "INR" or "USD">,',
    '  "currencySymbol": <symbol string, e.g. "₹" or "$">,',
    '  "period": <"year" | "month" | "hour">,',
    '  "formattedRange": <concise formatted range string, e.g. "₹6.5L – ₹11.5L / yr" or "$120k – $160k / yr">,',
    '  "formattedMedian": <concise median string, e.g. "₹8.5L / yr">,',
    '  "experienceLevel": <concise inferred experience range or seniority, e.g. "2–5 yrs (Mid-level)">,',
    '  "confidence": <"high" | "medium" | "low">,',
    '  "summary": <1-2 crisp sentences citing typical compensation for this company, role, and location>,',
    '  "breakdown": <short note on base vs variable/bonus/equity if known, else "">,',
    '  "sourcesNote": <short comma-separated names of salary sites/reports found>',
    '}'
  ];

  return lines.filter((line) => line !== null).join('\n');
}

function extractBalancedJsonObject(text) {
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

function toFiniteNumber(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const cleaned = val.replace(/[,\s]/g, '');
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

export function parseSalaryJsonResponse(rawText) {
  const text = String(rawText || '').trim();
  if (!text) {
    throw new GeminiApiError('Gemini returned an empty response.', 'EMPTY_RESPONSE');
  }

  let parsed = null;
  const fencedMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [];
  if (fencedMatch?.[1]) candidates.push(fencedMatch[1].trim());
  candidates.push(text);
  const balanced = extractBalancedJsonObject(text);
  if (balanced) candidates.push(balanced);

  for (const candidate of candidates) {
    try {
      const obj = JSON.parse(candidate);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj;
        break;
      }
    } catch {
      // Try next extraction strategy
    }
  }

  if (!parsed) {
    throw new GeminiApiError('Could not parse structured salary JSON from Gemini output.', 'PARSE_ERROR', 0, {
      rawText: text.slice(0, 400)
    });
  }

  const currency = String(parsed.currency || 'USD').toUpperCase().slice(0, 6);
  const period = ['year', 'month', 'hour'].includes(String(parsed.period || '').toLowerCase())
    ? String(parsed.period).toLowerCase()
    : 'year';

  let minSalary = toFiniteNumber(parsed.minSalary);
  let maxSalary = toFiniteNumber(parsed.maxSalary);
  let medianSalary = toFiniteNumber(parsed.medianSalary);

  if (minSalary !== null && maxSalary !== null && minSalary > maxSalary) {
    [minSalary, maxSalary] = [maxSalary, minSalary];
  }
  if (medianSalary === null && minSalary !== null && maxSalary !== null) {
    medianSalary = Math.round((minSalary + maxSalary) / 2);
  }

  // Always normalize INR >= 1 Lakh into clean Lakh/Crore notation (e.g. ₹6.5L – ₹11.5L / yr)
  let formattedRange =
    currency === 'INR' && (minSalary >= 100000 || maxSalary >= 100000)
      ? formatSalaryRange(minSalary, maxSalary, currency, period)
      : String(parsed.formattedRange || '').trim() || formatSalaryRange(minSalary, maxSalary, currency, period);
  const formattedMedian =
    currency === 'INR' && medianSalary >= 100000
      ? `${formatCompactSalaryAmount(medianSalary, currency)} ${period === 'month' ? '/ mo' : period === 'hour' ? '/ hr' : '/ yr'}`
      : String(parsed.formattedMedian || '').trim() ||
        (medianSalary
          ? `${formatCompactSalaryAmount(medianSalary, currency)} ${period === 'month' ? '/ mo' : period === 'hour' ? '/ hr' : '/ yr'}`
          : '');

  const rawConfidence = String(parsed.confidence || 'medium').toLowerCase();
  const confidence = ['high', 'medium', 'low'].includes(rawConfidence) ? rawConfidence : 'medium';

  return {
    minSalary,
    maxSalary,
    medianSalary,
    currency,
    currencySymbol: String(parsed.currencySymbol || '').trim() || (currency === 'INR' ? '₹' : '$'),
    period,
    formattedRange,
    formattedMedian,
    experienceLevel: String(parsed.experienceLevel || '').trim(),
    confidence,
    summary: String(parsed.summary || '').trim(),
    breakdown: String(parsed.breakdown || '').trim(),
    sourcesNote: String(parsed.sourcesNote || '').trim()
  };
}

export function extractGroundingDetails(candidate) {
  const gm = candidate?.groundingMetadata;
  if (!gm || typeof gm !== 'object') {
    return { grounded: false, sources: [], searchQueries: [] };
  }

  const seenUrls = new Set();
  const sources = [];
  for (const chunk of gm.groundingChunks || []) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title;
    if (!uri || seenUrls.has(uri)) continue;
    seenUrls.add(uri);
    let label = String(title || '').trim();
    if (!label) {
      try {
        label = new URL(uri).hostname.replace(/^www\./, '');
      } catch {
        label = 'Web Source';
      }
    }
    sources.push({ title: label, url: uri });
  }

  const searchQueries = Array.isArray(gm.webSearchQueries)
    ? gm.webSearchQueries.filter((q) => typeof q === 'string' && q.trim())
    : [];

  return {
    grounded: sources.length > 0 || searchQueries.length > 0,
    sources: sources.slice(0, 5),
    searchQueries: searchQueries.slice(0, 4)
  };
}

async function safeJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function mapHttpError(status, payload) {
  const apiMessage = payload?.error?.message || `HTTP ${status}`;
  if (status === 401 || status === 403 || /api key/i.test(apiMessage)) {
    return new GeminiApiError(apiMessage, 'AUTH_ERROR', status, payload);
  }
  if (status === 429 || /quota|rate limit|resource exhausted/i.test(apiMessage)) {
    return new GeminiApiError(apiMessage, 'RATE_LIMIT', status, payload);
  }
  if (status === 404) {
    return new GeminiApiError(apiMessage, 'MODEL_NOT_FOUND', status, payload);
  }
  return new GeminiApiError(apiMessage, 'API_ERROR', status, payload);
}

async function callGenerateContent({ apiKey, model, prompt, useGoogleSearch, fetchFn }) {
  const body = {
    systemInstruction: {
      parts: [
        {
          text: 'You are an expert global tech & corporate compensation researcher. Always ground estimates in live web search data when search tools are available, and return crisp, accurate JSON.'
        }
      ]
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: prompt }]
      }
    ],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 2048
    }
  };

  if (useGoogleSearch) {
    body.tools = [{ google_search: {} }];
  }

  let response;
  try {
    response = await fetchWithTimeout(
      fetchFn,
      `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(body)
      },
      GENERATE_TIMEOUT_MS
    );
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new GeminiApiError(`Timed out waiting for ${model}`, 'TIMEOUT', 0);
    }
    throw new GeminiApiError(`Network error calling Gemini API: ${err.message}`, 'NETWORK_ERROR', 0);
  }

  const payload = await safeJson(response);
  if (!response.ok) {
    throw mapHttpError(response.status, payload);
  }

  return payload;
}

async function executeOnSingleModel({ apiKey, model, prompt, enableWebSearch, fetchFn }) {
  let payload = null;
  let usedWebSearch = Boolean(enableWebSearch);
  let groundingFallbackReason = '';

  try {
    payload = await callGenerateContent({
      apiKey,
      model,
      prompt,
      useGoogleSearch: usedWebSearch,
      fetchFn
    });
  } catch (err) {
    if (
      usedWebSearch &&
      err.code === 'API_ERROR' &&
      /google_search|search|tool|grounding/i.test(err.message)
    ) {
      usedWebSearch = false;
      groundingFallbackReason = err.message;
      payload = await callGenerateContent({
        apiKey,
        model,
        prompt,
        useGoogleSearch: false,
        fetchFn
      });
    } else {
      throw err;
    }
  }

  return { payload, groundingFallbackReason };
}

export async function estimateSalaryWithGemini({
  apiKey,
  model = 'auto',
  enableWebSearch = true,
  currencyPreference = 'auto',
  job,
  fetchFn = fetch
}) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new GeminiApiError('Google AI API key is not configured.', 'MISSING_API_KEY', 0);
  }

  let candidates = await resolveTargetCandidates(cleanKey, model, fetchFn);
  const prompt = buildSalaryPrompt(job, currencyPreference);

  let activeModel = candidates[0];
  let payload = null;
  let groundingFallbackReason = '';
  let lastError = null;

  for (let i = 0; i < candidates.length; i += 1) {
    activeModel = candidates[i];
    try {
      const result = await executeOnSingleModel({
        apiKey: cleanKey,
        model: activeModel,
        prompt,
        enableWebSearch,
        fetchFn
      });
      payload = result.payload;
      groundingFallbackReason = result.groundingFallbackReason;
      break;
    } catch (err) {
      lastError = err;
      if (err.code === 'AUTH_ERROR' || err.code === 'NETWORK_ERROR') {
        throw err;
      }
      // If explicit custom model returned 404, fall back to live model discovery once
      if (err.code === 'MODEL_NOT_FOUND' && candidates.length === 1) {
        discoveredModelCache.delete(cleanKey);
        const autoCandidates = await resolveTargetCandidates(cleanKey, 'auto', fetchFn);
        const nextAuto = autoCandidates.filter((id) => id !== activeModel);
        if (nextAuto.length > 0) {
          candidates = candidates.concat(nextAuto);
          continue;
        }
      }
      // In auto mode, fail over across discovered models if one has 0 quota (429), 404, or timed out
      if ((err.code === 'RATE_LIMIT' || err.code === 'MODEL_NOT_FOUND' || err.code === 'TIMEOUT') && i < candidates.length - 1) {
        continue;
      }
      throw err;
    }
  }

  if (!payload && lastError) {
    throw lastError;
  }

  // Remember the model that actually succeeded for this key so subsequent calls go straight to it
  const cachedEntry = discoveredModelCache.get(cleanKey);
  if (cachedEntry && activeModel) {
    cachedEntry.workingModel = activeModel;
    cachedEntry.recommendedModel = activeModel;
  }

  const candidate = payload?.candidates?.[0];
  if (!candidate) {
    const blockReason = payload?.promptFeedback?.blockReason;
    throw new GeminiApiError(
      blockReason ? `Request blocked: ${blockReason}` : 'Gemini returned no candidate responses.',
      'EMPTY_RESPONSE',
      0,
      payload
    );
  }

  const textParts = (candidate.content?.parts || [])
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .filter(Boolean);
  const rawText = textParts.join('\n').trim();

  const estimate = parseSalaryJsonResponse(rawText);
  const grounding = extractGroundingDetails(candidate);

  return {
    ...estimate,
    modelUsed: activeModel,
    grounded: grounding.grounded,
    webSearchRequested: Boolean(enableWebSearch),
    groundingFallbackReason,
    sources: grounding.sources,
    searchQueries: grounding.searchQueries,
    fetchedAt: Date.now()
  };
}
