#!/usr/bin/env node
'use strict';
// Required P0 gate: a fixed safety core PLUS every touched-area regression.
// Never sample, cap, or silently skip a matching test. The 2,400+ test full
// release-control suite still runs independently as an advisory PR signal.
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {selectTests}=require('./pruebas-del-area.cjs');
const MANDATORY=[
  'test/venta-durable-deficit.test.js', // strict sale ACK + rollback + physical deficit
  'test/realtime-sale-ack-barrier.test.cjs', // no broadcast before durable ACK
  'test/commission-partial-balance.test.js', // finance and payout CAS
  'test/p0-durable-stock-adjustment.test.cjs', // inventory delta and persistence
  'test/pin-owner-integrity.test.js', // authorized identity
  'test/sala-sigue-licencia.test.js', // same license -> same notebook
  'test/sync3-head-causal-gap.test.cjs', // causal sync without losing facts
  'test/p0-peeronly-large-no-duplicate.test.cjs', // dedup/large frame
  'test/p0-sales-atomic-idb-webkit-browser.test.cjs', // real browser transaction CAS
  'test/p0-v680-quota-recovery.test.cjs', // confirmed sale quota rescue
  'test/entry-assets.test.cjs', // exact generated JS and CSS
  'test/manifest-css-canonical.test.cjs', // exact deployed bytes
  // P0: these are not just touched-area advisory checks; always run.
  'test/p0-belen-idb-live-browser.test.cjs', // cross-tab stale observation and ACK
  'test/p0-belen-payment-intent-idb.test.cjs', // durable generation CAS
  'test/p0-plan-consolidated-1209.test.cjs',
  'test/p0-plan-consolidated-browser-1209.test.cjs',
  'test/p0-shell-seal-merged-history.test.cjs',
  'test/p0-v970-credit-custody.test.cjs',
  'test/p0-v970-credit-demo-app.test.cjs',
  'test/p0-v970-credit-real-ledger.test.cjs',
  'test/p0-commerce-integrity.test.cjs', // exact ledger projection and native IDB regressions
  'test/p0-business-guards-selection.test.cjs', // guard the mandatory gate itself
  'test/p0-sw-identity-protocol.test.cjs', // stale/silent SW, both reply channels
  'test/p0-pin-activation-adoption.test.cjs', // queued takeover during activation and old identity query
  'test/e2-sw-real-browser.test.cjs', // native Chromium/WebKit, PIN-only adoption
  'test/p0-sw-document-affinity.test.cjs', // no mixed assets across controller takeovers
  'test/p0-sw-install-manifest.test.cjs', // reject corrupt or incomplete release identity before activation
  'test/v448-golden-generation.test.js', // cache generation and channel isolation
  'test/p0-commission-month-guard.test.cjs', // past own/counter month and per-product summary
  'test/p0-commission-retro-zero-split.test.cjs', // recorded historical adjustments, no invented facts
  'test/dashboard-settlement-corrections.test.js', // monthly payable, no duplicate adjustments
  'test/p0-belen-commissions-all-dates.test.cjs', // Belén 1AAA: both UIs, full history, optional dates, exact split
  'test/p0-commissions-historical-own-month-summary.test.cjs', // no split means month still visible
  'test/commissions-period.test.js', // historical split still payable only in correct period
  'test/p0-v681-commissions-autoperiod.test.cjs', // no silent month jump after a fresh sale
  'test/p0-v683-commissions-month-race.test.cjs', // stale months cannot repaint money
  'test/p0-failed-sale-must-not-mirror-stale.test.cjs', // failed CAS never mirrors stale sale
  'test/p0-idb-closed-handle-reopen-sale.test.cjs', // one bounded reopen, strict CAS retained
  'test/p0-single-device-sale-browser-ack.test.cjs' // no double receipt on slow mobile save
];
function selectP0Tests(changed,root=process.cwd()){
  const tests=new Set([...MANDATORY,...selectTests(changed,root)]);
  const missing=[...tests].filter(f=>!fs.existsSync(path.join(root,f)));
  if(missing.length) throw Error('Missing P0 or touched-area tests: '+missing.join(', '));
  return [...tests].sort();
}
if(require.main===module){
  const [base,head]=process.argv.slice(2);
  if(!base||!head)throw Error('Usage: p0-hotfix-tests.cjs BASE_SHA HEAD_SHA');
  const changed=execFileSync('git',['diff','--name-only',base,head],{encoding:'utf8'}).trim().split(/\r?\n/).filter(Boolean);
  const tests=selectP0Tests(changed);
  if(!tests.length)throw Error('Refusing empty P0 gate');
  process.stdout.write(tests.join('\n')+'\n');
}
module.exports={MANDATORY,selectP0Tests};
