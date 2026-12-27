import test from 'node:test';
import assert from 'node:assert/strict';
import {
  listAvailableModels,
  estimateSalaryWithGemini,
  parseSalaryJsonResponse,
  extractGroundingDetails,
  formatSalaryRange,
  clearDiscoveredModelCache,
  GeminiApiError
} from '../src/shared/gemini-client.js';

test('formatSalaryRange formats INR Lakhs/Crores and USD cleanly', () => {
  assert.equal(formatSalaryRange(650000, 1150000, 'INR', 'year'), '₹6.5L – ₹11.5L / yr');
  assert.equal(formatSalaryRange(12000000, 15000000, 'INR', 'year'), '₹1.2Cr – ₹1.5Cr / yr');
  assert.equal(formatSalaryRange(120000, 155000, 'USD', 'year'), '$120k – $155k / yr');
});

test('parseSalaryJsonResponse parses fenced markdown, raw JSON, and prose-wrapped JSON', () => {
  const fenced = '```json\n{"minSalary": 650000, "maxSalary": 1150000, "currency": "INR", "period": "year", "confidence": "HIGH", "summary": "Typical pay at Accenture."}\n```';
  const r1 = parseSalaryJsonResponse(fenced);
  assert.equal(r1.minSalary, 650000);
  assert.equal(r1.maxSalary, 1150000);
  assert.equal(r1.medianSalary, 900000);
  assert.equal(r1.formattedRange, '₹6.5L – ₹11.5L / yr');
  assert.equal(r1.confidence, 'high');

  const prose = 'Here is what I found on the web:\n{"minSalary": "900000", "maxSalary": "700000", "currency": "INR", "summary": "Swapped range test"}\nHope this helps!';
  const r2 = parseSalaryJsonResponse(prose);
  assert.equal(r2.minSalary, 700000);
  assert.equal(r2.maxSalary, 900000);

  // Raw INR formatted strings >= 1 Lakh normalize cleanly into Lakh notation
  const rawInr = JSON.stringify({
    minSalary: 400000,
    maxSalary: 1400000,
    currency: 'INR',
    formattedRange: '₹400,000 - ₹1,400,000 per year',
    summary: 'Wipro band.'
  });
  const r3 = parseSalaryJsonResponse(rawInr);
  assert.equal(r3.formattedRange, '₹4L – ₹14L / yr');
});

test('estimateSalaryWithGemini automatically fails over on 429 RATE_LIMIT in auto mode and caches working model', async () => {
  clearDiscoveredModelCache();
  const attempted = [];
  const mockFetch = async (url) => {
    if (String(url).includes('/models?')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            models: [
              { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] }
            ]
          };
        }
      };
    }
    attempted.push(String(url));
    if (String(url).includes('gemini-3.8-flash')) {
      return {
        ok: false,
        status: 429,
        async json() {
          return { error: { message: 'Quota exceeded for gemini-3.8-flash' } };
        }
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [{ text: '{"minSalary":600000,"maxSalary":1100000,"currency":"INR","summary":"OK"}' }]
              }
            }
          ]
        };
      }
    };
  };

  const first = await estimateSalaryWithGemini({
    apiKey: 'free-key',
    model: 'auto',
    job: { title: 'Custom Software Engineer', company: 'Accenture in India', location: 'Noida' },
    fetchFn: mockFetch
  });
  assert.equal(first.modelUsed, 'gemini-2.5-flash-lite');
  assert.equal(first.formattedRange, '₹6L – ₹11L / yr');

  // Second call should go directly to cached working model without re-hitting 429 on 3.8-flash
  const second = await estimateSalaryWithGemini({
    apiKey: 'free-key',
    model: 'auto',
    job: { title: 'SOLUTION ARCHITECT L1', company: 'Wipro', location: 'Bengaluru' },
    fetchFn: mockFetch
  });
  assert.equal(second.modelUsed, 'gemini-2.5-flash-lite');
  assert.equal(attempted.length, 3); // 2 attempts on first call + 1 direct hit on second call
});

test('extractGroundingDetails extracts deduplicated web citations and queries', () => {
  const details = extractGroundingDetails({
    groundingMetadata: {
      webSearchQueries: ['Accenture Custom Software Engineer Noida salary'],
      groundingChunks: [
        { web: { uri: 'https://www.ambitionbox.com/salaries/accenture', title: 'AmbitionBox' } },
        { web: { uri: 'https://www.ambitionbox.com/salaries/accenture', title: 'AmbitionBox Duplicate' } },
        { web: { uri: 'https://www.glassdoor.co.in/Salary/Accenture', title: 'Glassdoor' } }
      ]
    }
  });

  assert.equal(details.grounded, true);
  assert.equal(details.sources.length, 2);
  assert.equal(details.sources[0].title, 'AmbitionBox');
  assert.equal(details.searchQueries[0], 'Accenture Custom Software Engineer Noida salary');
});

