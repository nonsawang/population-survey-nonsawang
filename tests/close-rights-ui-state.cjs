const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

(async () => {
  const { deriveCloseRightsUiState, playCloseNotificationTone } = await import(
    '../lib/close-rights-ui-state.mjs'
  );

  // 1. IDLE (unsaved today) — neutral, NOT scary red, identity collapsed
  const sIdle = deriveCloseRightsUiState({
    kpi: 'THAI_MED',
    serviceKind: 'massage',
    detail: { hasTodayService: false, isApproved: false, isImported: false },
  });
  assert.equal(sIdle.phase, 'idle');
  assert.equal(sIdle.shouldCollapseIdentity, true);
  assert.equal(sIdle.steps[0].state, 'active');
  assert.equal(sIdle.steps[1].state, 'pending');
  assert.equal(sIdle.steps[3].state, 'pending');
  assert.ok(sIdle.badge.text.includes('ยังไม่บันทึก'));

  // 2. IDLE (saved draft, awaiting approval)
  const sDraft = deriveCloseRightsUiState({
    kpi: 'THAI_MED',
    serviceKind: 'herbal',
    detail: { hasTodayService: true, isApproved: false, isImported: false },
  });
  assert.equal(sDraft.phase, 'idle');
  assert.equal(sDraft.shouldCollapseIdentity, false);
  assert.equal(sDraft.steps[0].state, 'done');
  assert.equal(sDraft.steps[0].sub, 'จ่ายยาสมุนไพร');
  assert.equal(sDraft.steps[1].state, 'active');

  // 3. WORKING (waiting for VN) + slowWarning threshold at 45s
  const sWorkingFast = deriveCloseRightsUiState({
    kpi: 'HEP',
    detail: { hasTodayHep: true, isApproved: true, isImported: false },
    elapsedSec: 44,
  });
  assert.equal(sWorkingFast.phase, 'working');
  assert.equal(sWorkingFast.slowWarning, false);
  assert.equal(sWorkingFast.steps[2].state, 'working');
  assert.ok(sWorkingFast.nextAction.includes('44 วิ'));

  const sWorkingSlow = deriveCloseRightsUiState({
    kpi: 'HEP',
    detail: { hasTodayHep: true, isApproved: true, isImported: false },
    elapsedSec: 45,
  });
  assert.equal(sWorkingSlow.phase, 'working');
  assert.equal(sWorkingSlow.slowWarning, true);
  assert.ok(sWorkingSlow.nextAction.includes('นานกว่าปกติ'));

  // 4. WORKING (awaitingVn pre-queued close intent)
  const sAwaitingVn = deriveCloseRightsUiState({
    kpi: 'THAI_MED',
    serviceKind: 'massage',
    detail: { hasTodayService: true, isApproved: true, isImported: false },
    intent: { id: 'i1', state: 'pending', vn: '', awaitingVn: true },
    elapsedSec: 9,
  });
  assert.equal(sAwaitingVn.phase, 'working');
  assert.ok(sAwaitingVn.badge.text.includes('ออก VN + ปิดสิทธิ์'));

  // 5. VERIFY (FOBT imported, waiting for card verification)
  const sVerify = deriveCloseRightsUiState({
    kpi: 'FOBT',
    readiness: { canRequest: true },
    detail: { hasTodayFit: true, isApproved: true, isPrepared: true, isImported: true, vn: '691230101122' },
    matched: false,
  });
  assert.equal(sVerify.phase, 'verify');
  assert.equal(sVerify.shouldCollapseIdentity, false);
  assert.equal(sVerify.steps[2].state, 'done');
  assert.ok(sVerify.steps[2].sub.includes('101122'));

  const sVerifyMatched = deriveCloseRightsUiState({
    kpi: 'FOBT',
    readiness: { canRequest: true },
    detail: { hasTodayFit: true, isApproved: true, isPrepared: true, isImported: true, vn: '691230101122' },
    matched: true,
  });
  assert.equal(sVerifyMatched.phase, 'verify');
  assert.equal(sVerifyMatched.shouldCollapseIdentity, true);

  // 6. DONE (written with Authen Code)
  const sDone = deriveCloseRightsUiState({
    kpi: 'THAI_MED',
    serviceKind: 'massage',
    detail: { hasTodayService: true, isApproved: true, isImported: true, vn: '691230101122' },
    intent: { id: 'i1', state: 'written', vn: '691230101122', authenCode: 'EP2662999001' },
  });
  assert.equal(sDone.phase, 'done');
  assert.equal(sDone.shouldCollapseIdentity, true);
  assert.equal(sDone.steps[3].state, 'done');
  assert.equal(sDone.steps[3].sub, 'EP2662999001');

  // 7. ERROR (LAN sync failed + reconcile)
  const sErr = deriveCloseRightsUiState({
    kpi: 'THAI_MED',
    detail: { hasTodayService: true, isApproved: false, isImported: false, syncStatus: 'failed', syncError: 'SPLIT_KIND_LEDGER_MIGRATION_REQUIRED' },
  });
  assert.equal(sErr.phase, 'error');
  assert.equal(sErr.steps[1].state, 'error');
  assert.ok(sErr.nextAction.includes('SPLIT_KIND_LEDGER_MIGRATION_REQUIRED'));

  const sReconcile = deriveCloseRightsUiState({
    kpi: 'HEP',
    detail: { hasTodayHep: true, isApproved: true, isImported: true, vn: '691230101122' },
    intent: { id: 'i2', state: 'reconcile', vn: '691230101122' },
  });
  assert.equal(sReconcile.phase, 'error');
  assert.equal(sReconcile.steps[3].state, 'error');
  assert.ok(sReconcile.nextAction.includes('ห้ามกดส่งซ้ำ'));

  // 8. playCloseNotificationTone is SSR-safe (never throws in Node)
  assert.doesNotThrow(() => playCloseNotificationTone('success'));
  assert.doesNotThrow(() => playCloseNotificationTone('error'));

  // 9. Babel parse checks on all modified files
  for (const rel of [
    'lib/close-rights-ui-state.mjs',
    'components/CloseRightsReview.jsx',
    'app/thai-med/page.js',
    'app/screening/page.js',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(rel), { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }

  console.log('PASS: close-rights-ui-state');
})().catch((err) => {
  console.error('FAIL:', err);
  process.exitCode = 1;
});
