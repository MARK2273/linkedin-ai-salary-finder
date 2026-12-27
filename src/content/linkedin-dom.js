(function (root) {
  'use strict';

  const NOISE_LINE_RE =
    /^(promoted|viewed|applied|saved|be an early applicant|easy apply|actively recruiting|\d+\s+(?:connection|school alumni|company alumni|alumni)\b.*|\d+\s+(?:minute|hour|day|week|month)s?\s+ago\b.*|reposted\b.*|dismiss\b.*|with verification)$/i;

  const WORKPLACE_RE = /\b(on-site|onsite|remote|hybrid)\b/i;
  const EMPLOYMENT_RE = /\b(full-time|part-time|contract|internship|temporary|volunteer)\b/i;
  const SALARY_VALUE_RE =
    /(?:[$€£₹]|USD|INR|EUR|GBP|CAD|AUD|SGD)\s*\d[\d,.]*\s*(?:[kKmMlL]|Cr|LPA)?\s*(?:[-–to]+\s*(?:[$€£₹]|USD|INR|EUR|GBP|CAD|AUD|SGD)?\s*\d[\d,.]*\s*(?:[kKmMlL]|Cr|LPA)?)?\s*(?:\/\s*(?:yr|year|mo|month|hr|hour)|per\s+(?:year|month|hour)|a\s+year|LPA)?/i;

  function cleanText(str) {
    return String(str || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractVisibleText(el) {
    if (!el) return '';
    // LinkedIn frequently duplicates text inside .visually-hidden spans inside links/headings
    const clone = el.cloneNode(true);
    const hidden = clone.querySelectorAll('.visually-hidden, .sr-only, [class*="visually-hidden"]');
    for (const node of hidden) {
      node.remove();
    }
    const text = cleanText(clone.textContent);
    if (text) return text;
    return cleanText(el.getAttribute?.('aria-label') || el.textContent || '');
  }

  const BLOCK_OR_ROW_TAGS = new Set([
    'DIV',
    'P',
    'LI',
    'H1',
    'H2',
    'H3',
    'H4',
    'H5',
    'H6',
    'A',
    'SECTION',
    'ARTICLE',
    'HEADER',
    'FOOTER'
  ]);

  function extractVisibleLines(el) {
    if (!el) return [];
    const clone = el.cloneNode(true);
    const hidden = clone.querySelectorAll('.visually-hidden, .sr-only, [class*="visually-hidden"], svg, style, script');
    for (const node of hidden) {
      node.remove();
    }

    const lines = [];
    function collect(node) {
      if (!node) return;
      if (node.nodeType === 3) {
        const txt = cleanText(node.nodeValue);
        if (txt) lines.push(txt);
        return;
      }
      if (node.nodeType !== 1) return;

      const hasNestedRows = Array.from(node.children || []).some(
        (child) =>
          BLOCK_OR_ROW_TAGS.has(child.tagName) ||
          Array.from(child.children || []).some((gc) => BLOCK_OR_ROW_TAGS.has(gc.tagName))
      );

      if (BLOCK_OR_ROW_TAGS.has(node.tagName) && !hasNestedRows) {
        const txt = cleanText(node.textContent);
        if (txt) lines.push(txt);
        return;
      }

      for (const child of node.childNodes || []) {
        collect(child);
      }
    }

    collect(clone);
    return lines;
  }

  function isLinkedInJobsUrl(url) {
    try {
      const parsed = new URL(url, 'https://www.linkedin.com');
      return /linkedin\.com$/i.test(parsed.hostname) && /^\/jobs(?:\/|$)/i.test(parsed.pathname);
    } catch {
      return /^https?:\/\/[^/]*linkedin\.com\/jobs/i.test(String(url || ''));
    }
  }

  function extractJobIdFromHref(href) {
    const match = String(href || '').match(/\/jobs\/view\/(\d+)/);
    return match ? match[1] : '';
  }

  function extractJobIdFromUrl(url) {
    try {
      const parsed = new URL(url, 'https://www.linkedin.com');
      const currentJobId = parsed.searchParams.get('currentJobId');
      if (currentJobId) return currentJobId;
      return extractJobIdFromHref(parsed.pathname);
    } catch {
      return '';
    }
  }

  function isInsideLeftList(el) {
    if (!el || !el.closest) return false;
    return Boolean(
      el.closest(
        '.jobs-search-results-list, .scaffold-layout__list, [data-view-name="jobs-search-results-list"], ul.jobs-search__results-list'
      )
    );
  }

  function findDetailPaneContainer(doc) {
    const classicSelectors = [
      '.jobs-search__job-details--wrapper',
      '.jobs-details__main-content',
      '.scaffold-layout__detail',
      '.job-view-layout',
      'div[class*="jobs-details__main-content"]'
    ];

    for (const sel of classicSelectors) {
      const found = doc.querySelector(sel);
      if (found) return found;
    }

    // Modern AI-search / obfuscated SDUI fallback:
    // Anchor on the "Save" / "Apply" action buttons or "#job-details" / "About the job" outside the left list
    const buttons = Array.from(doc.querySelectorAll('button, a'));
    const saveOrApply = buttons.find((el) => {
      if (isInsideLeftList(el)) return false;
      const txt = cleanText(el.textContent).toLowerCase();
      const aria = cleanText(el.getAttribute('aria-label')).toLowerCase();
      return (
        txt === 'save' ||
        txt === 'saved' ||
        txt === 'apply' ||
        txt === 'easy apply' ||
        aria.startsWith('save ') ||
        aria.startsWith('apply to ')
      );
    });

    if (saveOrApply) {
      let cur = saveOrApply.parentElement;
      let best = null;
      for (let depth = 0; cur && cur !== doc.body && cur.tagName !== 'MAIN' && depth < 12; depth += 1) {
        // Stop before we swallow the whole 2-pane layout containing the left job list
        if (cur.querySelectorAll('a[href*="/jobs/view/"]').length > 4 || isInsideLeftList(cur)) {
          break;
        }
        const hasCompanyOrHeading =
          cur.querySelector('h1, h2, a[href*="/jobs/view/"]') &&
          (cur.querySelector('a[href*="/company/"]') || cur.textContent.length > 80);
        if (hasCompanyOrHeading && cur.querySelectorAll('button, a').length >= 2) {
          best = cur;
        }
        cur = cur.parentElement;
      }
      if (best) return best;
    }

    const main = doc.querySelector('main') || doc.body;
    return main;
  }

  function findDetailTopCard(detailPane) {
    if (!detailPane) return null;

    const classicTopCards = [
      '.job-details-jobs-unified-top-card__container--two-pane',
      '.job-details-jobs-unified-top-card',
      '.jobs-unified-top-card',
      '.top-card-layout'
    ];
    for (const sel of classicTopCards) {
      const el = detailPane.querySelector(sel);
      if (el) return el;
    }

    // Modern SDUI fallback: walk up from title or action button to the top card wrapper
    const anchor =
      detailPane.querySelector('h1') ||
      detailPane.querySelector('a[href*="/jobs/view/"]') ||
      detailPane.querySelector('h2');

    if (anchor) {
      let cur = anchor.parentElement;
      let best = cur;
      for (let depth = 0; cur && cur !== detailPane && depth < 7; depth += 1) {
        const txt = cleanText(cur.textContent);
        const hasButtons = cur.querySelector('button, a[href*="apply"], a[aria-label*="Apply"]');
        if (hasButtons && txt.length < 1500) {
          best = cur;
          // Prefer stopping right before the wrapper includes the full "About the job" description
          if (/about the job/i.test(txt)) {
            break;
          }
        }
        cur = cur.parentElement;
      }
      if (best) return best;
    }

    return detailPane;
  }

  function extractDetailTitle(topCard, detailPane) {
    const scope = topCard || detailPane;
    if (!scope) return '';

    const selectors = [
      '.job-details-jobs-unified-top-card__job-title h1',
      '.job-details-jobs-unified-top-card__job-title a',
      '.job-details-jobs-unified-top-card__job-title',
      '.jobs-unified-top-card__job-title h1',
      '.jobs-unified-top-card__job-title',
      'h1.t-24',
      'h1',
      'a[href*="/jobs/view/"]'
    ];

    for (const sel of selectors) {
      const nodes = scope.querySelectorAll(sel);
      for (const el of nodes) {
        const text = extractVisibleText(el);
        if (text && text.length >= 2 && text.length <= 160 && !/^about the job$/i.test(text)) {
          return text;
        }
      }
    }
    return '';
  }

  function extractDetailCompany(topCard, detailPane, titleText) {
    const scope = topCard || detailPane;
    if (!scope) return '';

    const classicSelectors = [
      '.job-details-jobs-unified-top-card__company-name a',
      '.job-details-jobs-unified-top-card__company-name',
      '.jobs-unified-top-card__company-name a',
      '.jobs-unified-top-card__company-name',
      '.topcard__org-name-link'
    ];
    for (const sel of classicSelectors) {
      const el = scope.querySelector(sel);
      const text = extractVisibleText(el);
      if (text && text.length >= 1) return text;
    }

    // Modern fallback: prefer visible text company/school links over image-only logo links
    const companyLinks = Array.from(scope.querySelectorAll('a[href*="/company/"], a[href*="/school/"]'));
    for (const link of companyLinks) {
      const clone = link.cloneNode(true);
      for (const n of clone.querySelectorAll('.visually-hidden, .sr-only, [class*="visually-hidden"]')) {
        n.remove();
      }
      const plainText = cleanText(clone.textContent);
      if (plainText && plainText.length >= 1 && plainText !== titleText) {
        return plainText;
      }
    }
    for (const link of companyLinks) {
      const aria = cleanText(link.getAttribute('aria-label')).replace(/\s+logo$/i, '').trim();
      if (aria && aria.length >= 1 && aria !== titleText) {
        return aria;
      }
    }

    // Fallback: look for a short text line right before the title
    if (titleText) {
      const lines = extractVisibleLines(scope);
      const titleIdx = lines.findIndex((l) => l === titleText || l.startsWith(titleText));
      if (titleIdx > 0) {
        const candidate = lines[titleIdx - 1];
        if (candidate && candidate.length <= 80 && !NOISE_LINE_RE.test(candidate)) {
          return candidate;
        }
      }
    }

    return '';
  }

  function extractDetailLocation(topCard, detailPane) {
    const scope = topCard || detailPane;
    if (!scope) return '';

    const primaryMeta = scope.querySelector(
      '.job-details-jobs-unified-top-card__primary-description-container, .jobs-unified-top-card__primary-description'
    );
    if (primaryMeta) {
      const raw = cleanText(primaryMeta.textContent);
      const parts = raw.split('·').map(cleanText).filter(Boolean);
      if (parts[0] && !/ago|applicant|clicked apply/i.test(parts[0])) {
        return parts[0];
      }
    }

    const bulletSelectors = [
      '.job-details-jobs-unified-top-card__bullet',
      '.jobs-unified-top-card__bullet',
      '.topcard__flavor--bullet'
    ];
    for (const sel of bulletSelectors) {
      const el = scope.querySelector(sel);
      const text = extractVisibleText(el);
      if (text && !/ago|applicant|clicked apply/i.test(text)) {
        return text;
      }
    }

    // Modern fallback: find any element containing "·" with "ago" / "clicked apply" / "applicant"
    const candidates = scope.querySelectorAll('span, div, p');
    for (const el of candidates) {
      if (el.children.length > 6) continue;
      const text = cleanText(el.textContent);
      if (
        text.includes('·') &&
        /(?:\d+\s+(?:minute|hour|day|week|month)s?\s+ago|reposted|clicked apply|applicant)/i.test(text)
      ) {
        const firstPart = cleanText(text.split('·')[0]);
        if (firstPart && firstPart.length <= 100 && !/ago|applicant/i.test(firstPart)) {
          return firstPart;
        }
      }
    }

    return '';
  }

  function extractInsightsAndSalary(topCard) {
    let workplaceType = '';
    let employmentType = '';
    let listedSalary = '';
    if (!topCard) return { workplaceType, employmentType, listedSalary };

    const insightEls = topCard.querySelectorAll(
      'li.job-details-jobs-unified-top-card__job-insight, .jobs-unified-top-card__job-insight, button, span, li'
    );
    for (const el of insightEls) {
      if (el.children.length > 4) continue;
      const text = extractVisibleText(el);
      if (!text || text.length > 90) continue;

      if (!workplaceType) {
        const wpMatch = text.match(WORKPLACE_RE);
        if (wpMatch && text.length < 30) workplaceType = wpMatch[1];
      }
      if (!employmentType) {
        const empMatch = text.match(EMPLOYMENT_RE);
        if (empMatch && text.length < 35) employmentType = empMatch[1];
      }
      if (!listedSalary && !/premium|applicant|connection|alumni/i.test(text)) {
        if (SALARY_VALUE_RE.test(text) && /\d/.test(text) && /(\/|yr|year|mo|hr|LPA|-|–|to)/i.test(text)) {
          listedSalary = text;
        }
      }
    }

    return { workplaceType, employmentType, listedSalary };
  }

  function extractJobDescription(detailPane, doc) {
    const scopes = detailPane && doc && detailPane !== doc ? [detailPane, doc] : [detailPane || doc];
    for (const scope of scopes) {
      if (!scope) continue;
      const descEl =
        scope.querySelector('#job-details') ||
        scope.querySelector('.jobs-description__content') ||
        scope.querySelector('.jobs-box__html-content') ||
        scope.querySelector('[class*="jobs-description"]');

      if (descEl && !isInsideLeftList(descEl)) {
        const text = cleanText(descEl.textContent);
        if (text.length > 40) return text;
      }

      // Modern fallback: find heading containing "About the job"
      const headings = scope.querySelectorAll('h2, h3, strong, span');
      for (const h of headings) {
        if (isInsideLeftList(h)) continue;
        if (/^about the job$/i.test(cleanText(h.textContent))) {
          const parentSection = h.closest('section, article, div');
          const text = cleanText(parentSection?.textContent || parentSection?.parentElement?.textContent || '');
          if (text.length > 50) return text.replace(/^about the job\s*/i, '');
        }
      }
    }

    return '';
  }

  function extractExperienceHints(title, descriptionText) {
    const combined = `${title || ''} ${descriptionText || ''}`;
    const matches = combined.match(/\b\d{1,2}\s*(?:\+|[-–to]+\s*\d{1,2})?\s*(?:years?|yrs?)(?:\s+of\s+experience)?\b/gi);
    if (matches && matches.length > 0) {
      return Array.from(new Set(matches.slice(0, 3))).join(', ');
    }
    return '';
  }

  function isVerticalFlowContainer(el) {
    if (!el || typeof getComputedStyle !== 'function') return true;
    const style = getComputedStyle(el);
    const display = style.display || '';
    if (display === 'block' || display === 'flow-root') return true;
    if (display.includes('flex')) {
      return style.flexDirection === 'column' || style.flexDirection === 'column-reverse';
    }
    return false;
  }

  function isNormalFlowRow(el) {
    if (!el || typeof getComputedStyle !== 'function') return true;
    const style = getComputedStyle(el);
    if (style.position === 'absolute' || style.position === 'fixed') return false;
    if (style.float && style.float !== 'none') return false;
    if (el.getBoundingClientRect) {
      const rect = el.getBoundingClientRect();
      if (rect.height === 0) return false;
    }
    return true;
  }

  function findDetailInsertionAnchor(topCard, detailPane) {
    const scope = topCard || detailPane;
    if (!scope) return { container: null, referenceNode: null, position: 'append' };

    // Prefer inserting right after the Apply / Save row when its parent is normal vertical flow
    const actionButtons = Array.from(scope.querySelectorAll('button, a'));
    const saveBtn = actionButtons.find((el) => /^(save|saved)$/i.test(cleanText(el.textContent)));
    const applyBtn = actionButtons.find((el) => /^(apply|easy apply)$/i.test(cleanText(el.textContent)));
    const targetBtn = saveBtn || applyBtn;

    if (targetBtn) {
      let row = targetBtn.parentElement;
      for (let i = 0; row && row !== scope && i < 6; i += 1) {
        const containsBoth =
          (!applyBtn || row.contains(applyBtn)) && (!saveBtn || row.contains(saveBtn));
        const hasActionGroup = row.classList?.contains('jobs-s-apply') || containsBoth;

        if (
          hasActionGroup &&
          isNormalFlowRow(row) &&
          row.parentElement &&
          isVerticalFlowContainer(row.parentElement)
        ) {
          return {
            container: row.parentElement,
            referenceNode: row.nextSibling,
            position: 'before'
          };
        }
        row = row.parentElement;
      }
    }

    // Fallback: if topCard itself has a vertical-flow parent (detailPane), place right after topCard
    if (
      topCard &&
      detailPane &&
      topCard !== detailPane &&
      topCard.parentElement &&
      isNormalFlowRow(topCard) &&
      isVerticalFlowContainer(topCard.parentElement)
    ) {
      return {
        container: topCard.parentElement,
        referenceNode: topCard.nextSibling,
        position: 'before'
      };
    }

    return { container: scope, referenceNode: null, position: 'append' };
  }

  function extractDetailJob(doc = document, currentUrl = '') {
    if (!doc) return null;
    const detailPane = findDetailPaneContainer(doc);
    if (!detailPane) return null;

    const topCard = findDetailTopCard(detailPane);
    const title = extractDetailTitle(topCard, detailPane);
    const company = extractDetailCompany(topCard, detailPane, title);
    if (!title || !company) return null;

    const location = extractDetailLocation(topCard, detailPane);
    const { workplaceType, employmentType, listedSalary } = extractInsightsAndSalary(topCard);
    const descriptionSnippet = extractJobDescription(detailPane, doc).slice(0, 1800);
    const experienceHints = extractExperienceHints(title, descriptionSnippet);

    const titleLink = topCard?.querySelector('a[href*="/jobs/view/"]');
    const jobId =
      extractJobIdFromHref(titleLink?.getAttribute('href')) ||
      extractJobIdFromUrl(currentUrl) ||
      `${company}::${title}::${location}`.toLowerCase();

    const anchor = findDetailInsertionAnchor(topCard, detailPane);

    return {
      jobId,
      title,
      company,
      location,
      workplaceType,
      employmentType,
      listedSalary,
      experienceHints,
      descriptionSnippet,
      topCardEl: topCard,
      detailPaneEl: detailPane,
      anchor
    };
  }

  function findJobCards(doc = document) {
    const seen = new Set();
    const cards = [];

    const classicContainers = doc.querySelectorAll(
      'li[data-occludable-job-id], div.job-card-container, li.jobs-search-results__list-item'
    );
    for (const el of classicContainers) {
      // Avoid double-counting nested div.job-card-container inside li[data-occludable-job-id]
      if (el.parentElement?.closest('li[data-occludable-job-id], li.jobs-search-results__list-item')) {
        continue;
      }
      if (!seen.has(el)) {
        seen.add(el);
        cards.push(el);
      }
    }

    if (cards.length > 0) return cards;

    // Modern SDUI fallback: find repeating list items with job links in the left results list
    const detailPane = findDetailPaneContainer(doc);
    const jobLinks = doc.querySelectorAll('a[href*="/jobs/view/"]');
    for (const link of jobLinks) {
      if (detailPane && detailPane.contains(link) && detailPane !== doc.body && detailPane.tagName !== 'MAIN') {
        continue;
      }
      const card =
        link.closest('[data-view-name="job-card"]') ||
        link.closest('[data-job-id]') ||
        link.closest('li') ||
        link.closest('[role="listitem"]');
      if (card && !seen.has(card)) {
        // Make sure it's not a huge wrapper containing multiple job cards
        if (card.querySelectorAll('a[href*="/jobs/view/"]').length <= 2) {
          seen.add(card);
          cards.push(card);
        }
      }
    }

    return cards;
  }

  function extractCardJob(cardEl) {
    if (!cardEl) return null;

    const titleEl =
      cardEl.querySelector('a.job-card-list__title--link') ||
      cardEl.querySelector('a.job-card-container__link') ||
      cardEl.querySelector('.job-card-list__title') ||
      cardEl.querySelector('a[href*="/jobs/view/"]');

    const title = extractVisibleText(titleEl);
    if (!title) return null;

    let company = '';
    const companySelectors = [
      '.job-card-container__primary-description',
      '.artdeco-entity-lockup__subtitle',
      '[class*="company-name"]'
    ];
    for (const sel of companySelectors) {
      const el = cardEl.querySelector(sel);
      const text = extractVisibleText(el);
      if (text && text !== title && !NOISE_LINE_RE.test(text)) {
        company = text;
        break;
      }
    }

    let location = '';
    const locationSelectors = [
      '.job-card-container__metadata-wrapper li',
      '.job-card-container__metadata-item',
      '.artdeco-entity-lockup__caption li',
      '.artdeco-entity-lockup__caption'
    ];
    for (const sel of locationSelectors) {
      const el = cardEl.querySelector(sel);
      const text = extractVisibleText(el);
      if (text && text !== title && text !== company && !NOISE_LINE_RE.test(text)) {
        location = text.split('·')[0].trim();
        break;
      }
    }

    // Structural line fallback for obfuscated SDUI job cards (like Accenture/Wipro cards in screenshot)
    if (!company || !location) {
      const lines = extractVisibleLines(cardEl).filter((l) => l && !NOISE_LINE_RE.test(l));

      const titleIdx = lines.findIndex((l) => l === title || l.includes(title));
      const startIdx = titleIdx >= 0 ? titleIdx + 1 : 0;

      for (let i = startIdx; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line || line === title) continue;
        if (!company) {
          company = line;
          continue;
        }
        if (!location && line !== company) {
          location = line.split('·')[0].trim();
          break;
        }
      }
    }

    if (!company) return null;

    const jobId =
      cardEl.getAttribute('data-occludable-job-id') ||
      cardEl.getAttribute('data-job-id') ||
      cardEl.querySelector('[data-job-id]')?.getAttribute('data-job-id') ||
      extractJobIdFromHref(titleEl?.getAttribute('href')) ||
      `${company}::${title}::${location}`.toLowerCase();

    const insertContainer =
      cardEl.querySelector('.artdeco-entity-lockup__content') ||
      cardEl.querySelector('.job-card-container__content-wrapper') ||
      titleEl?.parentElement?.parentElement ||
      cardEl;

    return {
      jobId,
      title,
      company,
      location,
      cardEl,
      insertContainer
    };
  }

  const exported = {
    cleanText,
    extractVisibleText,
    isLinkedInJobsUrl,
    extractJobIdFromUrl,
    extractJobIdFromHref,
    findDetailPaneContainer,
    findDetailTopCard,
    extractDetailJob,
    findJobCards,
    extractCardJob
  };

  root.LSF = Object.assign(root.LSF || {}, { dom: exported });
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