test('listAvailableModels filters non-text models and picks highest ranked Flash model', async () => {
  clearDiscoveredModelCache();
  let capturedHeaders = null;
  const mockFetch = async (_url, opts) => {
    capturedHeaders = opts.headers;
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          models: [
            { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
            { name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-3.1-flash-lite-image', supportedGenerationMethods: ['generateContent'] }
          ]
        };
      }
    };
  };

  const res = await listAvailableModels('test-key-123', mockFetch);
  assert.equal(capturedHeaders['x-goog-api-key'], 'test-key-123');
  assert.equal(res.recommendedModel, 'gemini-3.8-flash');
  assert.deepEqual(
    res.models.map((m) => m.id),
    ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-2.5-pro']
  );
});

test('estimateSalaryWithGemini sends google_search tool, parses response, and handles 404 model recovery', async () => {
  clearDiscoveredModelCache();
  const calls = [];
  const mockFetch = async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes('/models?')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            models: [
              { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }
            ]
          };
        }
      };
    }

    if (url.includes('deprecated-model:generateContent')) {
      return {
        ok: false,
        status: 404,
        async json() {
          return { error: { message: 'Model not found' } };
        }
      };
    }

    const body = JSON.parse(opts.body);
    assert.deepEqual(body.tools, [{ google_search: {} }]);
    assert.equal(opts.headers['x-goog-api-key'], 'test-key-abc');
    assert.equal(url.includes('key='), false);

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
                      minSalary: 650000,
                      maxSalary: 1150000,
                      medianSalary: 850000,
                      currency: 'INR',
                      currencySymbol: '₹',
                      period: 'year',
                      formattedRange: '₹6.5L – ₹11.5L / yr',
                      formattedMedian: '₹8.5L / yr',
                      experienceLevel: '2–5 yrs',
                      confidence: 'high',
                      summary: 'Accenture Custom Software Engineer in Noida typically pays ₹6.5L–₹11.5L.',
                      breakdown: 'Base ₹6L–₹10L + variable bonus'
                    })
                  }
                ]
              },
              groundingMetadata: {
                webSearchQueries: ['Accenture Custom Software Engineer salary India Noida'],
                groundingChunks: [
                  { web: { uri: 'https://www.ambitionbox.com/salaries/accenture', title: 'AmbitionBox' } }
                ]
              }
            }
          ]
        };
      }
    };
  };

  const result = await estimateSalaryWithGemini({
    apiKey: 'test-key-abc',
    model: 'deprecated-model',
    enableWebSearch: true,
    job: {
      title: 'Custom Software Engineer',
      company: 'Accenture in India',
      location: 'Noida, Uttar Pradesh, India'
    },
    fetchFn: mockFetch
  });

  assert.equal(result.modelUsed, 'gemini-3.8-flash');
  assert.equal(result.grounded, true);
  assert.equal(result.formattedRange, '₹6.5L – ₹11.5L / yr');
  assert.equal(result.sources[0].title, 'AmbitionBox');
  assert.equal(calls.length, 3);
});

test('estimateSalaryWithGemini falls back cleanly when google_search tool is rejected and throws AUTH_ERROR on 403', async () => {
  clearDiscoveredModelCache();
  let attempt = 0;
  const fallbackFetch = async (url, opts) => {
    if (url.includes('/models?')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }]
          };
        }
      };
    }
    attempt += 1;
    const body = JSON.parse(opts.body);
    if (attempt === 1) {
      assert.ok(body.tools);
      return {
        ok: false,
        status: 400,
        async json() {
          return { error: { message: 'google_search grounding tool is not supported on this tier' } };
        }
      };
    }
    assert.equal(body.tools, undefined);
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [{ text: '{"minSalary":120000,"maxSalary":150000,"currency":"USD","summary":"Market range."}' }]
              }
            }
          ]
        };
      }
    };
  };

  const res = await estimateSalaryWithGemini({
    apiKey: 'k1',
    model: 'auto',
    enableWebSearch: true,
    job: { title: 'Software Engineer', company: 'Acme', location: 'Seattle, WA' },
    fetchFn: fallbackFetch
  });

  assert.equal(res.grounded, false);
  assert.equal(res.formattedRange, '$120k – $150k / yr');
  assert.ok(res.groundingFallbackReason.includes('google_search'));

  await assert.rejects(
    () =>
      listAvailableModels('bad-key', async () => ({
        ok: false,
        status: 403,
        async json() {
          return { error: { message: 'API key not valid. Please pass a valid API key.' } };
        }
      })),
    (err) => err instanceof GeminiApiError && err.code === 'AUTH_ERROR'
  );
});
