import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeText,
  extractExperienceBucket,
  buildJobCacheKeys,
  getCachedSalary,
  setCachedSalary,
  pruneExpiredEntries
} from '../src/shared/cache.js';

test('normalizeText trims and collapses spaces', () => {
  assert.equal(normalizeText('  Accenture   in   India \n '), 'accenture in india');
});

test('extractExperienceBucket detects numeric years and seniority keywords', () => {
  assert.equal(extractExperienceBucket('Looking for 0-2 years experience'), 'exp:0-2');
  assert.equal(extractExperienceBucket('3+ yrs in Java backend'), 'exp:3-5');
  assert.equal(extractExperienceBucket('Senior Software Engineer'), 'exp:senior');
  assert.equal(extractExperienceBucket('SOLUTION ARCHITECT L1'), 'exp:lead');
  assert.equal(extractExperienceBucket('Custom Software Engineer'), '');
});

test('buildJobCacheKeys differentiates experience levels while sharing baseKey', () => {
  const junior = buildJobCacheKeys({
    title: 'Software Engineer',
    company: 'Accenture in India',
    location: 'Noida, India',
    experienceHints: '1-2 years'
  });
  const senior = buildJobCacheKeys({
    title: 'Software Engineer',
    company: 'Accenture in India',
    location: 'Noida, India',
    experienceHints: '6-8 years'
  });

  assert.equal(junior.baseKey, senior.baseKey);
  assert.notEqual(junior.exactKey, senior.exactKey);
});

test('setCachedSalary and getCachedSalary handle TTL and maxEntries eviction', () => {
  const now = 1_000_000;
  let cache = {};

  const k1 = buildJobCacheKeys({ title: 'Role 1', company: 'Co', location: 'Noida' });
  const k2 = buildJobCacheKeys({ title: 'Role 2', company: 'Co', location: 'Chennai' });
  const k3 = buildJobCacheKeys({ title: 'Role 3', company: 'Co', location: 'Gurugram' });

  cache = setCachedSalary(cache, k1, { formattedRange: '₹6L – ₹10L / yr' }, now - 500, 10_000, 2);
  cache = setCachedSalary(cache, k2, { formattedRange: '₹8L – ₹12L / yr' }, now - 200, 10_000, 2);
  cache = setCachedSalary(cache, k3, { formattedRange: '₹10L – ₹15L / yr' }, now, 10_000, 2);

  // Max entries = 2, so k1 (oldest) should be evicted
  assert.equal(getCachedSalary(cache, k1, now, 10_000), null);
  assert.equal(getCachedSalary(cache, k2, now, 10_000)?.entry.data.formattedRange, '₹8L – ₹12L / yr');
  assert.equal(getCachedSalary(cache, k3, now, 10_000)?.entry.data.formattedRange, '₹10L – ₹15L / yr');

  // Expired entries are pruned
  const pruned = pruneExpiredEntries(cache, now + 20_000, 10_000);
  assert.deepEqual(pruned, {});

  // allowStale returns cached entry even after TTL expiry
  const staleHit = getCachedSalary(cache, k3, now + 20_000, 10_000, { allowStale: true });
  assert.equal(staleHit?.entry.data.formattedRange, '₹10L – ₹15L / yr');
  assert.equal(staleHit?.isStale, true);

  // allowBroad matches city-less / country-level key fallback
  const diffCity = buildJobCacheKeys({ title: 'Role 3', company: 'Co', location: 'Pune, India' });
  const k3India = buildJobCacheKeys({ title: 'Role 3', company: 'Co', location: 'Gurugram, India' });
  const broadCache = setCachedSalary({}, k3India, { formattedRange: '₹11L – ₹16L / yr' }, now, 10_000, 10);
  assert.equal(getCachedSalary(broadCache, diffCity, now, 10_000), null);
  assert.equal(getCachedSalary(broadCache, diffCity, now, 10_000, { allowBroad: true })?.entry.data.formattedRange, '₹11L – ₹16L / yr');
});
