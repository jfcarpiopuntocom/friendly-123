const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('Ola E: avanzado-extra and backup-scheduler have zero bare alert/confirm/prompt calls', () => {
  const avanzado = fs.readFileSync(path.join(ROOT, 'docs', 'avanzado-extra.js'), 'utf8');
  const backup = fs.readFileSync(path.join(ROOT, 'docs', 'backup-scheduler.js'), 'utf8');

  const bareAvanzado = avanzado.split('\n').filter((line) => {
    const t = line.trim();
    if (!t || t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.endsWith('*/')) return false;
    if (/try\s*\{\s*(?:return Promise\.resolve\()?(alert|confirm|prompt)\(/.test(t)) return false;
    if (/typeof window\.oc(?:Alert|Confirm|Prompt)/.test(t)) return false;
    return /(?:^|[^\w.$])(alert|confirm|prompt)\s*\(/.test(t);
  });
  assert.deepEqual(bareAvanzado, [], 'avanzado-extra.js still has bare native dialogs: ' + bareAvanzado.join('\n'));

  const bareBackup = backup.split('\n').filter((line) => {
    const t = line.trim();
    if (!t || t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.endsWith('*/')) return false;
    if (/try\s*\{\s*alert\(/.test(t)) return false;
    return /(?:^|[^\w.$])(alert|confirm|prompt)\s*\(/.test(t);
  });
  assert.deepEqual(bareBackup, [], 'backup-scheduler.js still has bare native dialogs: ' + bareBackup.join('\n'));
});

test('Ola E: avanzado-extra exposes non-recursive _avPrompt with password masking and focus restore', () => {
  const avanzado = fs.readFileSync(path.join(ROOT, 'docs', 'avanzado-extra.js'), 'utf8');
  assert.match(avanzado, /window\.ocPrompt !== _avPrompt/, 'self-recursion guard on window.ocPrompt');
  assert.match(avanzado, /o\.tipo === "password" \? "password" : "text"/, 'password input masking');
  assert.match(avanzado, /setAttribute\("aria-modal", "true"\)/, 'accessible modal dialog');
  assert.match(avanzado, /origen\.focus\(\)/, 'focus restored to trigger');
  assert.match(avanzado, /_avPrompt\([\s\S]{0,200}tipo:\s*"password"/, 'backup key and PIN prompts use password mode');
});

test('Ola E: backup-scheduler localizes alerts in ES/EN and routes through ocAlert', () => {
  const backup = fs.readFileSync(path.join(ROOT, 'docs', 'backup-scheduler.js'), 'utf8');
  assert.match(backup, /function _bsAlert\(en, es\)/, '_bsAlert helper exists');
  assert.match(backup, /typeof window\.ocAlert === "function"/, 'routes through window.ocAlert');
  assert.match(backup, /Elige al menos un canal/, 'Spanish localization present');
});

test('Ola E: sync-realtime and sync-watchdog pause periodic intervals while document.hidden', () => {
  const realtime = fs.readFileSync(path.join(ROOT, 'docs', 'sync-realtime.js'), 'utf8');
  const watchdog = fs.readFileSync(path.join(ROOT, 'docs', 'sync-watchdog.js'), 'utf8');

  assert.match(realtime, /setInterval\(function \(\) \{\s*if \(typeof document !== "undefined" && document\.hidden\) return;\s*drenarPendientesYjs\(\);\s*\}, 2000\)/, 'sync-realtime pauses 2s drain when hidden');
  assert.match(watchdog, /_snapTimer = setInterval\(function \(\) \{\s*if \(typeof document !== "undefined" && document\.hidden\) return;\s*guardarSnapshot\(\);/, 'sync-watchdog pauses snapshots when hidden');
  assert.match(watchdog, /_checkTimer = setInterval\(function \(\) \{\s*if \(typeof document !== "undefined" && document\.hidden\) return;/, 'sync-watchdog pauses consistency check when hidden');
  assert.match(watchdog, /addEventListener\("visibilitychange"/, 'sync-watchdog resumes check on visibilitychange');
});
