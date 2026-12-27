(function (root) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const DETAIL_HOST_ATTR = 'data-lsf-detail-host';
  const CARD_HOST_ATTR = 'data-lsf-card-host';

  const DETAIL_STYLES = `
    :host {
      display: block !important;
      width: 100% !important;
      clear: both !important;
      position: relative !important;
      z-index: 1 !important;
      flex: 0 0 100% !important;
      font-family: -apple-system, system-ui, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      color: #191919;
      line-height: 1.4;
      margin: 14px 0 8px 0;
    }
    * {
      box-sizing: border-box;
    }
    .card {
      background: #ffffff;
      border: 1px solid rgba(0, 0, 0, 0.12);
      border-left: 4px solid #0a66c2;
      border-radius: 8px;
      padding: 12px 14px;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
    }
    .card.is-ready {
      border-left-color: #057642;
      background: linear-gradient(180deg, #f8fcf9 0%, #ffffff 48%);
    }
    .card.is-error {
      border-left-color: #b24020;
      background: #fffaf8;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
      flex-wrap: wrap;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 600;
      color: #404040;
    }
    .brand-icon {
      width: 16px;
      height: 16px;
      color: #0a66c2;
      flex-shrink: 0;
    }
    .card.is-ready .brand-icon {
      color: #057642;
    }
    .tag {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 1px 7px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      background: #edf3f8;
      color: #0a66c2;
    }
    .tag.grounded {
      background: #e7f6ee;
      color: #057642;
    }
    .tag.ungrounded {
      background: #f3f2ef;
      color: #5e5e5e;
    }
    .tag.conf-high {
      background: #e7f6ee;
      color: #057642;
    }
    .tag.conf-medium {
      background: #fef7e0;
      color: #8a5300;
    }
    .tag.conf-low {
      background: #fceeed;
      color: #a8241d;
    }
    .actions {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .icon-btn {
      appearance: none;
      border: 1px solid rgba(0, 0, 0, 0.14);
      background: #ffffff;
      color: #404040;
      border-radius: 999px;
      padding: 2px 8px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .icon-btn:hover {
      background: #f3f2ef;
      border-color: rgba(0, 0, 0, 0.25);
    }
    .primary-btn {
      appearance: none;
      border: none;
      background: #0a66c2;
      color: #ffffff;
      border-radius: 999px;
      padding: 6px 14px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s ease;
    }
    .primary-btn:hover {
      background: #004182;
    }
    .salary-row {
      display: flex;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 8px 12px;
      margin: 4px 0 6px 0;
    }
    .salary-range {
      font-size: 20px;
      font-weight: 700;
      color: #057642;
      letter-spacing: -0.01em;
    }
    .salary-meta {
      display: inline-flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 12px;
      color: #5e5e5e;
    }
    .meta-pill {
      background: #f3f2ef;
      color: #383838;
      padding: 2px 8px;
      border-radius: 6px;
      font-weight: 500;
    }
    .summary {
      font-size: 12.5px;
      color: #383838;
      margin: 4px 0;
    }
    .breakdown {
      font-size: 12px;
      color: #5e5e5e;
      margin: 2px 0 6px 0;
    }
    .listed-note {
      font-size: 11.5px;
      color: #0a66c2;
      background: #edf3f8;
      padding: 4px 8px;
      border-radius: 6px;
      margin-bottom: 6px;
      display: inline-block;
    }
    .sources {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 8px;
      padding-top: 7px;
      border-top: 1px solid rgba(0, 0, 0, 0.08);
      font-size: 11px;
      color: #666666;
    }
    .source-link {
      color: #0a66c2;
      text-decoration: none;
      background: #f3f6f8;
      border: 1px solid rgba(10, 102, 194, 0.18);
      border-radius: 999px;
      padding: 1px 8px;
      font-weight: 500;
      max-width: 190px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      display: inline-block;
    }
    .source-link:hover {
      background: #e4eef7;
      text-decoration: underline;
    }
    .loading-row {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 4px 0;
      font-size: 13px;
      color: #404040;
    }
    .spinner {
      width: 16px;
      height: 16px;
      border: 2px solid #d9e6f2;
      border-top-color: #0a66c2;
      border-radius: 50%;
      animation: lsfSpin 0.8s linear infinite;
      flex-shrink: 0;
    }
    @keyframes lsfSpin {
      to { transform: rotate(360deg); }
    }
    .cta-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-top: 4px;
    }
    .cta-text {
      font-size: 12.5px;
      color: #404040;
      flex: 1 1 220px;
    }
  `;

  const CARD_PILL_STYLES = `
    :host {
      display: inline-block;
      margin: 4px 0 2px 0;
      font-family: -apple-system, system-ui, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 8px;
      border-radius: 12px;
      font-size: 11.5px;
      font-weight: 600;
      line-height: 1.4;
      border: 1px solid rgba(0, 0, 0, 0.12);
      background: #f3f6f8;
      color: #404040;
      cursor: pointer;
      white-space: nowrap;
      max-width: 100%;
    }
    .pill.is-ready {
      background: #e7f6ee;
      border-color: rgba(5, 118, 66, 0.25);
      color: #057642;
      cursor: default;
    }
    .pill.is-loading {
      background: #eef3f8;
      border-color: rgba(10, 102, 194, 0.2);
      color: #0a66c2;
      cursor: default;
    }
    .pill.is-idle:hover {
      background: #e4eef7;
      border-color: rgba(10, 102, 194, 0.35);
      color: #0a66c2;
    }
    .pill.is-error {
      background: #fff4f2;
      border-color: rgba(178, 64, 32, 0.25);
      color: #b24020;
    }
    .dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: currentColor;
      flex-shrink: 0;
    }
  `;

  function el(tag, className, textContent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined && textContent !== null) {
      node.textContent = String(textContent);
    }
    return node;
  }

  function createSparkIcon(className) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    if (className) svg.setAttribute('class', className);

    const p1 = document.createElementNS(SVG_NS, 'path');
    p1.setAttribute('d', 'M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6');
    svg.appendChild(p1);
    return svg;
  }

  function clearShadowContent(shadow) {
    while (shadow.firstChild) {
      shadow.removeChild(shadow.firstChild);
    }
  }

  function ensureNoDetailOverlap(host, job) {
    if (!host || !host.getBoundingClientRect) return;
    const topCard = job?.topCardEl;
    if (!topCard) return;

    // Reset any prior dynamic offset before measuring natural placement
    host.style.removeProperty('margin-top');

    const findOverlappingBottom = () => {
      const hostRect = host.getBoundingClientRect();
      if (!hostRect || hostRect.width === 0 || hostRect.height === 0) return null;

      let maxOverlapBottom = null;
      const controls = topCard.querySelectorAll('button, a');
      for (const ctrl of controls) {
        if (host.contains(ctrl)) continue;
        const r = ctrl.getBoundingClientRect?.();
        if (!r || r.width === 0 || r.height === 0) continue;
        const horizOverlap = hostRect.left < r.right - 2 && hostRect.right > r.left + 2;
        const vertOverlap = r.bottom > hostRect.top - 4 && r.top < hostRect.bottom - 2;
        if (horizOverlap && vertOverlap) {
          if (maxOverlapBottom === null || r.bottom > maxOverlapBottom) {
            maxOverlapBottom = r.bottom;
          }
        }
      }
      return maxOverlapBottom !== null ? { hostTop: hostRect.top, maxOverlapBottom } : null;
    };

    let overlap = findOverlappingBottom();
    if (!overlap) return;

    // Step 1: If host is trapped inside an overlapping layout inside topCard, move it directly after topCard
    if (topCard.contains(host) && topCard.parentElement) {
      host.dataset.lsfRelocated = 'true';
      topCard.parentElement.insertBefore(host, topCard.nextSibling);
      overlap = findOverlappingBottom();
    }

    // Step 2: If LinkedIn uses absolute/negative-margin positioning on buttons, push host cleanly below them
    if (overlap) {
      const currentMarginTop =
        typeof getComputedStyle === 'function'
          ? parseFloat(getComputedStyle(host).marginTop) || 0
          : 0;
      const neededMargin = Math.max(
        14,
        Math.ceil(currentMarginTop + (overlap.maxOverlapBottom - overlap.hostTop) + 14)
      );
      host.style.setProperty('margin-top', `${neededMargin}px`, 'important');
    }
  }

  function ensureDetailHost(anchor, jobId = '') {
    if (!anchor || !anchor.container) return null;

    // Remove stale detail hosts elsewhere in document if LinkedIn re-rendered
    const existing = document.querySelector(`[${DETAIL_HOST_ATTR}="true"]`);
    if (existing) {
      const sameJobReady =
        jobId &&
        existing.dataset?.lsfJobId === String(jobId) &&
        existing.dataset?.lsfStatus === 'ready' &&
        document.body.contains(existing);
      const stillInRightSpot =
        existing.parentElement === anchor.container ||
        (existing.dataset?.lsfRelocated === 'true' && document.body.contains(existing)) ||
        sameJobReady;
      if (stillInRightSpot) return existing;
      existing.remove();
    }

    const host = document.createElement('div');
    host.setAttribute(DETAIL_HOST_ATTR, 'true');
    if (jobId) host.dataset.lsfJobId = String(jobId);
    host.attachShadow({ mode: 'open' });

    if (anchor.position === 'before' && anchor.referenceNode && anchor.referenceNode.parentElement === anchor.container) {
      anchor.container.insertBefore(host, anchor.referenceNode);
    } else {
      anchor.container.appendChild(host);
    }
    return host;
  }

  function renderDetailWidget(host, state, callbacks = {}) {
    if (!host || !host.shadowRoot) return;
    host.dataset.lsfStatus = state.status || '';
    host.dataset.lsfJobId = state.job?.jobId || '';
    const shadow = host.shadowRoot;
    clearShadowContent(shadow);

    const styleEl = document.createElement('style');
    styleEl.textContent = DETAIL_STYLES;
    shadow.appendChild(styleEl);

    const card = el('div', 'card');
    const header = el('div', 'header');
    const brand = el('div', 'brand');
    brand.appendChild(createSparkIcon('brand-icon'));
    brand.appendChild(el('span', '', 'AI Expected Salary'));

    const actions = el('div', 'actions');

    if (state.status === 'ready' && state.data) {
      card.classList.add('is-ready');
      const d = state.data;

      const groundTag = el(
        'span',
        `tag ${d.grounded ? 'grounded' : 'ungrounded'}`,
        d.grounded ? 'Web Search + Gemini' : 'Gemini AI Estimate'
      );
      brand.appendChild(groundTag);

      if (d.confidence) {
        const confLabel = d.confidence.charAt(0).toUpperCase() + d.confidence.slice(1);
        actions.appendChild(el('span', `tag conf-${d.confidence}`, `${confLabel} confidence`));
      }

      const refreshBtn = el('button', 'icon-btn', '↻ Refresh');
      refreshBtn.type = 'button';
      refreshBtn.title = 'Re-search live web salary data';
      refreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        callbacks.onRefresh?.();
      });
      actions.appendChild(refreshBtn);

      const settingsBtn = el('button', 'icon-btn', '⚙ Key');
      settingsBtn.type = 'button';
      settingsBtn.title = 'Open AI API key & settings';
      settingsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        callbacks.onOpenSetup?.();
      });
      actions.appendChild(settingsBtn);

      header.appendChild(brand);
      header.appendChild(actions);
      card.appendChild(header);

      if (state.job?.listedSalary) {
        card.appendChild(el('div', 'listed-note', `Posting states: ${state.job.listedSalary}`));
      }
      if (state.staleFallback) {
        card.appendChild(el('div', 'listed-note', 'Cached estimate (live API unavailable right now)'));
      }

      const salaryRow = el('div', 'salary-row');
      salaryRow.appendChild(el('div', 'salary-range', d.formattedRange || 'Range unavailable'));

      const meta = el('div', 'salary-meta');
      if (d.formattedMedian) {
        meta.appendChild(el('span', 'meta-pill', `Median: ${d.formattedMedian}`));
      }
      if (d.experienceLevel) {
        meta.appendChild(el('span', 'meta-pill', d.experienceLevel));
      }
      if (d.modelUsed) {
        meta.appendChild(el('span', 'meta-pill', d.modelUsed));
      }
      salaryRow.appendChild(meta);
      card.appendChild(salaryRow);

      if (d.summary) {
        card.appendChild(el('div', 'summary', d.summary));
      }
      if (d.breakdown) {
        card.appendChild(el('div', 'breakdown', d.breakdown));
      }

      if (Array.isArray(d.sources) && d.sources.length > 0) {
        const sourcesEl = el('div', 'sources');
        sourcesEl.appendChild(el('span', '', 'Web sources:'));
        for (const src of d.sources) {
          if (!src?.url) continue;
          const link = el('a', 'source-link', src.title || 'Source');
          link.href = src.url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.title = src.url;
          sourcesEl.appendChild(link);
        }
        card.appendChild(sourcesEl);
      } else if (Array.isArray(d.searchQueries) && d.searchQueries.length > 0) {
        const sourcesEl = el('div', 'sources');
        sourcesEl.appendChild(el('span', '', 'Web searches:'));
        for (const q of d.searchQueries.slice(0, 2)) {
          const link = el('a', 'source-link', q);
          link.href = `https://www.google.com/search?q=${encodeURIComponent(q)}`;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.title = `Search Google for "${q}"`;
          sourcesEl.appendChild(link);
        }
        card.appendChild(sourcesEl);
      } else if (d.sourcesNote) {
        const sourcesEl = el('div', 'sources');
        sourcesEl.appendChild(el('span', '', `Market reference: ${d.sourcesNote}`));
        card.appendChild(sourcesEl);
      }
    } else if (state.status === 'loading') {
      header.appendChild(brand);
      card.appendChild(header);
      const loadingRow = el('div', 'loading-row');
      loadingRow.appendChild(el('div', 'spinner'));
      const targetName = state.job ? `${state.job.title} at ${state.job.company}` : 'this role';
      loadingRow.appendChild(el('span', '', `Searching web & estimating salary for ${targetName}...`));
      card.appendChild(loadingRow);
    } else if (state.status === 'missing_key') {
      header.appendChild(brand);
      card.appendChild(header);
      const ctaRow = el('div', 'cta-row');
      ctaRow.appendChild(
        el('div', 'cta-text', 'Connect your Google AI (Gemini) API key to search the web and show expected salary ranges automatically.')
      );
      const setupBtn = el('button', 'primary-btn', 'Connect Google AI Key');
      setupBtn.type = 'button';
      setupBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        callbacks.onOpenSetup?.();
      });
      ctaRow.appendChild(setupBtn);
      card.appendChild(ctaRow);
    } else if (state.status === 'idle') {
      header.appendChild(brand);
      card.appendChild(header);
      const ctaRow = el('div', 'cta-row');
      ctaRow.appendChild(el('div', 'cta-text', 'Auto-estimate is turned off. Click to search web salary data for this role.'));
      const fetchBtn = el('button', 'primary-btn', 'Estimate Salary');
      fetchBtn.type = 'button';
      fetchBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        callbacks.onRefresh?.();
      });
      ctaRow.appendChild(fetchBtn);
      card.appendChild(ctaRow);
    } else if (state.status === 'error') {
      card.classList.add('is-error');
      header.appendChild(brand);
      const retryBtn = el('button', 'icon-btn', '↻ Retry');
      retryBtn.type = 'button';
      retryBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        callbacks.onRefresh?.();
      });
      actions.appendChild(retryBtn);

      if (state.errorCode === 'AUTH_ERROR' || state.errorCode === 'MISSING_API_KEY') {
        const keyBtn = el('button', 'primary-btn', 'Update API Key');
        keyBtn.type = 'button';
        keyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          callbacks.onOpenSetup?.();
        });
        actions.appendChild(keyBtn);
      }

      header.appendChild(actions);
      card.appendChild(header);
      card.appendChild(el('div', 'summary', state.error || 'Failed to estimate salary.'));
    }

    shadow.appendChild(card);
    ensureNoDetailOverlap(host, state.job);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => ensureNoDetailOverlap(host, state.job));
    }
  }

  function ensureCardPillHost(cardJob) {
    if (!cardJob || !cardJob.insertContainer) return null;
    const existing = cardJob.cardEl?.querySelector(`[${CARD_HOST_ATTR}="true"]`);
    if (existing) return existing;

    const host = document.createElement('div');
    host.setAttribute(CARD_HOST_ATTR, 'true');
    host.attachShadow({ mode: 'open' });
    cardJob.insertContainer.appendChild(host);
    return host;
  }

  function renderCardPill(host, state, callbacks = {}) {
    if (!host || !host.shadowRoot) return;
    const shadow = host.shadowRoot;
    clearShadowContent(shadow);

    if (state.status === 'hidden') return;

    const styleEl = document.createElement('style');
    styleEl.textContent = CARD_PILL_STYLES;
    shadow.appendChild(styleEl);

    const pill = el('button', 'pill');
    pill.type = 'button';

    if (state.status === 'ready' && state.data) {
      pill.classList.add('is-ready');
      pill.appendChild(el('span', 'dot'));
      pill.appendChild(el('span', '', `Est. ${state.data.formattedRange}`));
      pill.title = state.data.summary || 'Expected salary range via Gemini AI';
      // Allow clicking card naturally without stopping propagation when ready
    } else if (state.status === 'loading') {
      pill.classList.add('is-loading');
      pill.appendChild(el('span', 'dot'));
      pill.appendChild(el('span', '', 'Estimating salary…'));
    } else if (state.status === 'error') {
      pill.classList.add('is-error');
      pill.appendChild(el('span', '', 'Salary retry ↻'));
      pill.title = state.error || 'Retry salary estimate';
      pill.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        callbacks.onEstimate?.();
      });
    } else {
      pill.classList.add('is-idle');
      pill.appendChild(el('span', 'dot'));
      pill.appendChild(el('span', '', 'Est. salary'));
      pill.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        callbacks.onEstimate?.();
      });
    }

    shadow.appendChild(pill);
  }

  const exported = {
    DETAIL_HOST_ATTR,
    CARD_HOST_ATTR,
    ensureDetailHost,
    renderDetailWidget,
    ensureCardPillHost,
    renderCardPill
  };

  root.LSF = Object.assign(root.LSF || {}, { ui: exported });
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
