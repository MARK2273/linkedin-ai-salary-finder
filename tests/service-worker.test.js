import test from 'node:test';
import assert from 'node:assert/strict';
import { MESSAGE_TYPES } from '../src/shared/constants-esm.js';

test('service-worker message handlers manage settings, deduplicate requests, and cache results', async () => {
  const storageData = {};
  const listeners = [];
  let optionsOpened = 0;

  globalThis.chrome = {
    storage: {
      local: {
        async get(key) {
          if (typeof key === 'string') return { [key]: storageData[key] };
          return { ...storageData };
        },
        async set(obj) {
          Object.assign(storageData, obj);
        }
      }
    },
    runtime: {
      onMessage: {
        addListener(fn) {
          listeners.push(fn);
        }
      },
      onInstalled: {
        addListener() {}
      },
      async openOptionsPage() {
        optionsOpened += 1;
      }
    }
  };

  let modelListCalls = 0;
  let generateCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/models?')) {
      modelListCalls += 1;
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }]
          };
        }
      };
    }
    generateCalls += 1;
    await new Promise((r) => setTimeout(r, 30));
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      minSalary: 700000,
                      maxSalary: 1100000,
                      currency: 'INR',
                      formattedRange: '₹7.0L – ₹11.0L / yr',
                      confidence: 'high',
                      summary: 'Verified Accenture salary range.'
                    })
                  }
                ]
              },
              groundingMetadata: {
                groundingChunks: [{ web: { uri: 'https://www.ambitionbox.com', title: 'AmbitionBox' } }]
              }
            }
          ]
        };
      }
    };
  };

  try {
    await import('../src/background/service-worker.js');
    assert.equal(listeners.length, 1);
    const dispatch = (msg) =>
      new Promise((resolve) => {
        listeners[0](msg, {}, resolve);
      });

    const initial = await dispatch({ type: MESSAGE_TYPES.GET_SETTINGS });
    assert.equal(initial.ok, true);
    assert.equal(initial.settings.model, 'auto');

    const missing = await dispatch({
      type: MESSAGE_TYPES.ESTIMATE_SALARY,
      job: { title: 'Custom Software Engineer', company: 'Accenture in India', location: 'Noida' },
      priority: 'high'
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.errorCode, 'MISSING_API_KEY');

    const testKeyRes = await dispatch({ type: MESSAGE_TYPES.TEST_API_KEY, apiKey: 'AIzaTest999' });
    assert.equal(testKeyRes.ok, true);
    assert.equal(testKeyRes.quotaVerified, true);
    assert.equal(testKeyRes.recommendedModel, 'gemini-3.8-flash');

    await dispatch({ type: MESSAGE_TYPES.SAVE_SETTINGS, settings: { apiKey: 'AIzaTest999' } });

    const callsBeforeEstimate = generateCalls;
    const job = { title: 'Custom Software Engineer', company: 'Accenture in India', location: 'Noida' };
    // Concurrent duplicate requests should deduplicate into 1 generateContent fetch call
    const [r1, r2] = await Promise.all([
      dispatch({ type: MESSAGE_TYPES.ESTIMATE_SALARY, job, priority: 'high' }),
      dispatch({ type: MESSAGE_TYPES.ESTIMATE_SALARY, job, priority: 'high' })
    ]);

    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r1.data.formattedRange, '₹7L – ₹11L / yr');
    assert.equal(modelListCalls, 1);
    assert.equal(generateCalls - callsBeforeEstimate, 1);

    const cached = await dispatch({ type: MESSAGE_TYPES.GET_CACHED_SALARY, job });
    assert.equal(cached.ok, true);
    assert.equal(cached.cached, true);
    assert.equal(cached.data.formattedRange, '₹7L – ₹11L / yr');

    const stats = await dispatch({ type: MESSAGE_TYPES.GET_CACHE_STATS });
    assert.ok(stats.count >= 1);

    // If live API fails with 429 on forceRefresh, still serve cached salary as staleFallback
    globalThis.fetch = async () => ({
      ok: false,
      status: 429,
      async json() {
        return { error: { message: 'Quota exceeded' } };
      }
    });
    const fallbackRes = await dispatch({
      type: MESSAGE_TYPES.ESTIMATE_SALARY,
      job,
      priority: 'high',
      forceRefresh: true
    });
    assert.equal(fallbackRes.ok, true);
    assert.equal(fallbackRes.cached, true);
    assert.equal(fallbackRes.staleFallback, true);
    assert.equal(fallbackRes.data.formattedRange, '₹7L – ₹11L / yr');

    await dispatch({ type: MESSAGE_TYPES.CLEAR_CACHE });
    const statsAfter = await dispatch({ type: MESSAGE_TYPES.GET_CACHE_STATS });
    assert.equal(statsAfter.count, 0);

    await dispatch({ type: MESSAGE_TYPES.OPEN_SETUP });
    assert.equal(optionsOpened, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});
