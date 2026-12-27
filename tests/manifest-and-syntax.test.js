import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');

test('manifest.json is valid MV3 and all referenced files exist', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.name);
  assert.ok(manifest.background?.service_worker);
  assert.equal(manifest.background?.type, 'module');
  assert.ok(manifest.action?.default_popup);
  assert.ok(manifest.options_ui?.page);

  const filesToCheck = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    manifest.options_ui.page.split('?')[0],
    ...Object.values(manifest.icons || {}),
    ...Object.values(manifest.action?.default_icon || {}),
    ...(manifest.content_scripts || []).flatMap((cs) => cs.js || [])
  ];

  for (const rel of filesToCheck) {
    const full = path.join(ROOT, rel);
    assert.ok(fs.existsSync(full), `Missing file referenced in manifest.json: ${rel}`);
  }
});

test('all JS files parse cleanly with node --check and content scripts avoid innerHTML (Trusted Types safe)', () => {
  const jsFiles = [
    'src/shared/constants.js',
    'src/shared/constants-esm.js',
    'src/shared/cache.js',
    'src/shared/gemini-client.js',
    'src/background/service-worker.js',
    'src/content/linkedin-dom.js',
    'src/content/salary-ui.js',
    'src/content/content.js',
    'src/popup/popup.js'
  ];

  for (const rel of jsFiles) {
    const full = path.join(ROOT, rel);
    execFileSync(process.execPath, ['--check', full]);
  }

  const contentScripts = [
    'src/shared/constants.js',
    'src/content/linkedin-dom.js',
    'src/content/salary-ui.js',
    'src/content/content.js'
  ];

  for (const rel of contentScripts) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/\binnerHTML\b/.test(src), false, `Forbidden innerHTML usage found in ${rel}`);
  }
});
