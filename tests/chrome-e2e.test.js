import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');

function findChromePath() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function startFixtureServer() {
  const aiFixture = fs.readFileSync(path.join(ROOT, 'tests/fixtures/linkedin-ai-search.html'), 'utf8');
  const classicFixture = fs.readFileSync(path.join(ROOT, 'tests/fixtures/linkedin-classic.html'), 'utf8');
  const domScript = fs.readFileSync(path.join(ROOT, 'src/content/linkedin-dom.js'), 'utf8');
  const uiScript = fs.readFileSync(path.join(ROOT, 'src/content/salary-ui.js'), 'utf8');

    const mimeTypes = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.png': 'image/png'
    };

    const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/jobs/search/' || urlPath === '/ai-search') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(aiFixture);
      return;
    }
    if (urlPath === '/jobs/classic') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(classicFixture);
      return;
    }
    if (urlPath === '/linkedin-dom.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(domScript);
      return;
    }
    if (urlPath === '/salary-ui.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(uiScript);
      return;
    }
    const safeRel = urlPath.replace(/^\/+/, '');
    const assetPath = path.resolve(ROOT, safeRel);
    if (assetPath.startsWith(ROOT) && fs.existsSync(assetPath) && fs.statSync(assetPath).isFile()) {
      const ext = path.extname(assetPath);
      res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
      res.end(fs.readFileSync(assetPath));
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function launchChromeCdp(chromePath) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsf-chrome-test-'));
  const proc = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank'
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for Chrome DevTools WS URL')), 10000);
    let stderrBuf = '';
    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString();
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timeout);
        resolve(match[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Chrome exited early with code ${code}: ${stderrBuf}`));
    });
  });

  const baseHttpUrl = wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '');
  const targetsRes = await fetch(`${baseHttpUrl}/json/list`);
  const targets = await targetsRes.json();
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  const pageWs = new WebSocket(pageTarget.webSocketDebuggerUrl);

  await new Promise((resolve, reject) => {
    pageWs.addEventListener('open', resolve);
    pageWs.addEventListener('error', reject);
  });

  let nextId = 1;
  const pending = new Map();
  const exceptions = [];

  pageWs.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
    }
  });

  function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      pageWs.send(JSON.stringify({ id, method, params }));
    });
  }

  await send('Page.enable');
  await send('Runtime.enable');

  return {
    send,
    exceptions,
    async close() {
      pageWs.close();
      proc.kill('SIGKILL');
      await new Promise((r) => setTimeout(r, 200));
      fs.rmSync(userDataDir, { recursive: true, force: true });
    }
  };
}

test('Real Chromium E2E: DOM extraction and Shadow DOM salary injection on AI-Search and Classic LinkedIn layouts', async (t) => {
  const chromePath = findChromePath();
  if (!chromePath) {
    t.skip('Chrome/Edge binary not found on host');
    return;
  }

  const { server, port } = await startFixtureServer();
  const browser = await launchChromeCdp(chromePath);

  try {
    const domScript = fs.readFileSync(path.join(ROOT, 'src/content/linkedin-dom.js'), 'utf8');
    const uiScript = fs.readFileSync(path.join(ROOT, 'src/content/salary-ui.js'), 'utf8');

    // 1. Test Modern LinkedIn AI-Search Layout (matching user's screenshot)
    await browser.send('Page.navigate', {
      url: `http://127.0.0.1:${port}/jobs/search/?currentJobId=412345001`
    });
    await new Promise((r) => setTimeout(r, 500));

    const aiRes = await browser.send('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        ${domScript}
        ${uiScript}
        const dom = globalThis.LSF.dom;
        const ui = globalThis.LSF.ui;

        const detail = dom.extractDetailJob(document, 'https://www.linkedin.com/jobs/search/?currentJobId=412345001');
        const cards = dom.findJobCards(document).map((c) => dom.extractCardJob(c));

        const detailHost = ui.ensureDetailHost(detail.anchor);
        ui.renderDetailWidget(detailHost, {
          status: 'ready',
          job: detail,
          data: {
            formattedRange: '₹6.5L – ₹11.5L / yr',
            formattedMedian: '₹8.5L / yr',
            experienceLevel: '2–4 yrs',
            confidence: 'high',
            grounded: true,
            modelUsed: 'gemini-3.8-flash',
            summary: 'Typical Accenture Custom Software Engineer salary in Noida.',
            breakdown: 'Base ₹6L–₹10L + variable pay',
            sources: [{ title: 'AmbitionBox', url: 'https://www.ambitionbox.com/' }]
          }
        });

        for (const c of cards) {
          const pillHost = ui.ensureCardPillHost(c);
          ui.renderCardPill(pillHost, {
            status: 'ready',
            data: { formattedRange: '₹6.5L – ₹11.5L / yr', summary: 'Mock summary' }
          });
        }

        return {
          isJobsUrl: dom.isLinkedInJobsUrl('https://www.linkedin.com/jobs/search/?currentJobId=412345001'),
          isFeedUrl: dom.isLinkedInJobsUrl('https://www.linkedin.com/feed/'),
          detail: {
            jobId: detail.jobId,
            title: detail.title,
            company: detail.company,
            location: detail.location,
            workplaceType: detail.workplaceType,
            employmentType: detail.employmentType,
            experienceHints: detail.experienceHints
          },
          cards: cards.map((c) => ({
            jobId: c.jobId,
            title: c.title,
            company: c.company,
            location: c.location
          })),
          detailShadowText: detailHost.shadowRoot.textContent,
          detailHostNextSiblingClass: detailHost.nextElementSibling?.className || '',
          cardPillCount: document.querySelectorAll('[data-lsf-card-host="true"]').length,
          firstCardPillText: document.querySelector('[data-lsf-card-host="true"]')?.shadowRoot?.textContent || ''
        };
      })()`
    });

    const v1 = aiRes.result.value;
    assert.equal(v1.isJobsUrl, true);
    assert.equal(v1.isFeedUrl, false);
    assert.equal(v1.detail.jobId, '412345001');
    assert.equal(v1.detail.title, 'Custom Software Engineer');
    assert.equal(v1.detail.company, 'Accenture in India');
    assert.equal(v1.detail.location, 'Noida, Uttar Pradesh, India');
    assert.equal(v1.detail.workplaceType, 'On-site');
    assert.equal(v1.detail.employmentType, 'Full-time');
    assert.equal(v1.detail.experienceHints, '2-4 years of experience');

    assert.equal(v1.cards.length, 3);
    assert.deepEqual(v1.cards[0], {
      jobId: '412345001',
      title: 'Custom Software Engineer',
      company: 'Accenture in India',
      location: 'Noida'
    });
    assert.deepEqual(v1.cards[2], {
      jobId: '412345003',
      title: 'SOLUTION ARCHITECT L1',
      company: 'Wipro',
      location: 'Bengaluru'
    });

    assert.ok(v1.detailShadowText.includes('₹6.5L – ₹11.5L / yr'));
    assert.ok(v1.detailShadowText.includes('Web Search + Gemini'));
    assert.ok(v1.detailShadowText.includes('AmbitionBox'));
    assert.equal(v1.detailHostNextSiblingClass, '_match_card');
    assert.equal(v1.cardPillCount, 3);
    assert.ok(v1.firstCardPillText.includes('Est. ₹6.5L – ₹11.5L / yr'));

    // 2. Test Classic LinkedIn Layout
    await browser.send('Page.navigate', {
      url: `http://127.0.0.1:${port}/jobs/classic`
    });
    await new Promise((r) => setTimeout(r, 500));

    const classicRes = await browser.send('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        ${domScript}
        ${uiScript}
        const dom = globalThis.LSF.dom;
        const ui = globalThis.LSF.ui;

        const detail = dom.extractDetailJob(document, 'https://www.linkedin.com/jobs/search/?currentJobId=900111');
        const cards = dom.findJobCards(document).map((c) => dom.extractCardJob(c));

        const host = ui.ensureDetailHost(detail.anchor);
        ui.renderDetailWidget(host, { status: 'missing_key', job: detail });

        return {
          detail: {
            jobId: detail.jobId,
            title: detail.title,
            company: detail.company,
            location: detail.location,
            workplaceType: detail.workplaceType,
            employmentType: detail.employmentType,
            listedSalary: detail.listedSalary,
            experienceHints: detail.experienceHints
          },
          cardsCount: cards.length,
          firstCard: {
            title: cards[0].title,
            company: cards[0].company,
            location: cards[0].location
          },
          missingKeyText: host.shadowRoot.textContent
        };
      })()`
    });

    const v2 = classicRes.result.value;
    assert.equal(v2.detail.jobId, '900111');
    assert.equal(v2.detail.title, 'Senior Backend Engineer');
    assert.equal(v2.detail.company, 'Stripe');
    assert.equal(v2.detail.location, 'Bengaluru, Karnataka, India');
    assert.equal(v2.detail.workplaceType, 'Hybrid');
    assert.equal(v2.detail.employmentType, 'Full-time');
    assert.equal(v2.detail.listedSalary, '₹45L/yr - ₹65L/yr');
    assert.equal(v2.detail.experienceHints, '5+ years');
    assert.equal(v2.cardsCount, 1);
    assert.equal(v2.firstCard.title, 'Senior Backend Engineer');
    assert.equal(v2.firstCard.company, 'Stripe');
    assert.ok(v2.missingKeyText.includes('Connect Google AI Key'));

    // 3. Test Popup / Options page rendering and interactive workflow with mocked chrome.runtime
    await browser.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.__savedSettings = null;
        window.chrome = {
          runtime: {
            lastError: null,
            sendMessage(msg, cb) {
              if (msg.type === 'LSF_GET_SETTINGS') {
                cb({ ok: true, settings: window.__savedSettings || { apiKey: '', model: 'auto', enableWebSearch: true, autoEstimateDetail: true, autoEstimateCards: true, currencyPreference: 'auto' }, discoveredModels: null });
              } else if (msg.type === 'LSF_GET_CACHE_STATS') {
                cb({ ok: true, count: 0 });
              } else if (msg.type === 'LSF_TEST_API_KEY') {
                cb({ ok: true, recommendedModel: 'gemini-3.8-flash', models: [{ id: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash' }] });
              } else if (msg.type === 'LSF_SAVE_SETTINGS') {
                window.__savedSettings = msg.settings;
                cb({ ok: true, settings: msg.settings });
              } else if (msg.type === 'LSF_ESTIMATE_SALARY') {
                cb({ ok: true, data: { formattedRange: '₹6.5L – ₹11.5L / yr', grounded: true, modelUsed: 'gemini-3.8-flash', confidence: 'high', summary: 'Live test ok.', sources: [{ title: 'AmbitionBox', url: 'https://ambitionbox.com' }] } });
              } else {
                cb({ ok: true });
              }
            }
          }
        };
      `
    });
    await browser.send('Page.navigate', {
      url: `http://127.0.0.1:${port}/src/popup/popup.html?mode=options`
    });
    await new Promise((r) => setTimeout(r, 500));

    const popupRes = await browser.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const input = document.getElementById('apiKeyInput');
        input.value = 'AIzaTestDemoKey12345';
        document.getElementById('saveTestBtn').click();
        await new Promise((r) => setTimeout(r, 100));
        document.getElementById('runTestLookupBtn').click();
        await new Promise((r) => setTimeout(r, 100));
        return {
          isOptionsClass: document.body.classList.contains('is-options-page'),
          statusText: document.getElementById('statusBadge').textContent,
          feedbackText: document.getElementById('keyFeedback').textContent,
          modelOptions: Array.from(document.getElementById('modelSelect').options).map((o) => o.value),
          testResultText: document.getElementById('testResultBox').textContent,
          savedApiKey: window.__savedSettings?.apiKey
        };
      })()`
    });

    const v3 = popupRes.result.value;
    assert.equal(v3.isOptionsClass, true);
    assert.equal(v3.statusText, 'Connected ✓');
    assert.ok(v3.feedbackText.includes('Discovered 1 Gemini models'));
    assert.deepEqual(v3.modelOptions, ['auto', 'gemini-3.8-flash']);
    assert.ok(v3.testResultText.includes('₹6.5L – ₹11.5L / yr'));
    assert.equal(v3.savedApiKey, 'AIzaTestDemoKey12345');

    // 4. Regression test: Verify zero overlap even when Apply/Save buttons use absolute or zero-height positioning
    await browser.send('Page.navigate', { url: 'about:blank' });
    await new Promise((r) => setTimeout(r, 200));

    const overlapRes = await browser.send('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        document.body.innerHTML = [
          '<main>',
          '  <div class="right-pane" style="width: 720px; padding: 20px;">',
          '    <section class="top-card" style="position: relative;">',
          '      <a href="/company/petpooja/">Petpooja</a>',
          '      <h1>Technical Support Executive - Tally Integration</h1>',
          '      <div>Ahmedabad, Gujarat, India · 1 week ago · Over 100 people clicked apply</div>',
          '      <div><span>On-site</span><span>Full-time</span></div>',
          '      <div class="abs-actions" style="position: relative; height: 0;">',
          '        <div style="position: absolute; top: 8px; left: 0; display: flex; gap: 8px;">',
          '          <a id="applyBtn" href="#apply" style="display:inline-block; padding: 8px 18px; background: #0a66c2; color: #fff;">Apply</a>',
          '          <button id="saveBtn" type="button" style="padding: 8px 18px;">Save</button>',
          '        </div>',
          '      </div>',
          '    </section>',
          '    <section class="about"><h2>About the job</h2><p>1-5 years experience required.</p></section>',
          '  </div>',
          '</main>'
        ].join('');
        ${domScript}
        ${uiScript}
        const dom = globalThis.LSF.dom;
        const ui = globalThis.LSF.ui;

        const detail = dom.extractDetailJob(document, 'https://www.linkedin.com/jobs/search/?currentJobId=777');
        const host = ui.ensureDetailHost(detail.anchor);
        ui.renderDetailWidget(host, {
          status: 'ready',
          job: detail,
          data: {
            formattedRange: '₹3L – ₹4.3L / yr',
            formattedMedian: '₹3.6L / yr',
            confidence: 'high',
            grounded: true,
            modelUsed: 'gemini-2.5-flash-lite',
            summary: 'Expected salary range for Technical Support Executive.'
          }
        });

        const applyRect = document.getElementById('applyBtn').getBoundingClientRect();
        const saveRect = document.getElementById('saveBtn').getBoundingClientRect();
        const hostRect = host.getBoundingClientRect();

        return {
          applyBottom: applyRect.bottom,
          saveBottom: saveRect.bottom,
          hostTop: hostRect.top,
          gapFromApply: hostRect.top - applyRect.bottom,
          gapFromSave: hostRect.top - saveRect.bottom
        };
      })()`
    });

    const v4 = overlapRes.result.value;
    assert.ok(v4.gapFromApply >= 8, `Expected host below Apply button, got gap ${v4.gapFromApply}`);
    assert.ok(v4.gapFromSave >= 8, `Expected host below Save button, got gap ${v4.gapFromSave}`);

    assert.deepEqual(browser.exceptions, []);
  } finally {
    await browser.close();
    server.close();
  }
});
