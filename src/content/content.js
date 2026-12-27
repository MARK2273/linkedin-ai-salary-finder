(function () {
  'use strict';

  const { MESSAGE_TYPES, DEFAULT_SETTINGS, STORAGE_KEYS } = globalThis.LSF.constants;
  const dom = globalThis.LSF.dom;
  const ui = globalThis.LSF.ui;

  let settings = { ...DEFAULT_SETTINGS };
  let activeDetailSignature = '';
  let activeDetailRequestSeq = 0;
  let scanScheduled = false;
  let lastUrl = location.href;
  let autoCardsAttempted = new Set();
  const cardStateMap = new WeakMap();
  const lastGoodDetailByJobId = new Map();

  function sendMessage(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message, errorCode: 'RUNTIME_ERROR' });
            return;
          }
          resolve(response || { ok: false, error: 'Empty response from background.' });
        });
      } catch (err) {
        resolve({ ok: false, error: err?.message || 'Extension context invalidated.', errorCode: 'RUNTIME_ERROR' });
      }
    });
  }

  async function loadSettings() {
    const res = await sendMessage({ type: MESSAGE_TYPES.GET_SETTINGS });
    if (res?.ok && res.settings) {
      settings = { ...DEFAULT_SETTINGS, ...res.settings };
    }
  }

  function makeJobSignature(job) {
    if (!job) return '';
    return [job.jobId, job.title, job.company, job.location].join('::');
  }

  function makeBaseKey(job) {
    return [job.company, job.title, job.location].map((s) => String(s || '').toLowerCase().trim()).join('||');
  }

  function syncMatchingCardsFromResult(job, res) {
    const targetKey = makeBaseKey(job);
    const cards = dom.findJobCards(document);
    for (const cardEl of cards) {
      const cardJob = dom.extractCardJob(cardEl);
      if (!cardJob) continue;
      if (makeBaseKey(cardJob) !== targetKey) continue;
      const host = ui.ensureCardPillHost(cardJob);
      if (!host) continue;
      if (res?.ok && res.data) {
        cardStateMap.set(cardEl, 'ready');
        ui.renderCardPill(host, { status: 'ready', data: res.data });
      }
    }
  }

  async function processActiveDetail(forceRefresh = false) {
    if (!dom.isLinkedInJobsUrl(location.href)) return;

    const job = dom.extractDetailJob(document, location.href);
    if (!job || !job.anchor?.container) return;

    const signature = makeJobSignature(job);
    const host = ui.ensureDetailHost(job.anchor, job.jobId);
    if (!host) return;

    const alreadyShowingSameJob =
      !forceRefresh &&
      host.shadowRoot?.childElementCount > 0 &&
      host.dataset?.lsfJobId === String(job.jobId || '') &&
      host.dataset?.lsfStatus === 'ready';

    if (
      alreadyShowingSameJob ||
      (!forceRefresh && signature === activeDetailSignature && host.shadowRoot?.childElementCount > 0)
    ) {
      activeDetailSignature = signature;
      return;
    }

    // If LinkedIn re-rendered/removed the host for the same jobId, immediately restore it without re-calling API
    const remembered = !forceRefresh && job.jobId ? lastGoodDetailByJobId.get(job.jobId) : null;
    if (remembered) {
      activeDetailSignature = signature;
      ui.renderDetailWidget(host, { status: 'ready', data: remembered, job }, {
        onRefresh: () => processActiveDetail(true),
        onOpenSetup: () => sendMessage({ type: MESSAGE_TYPES.OPEN_SETUP })
      });
      return;
    }

    activeDetailSignature = signature;
    const reqSeq = ++activeDetailRequestSeq;

    const callbacks = {
      onRefresh: () => processActiveDetail(true),
      onOpenSetup: () => sendMessage({ type: MESSAGE_TYPES.OPEN_SETUP })
    };

    if (!settings.apiKey) {
      // Check if cached data exists from earlier session even if key was cleared
      const cached = await sendMessage({ type: MESSAGE_TYPES.GET_CACHED_SALARY, job });
      if (reqSeq !== activeDetailRequestSeq) return;
      if (cached?.ok && cached.cached && cached.data) {
        if (job.jobId) lastGoodDetailByJobId.set(job.jobId, cached.data);
        ui.renderDetailWidget(host, { status: 'ready', data: cached.data, job }, callbacks);
      } else {
        ui.renderDetailWidget(host, { status: 'missing_key', job }, callbacks);
      }
      return;
    }

    if (!settings.autoEstimateDetail && !forceRefresh) {
      const cached = await sendMessage({ type: MESSAGE_TYPES.GET_CACHED_SALARY, job });
      if (reqSeq !== activeDetailRequestSeq) return;
      if (cached?.ok && cached.cached && cached.data) {
        if (job.jobId) lastGoodDetailByJobId.set(job.jobId, cached.data);
        ui.renderDetailWidget(host, { status: 'ready', data: cached.data, job }, callbacks);
      } else {
        ui.renderDetailWidget(host, { status: 'idle', job }, callbacks);
      }
      return;
    }

    ui.renderDetailWidget(host, { status: 'loading', job }, callbacks);

    const res = await sendMessage({
      type: MESSAGE_TYPES.ESTIMATE_SALARY,
      job: {
        jobId: job.jobId,
        title: job.title,
        company: job.company,
        location: job.location,
        workplaceType: job.workplaceType,
        employmentType: job.employmentType,
        listedSalary: job.listedSalary,
        experienceHints: job.experienceHints,
        descriptionSnippet: job.descriptionSnippet
      },
      priority: 'high',
      forceRefresh
    });

    // Always remember successful results even if a newer DOM mutation incremented reqSeq
    if (res?.ok && res.data && job.jobId) {
      lastGoodDetailByJobId.set(job.jobId, res.data);
    }

    if (reqSeq !== activeDetailRequestSeq) {
      // If a newer scan didn't leave a ready card on screen, restore it now
      const liveHost = document.querySelector(`[${ui.DETAIL_HOST_ATTR}="true"]`);
      if (res?.ok && res.data && liveHost && liveHost.dataset?.lsfStatus !== 'ready') {
        ui.renderDetailWidget(
          liveHost,
          {
            status: 'ready',
            data: res.data,
            job,
            staleFallback: Boolean(res.staleFallback),
            fallbackReason: res.fallbackReason || ''
          },
          callbacks
        );
      }
      return;
    }

    if (res?.ok && res.data) {
      ui.renderDetailWidget(
        host,
        {
          status: 'ready',
          data: res.data,
          job,
          staleFallback: Boolean(res.staleFallback),
          fallbackReason: res.fallbackReason || ''
        },
        callbacks
      );
      syncMatchingCardsFromResult(job, res);
    } else if (res?.errorCode === 'MISSING_API_KEY') {
      ui.renderDetailWidget(host, { status: 'missing_key', job }, callbacks);
    } else {
      // Never wipe out a previously rendered/cached salary on API failure
      const fallbackData = job.jobId ? lastGoodDetailByJobId.get(job.jobId) : null;
      if (fallbackData) {
        ui.renderDetailWidget(
          host,
          {
            status: 'ready',
            data: fallbackData,
            job,
            staleFallback: true,
            fallbackReason: res?.error || 'Live API failed — showing cached salary.'
          },
          callbacks
        );
        return;
      }
      ui.renderDetailWidget(
        host,
        {
          status: 'error',
          error: res?.error || 'Could not retrieve salary estimate.',
          errorCode: res?.errorCode || 'ERROR',
          job
        },
        callbacks
      );
    }
  }

  async function processCard(cardEl, forceEstimate = false) {
    const cardJob = dom.extractCardJob(cardEl);
    if (!cardJob) return;

    const host = ui.ensureCardPillHost(cardJob);
    if (!host) return;

    const currentState = cardStateMap.get(cardEl);
    if (!forceEstimate && (currentState === 'ready' || currentState === 'loading')) {
      return;
    }

    const callbacks = {
      onEstimate: () => processCard(cardEl, true)
    };

    // Always try cache first
    if (!forceEstimate) {
      const cached = await sendMessage({
        type: MESSAGE_TYPES.GET_CACHED_SALARY,
        job: {
          title: cardJob.title,
          company: cardJob.company,
          location: cardJob.location
        }
      });
      if (cached?.ok && cached.cached && cached.data) {
        cardStateMap.set(cardEl, 'ready');
        ui.renderCardPill(host, { status: 'ready', data: cached.data }, callbacks);
        return;
      }
    }

    if (!settings.apiKey) {
      // Keep list cards clean when API key isn't connected yet (CTA is shown in detail pane)
      cardStateMap.set(cardEl, 'hidden');
      ui.renderCardPill(host, { status: 'hidden' }, callbacks);
      return;
    }

    const cardKey = `${cardJob.jobId}::${makeBaseKey(cardJob)}`;
    const shouldAutoFetch =
      forceEstimate ||
      (settings.autoEstimateCards &&
        !autoCardsAttempted.has(cardKey) &&
        autoCardsAttempted.size < (settings.maxCardsPerPage || 10));

    if (!shouldAutoFetch) {
      cardStateMap.set(cardEl, 'idle');
      ui.renderCardPill(host, { status: 'idle' }, callbacks);
      return;
    }

    autoCardsAttempted.add(cardKey);
    cardStateMap.set(cardEl, 'loading');
    ui.renderCardPill(host, { status: 'loading' }, callbacks);

    const res = await sendMessage({
      type: MESSAGE_TYPES.ESTIMATE_SALARY,
      job: {
        jobId: cardJob.jobId,
        title: cardJob.title,
        company: cardJob.company,
        location: cardJob.location
      },
      priority: 'normal',
      forceRefresh: forceEstimate
    });

    if (res?.ok && res.data) {
      cardStateMap.set(cardEl, 'ready');
      ui.renderCardPill(host, { status: 'ready', data: res.data }, callbacks);
    } else if (res?.errorCode === 'RATE_LIMIT' || res?.errorCode === 'DISABLED') {
      cardStateMap.set(cardEl, 'idle');
      ui.renderCardPill(host, { status: 'idle' }, callbacks);
    } else {
      cardStateMap.set(cardEl, 'error');
      ui.renderCardPill(host, { status: 'error', error: res?.error }, callbacks);
    }
  }

  let cardIntersectionObserver = null;

  function ensureCardObserver() {
    if (cardIntersectionObserver || typeof IntersectionObserver === 'undefined') return;
    cardIntersectionObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            processCard(entry.target, false);
          }
        }
      },
      { rootMargin: '120px 0px' }
    );
  }

  function scanLeftCards() {
    if (!dom.isLinkedInJobsUrl(location.href)) return;
    ensureCardObserver();
    const cards = dom.findJobCards(document);
    for (const card of cards) {
      if (cardIntersectionObserver) {
        cardIntersectionObserver.observe(card);
      } else {
        processCard(card, false);
      }
    }
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    setTimeout(() => {
      scanScheduled = false;
      if (!dom.isLinkedInJobsUrl(location.href)) return;
      processActiveDetail(false);
      scanLeftCards();
    }, 280);
  }

  function handleUrlChange() {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      activeDetailSignature = '';
      autoCardsAttempted.clear();
      scheduleScan();
    }
  }

  function setupObservers() {
    const mutObserver = new MutationObserver(() => {
      handleUrlChange();
      if (dom.isLinkedInJobsUrl(location.href)) {
        scheduleScan();
      }
    });

    mutObserver.observe(document.body, {
      childList: true,
      subtree: true
    });

    window.addEventListener('popstate', handleUrlChange);
    // Catch SPA pushState / replaceState navigation on LinkedIn
    setInterval(handleUrlChange, 800);

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes[STORAGE_KEYS.SETTINGS]) {
        settings = {
          ...DEFAULT_SETTINGS,
          ...(changes[STORAGE_KEYS.SETTINGS].newValue || {})
        };
        activeDetailSignature = '';
        autoCardsAttempted.clear();
        if (cardIntersectionObserver) {
          cardIntersectionObserver.disconnect();
          cardIntersectionObserver = null;
        }
        for (const card of dom.findJobCards(document)) {
          cardStateMap.delete(card);
        }
        scheduleScan();
      }
    });
  }

  async function init() {
    await loadSettings();
    setupObservers();
    if (dom.isLinkedInJobsUrl(location.href)) {
      scheduleScan();
    }
  }

  init();
})();
