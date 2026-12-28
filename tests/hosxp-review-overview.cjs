const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');

async function runTests() {
  const mod = await import(pathToFileURL(path.join(root, 'lib/hosxp-review-overview.mjs')).href);
  const { OVERVIEW_QUEUE_DEFS, buildHosxpReviewOverview } = mod;

  assert.equal(OVERVIEW_QUEUE_DEFS.length, 7);

  // 1. Empty / loading state
  const empty = buildHosxpReviewOverview({});
  assert.equal(empty.queues.length, 7);
  assert.equal(empty.totals.loadedCount, 0);
  assert.equal(empty.totals.totalSources, 7);
  assert.equal(empty.totals.actionable, 0);
  assert.ok(empty.queues.every((q) => q.loaded === false && q.sublabel === 'กำลังโหลด...'));

  // 2. Partial data (only FIT and Dental loaded)
  const partial = buildHosxpReviewOverview({
    'fit-queue': { ok: true, summary: { pendingAll: 3, queuedForLan: 2, invalidCid: 1, imported: 10 }, items: [{ cid: '1459900344108' }] },
    'dental-queue': { ok: true, counts: { draft: 5, approved: 1, failed: 0, synced: 8 } },
  });
  assert.equal(partial.totals.loadedCount, 2);
  assert.equal(partial.byTabId['fit-queue'].badgeCount, 4); // 3 + 1
  assert.equal(partial.byTabId['fit-queue'].badgeTone, 'danger');
  assert.equal(partial.byTabId['dental-queue'].badgeCount, 5);
  assert.equal(partial.byTabId['dental-queue'].badgeTone, 'primary');
  assert.equal(partial.byTabId['hep-queue'].loaded, false);
  assert.equal(partial.categories.services.actionable, 9);
  assert.equal(partial.categories.services.failed, 1);
  assert.equal(partial.categories.services.queued, 3);
  assert.equal(partial.categories.services.badgeTone, 'danger');
  assert.equal(partial.categories.population.actionable, 0);

  // Ensure zero raw PII leaks into overview output
  assert.ok(!JSON.stringify(partial).includes('1459900344108'));

  // 3. Full payload across all 7 queues including referral overdue vs detected (no double-counting)
  const full = buildHosxpReviewOverview({
    'screening-2570': { ok: true, summary: { pendingSync: 2, approvedForLan: 1, lanConflict: 0, synced: 20 } },
    'fit-queue': { ok: true, summary: { pendingAll: 3, queuedForLan: 0, invalidCid: 0, imported: 5 } },
    'hep-queue': { ok: true, summary: { pendingSync: 4, approvedForLan: 2, lanConflict: 1, synced: 6 } },
    'dental-queue': { ok: true, counts: { draft: 0, approved: 3, failed: 0, synced: 12 } },
    'thai-med-queue': { ok: true, counts: { draft: 2, approved: 1, failed: 0, synced: 4 } },
    'referral-tracker': { ok: true, summary: { detected: 2, overdueCount: 3, slipIssued: 1, appointed: 1, confirmed: 0, treated: 1 } },
    'new-person-queue': { ok: true, counts: { ready: 2, needsFix: 1, approved: 1, failed: 1, synced: 9 } },
  });
  assert.equal(full.totals.loadedCount, 7);
  // Referral badgeCount uses overdue (3) when overdue > 0, NOT detected+overdue (5)
  assert.equal(full.byTabId['referral-tracker'].badgeCount, 3);
  assert.equal(full.byTabId['referral-tracker'].badgeTone, 'danger');
  assert.equal(full.byTabId['referral-tracker'].sublabel, 'เกินกำหนด 3 • รอใบ 2');
  assert.equal(full.byTabId['dental-queue'].badgeCount, 0);
  assert.equal(full.byTabId['dental-queue'].sublabel, 'รอ LAN ส่ง 3 ราย');
  assert.equal(full.byTabId['new-person-queue'].pending, 3); // 2 ready + 1 needsFix
  assert.equal(full.byTabId['new-person-queue'].badgeCount, 4); // 3 + 1 failed
  assert.equal(full.categories.services.actionable, 2 + 3 + 5 + 0 + 2 + 3); // 15
  assert.equal(full.categories.services.failed, 1 + 3); // 4
  assert.equal(full.categories.population.actionable, 4);
  assert.equal(full.categories.population.failed, 1);
  assert.equal(full.totals.actionable, 19);
  assert.equal(full.totals.failed, 5);
  assert.equal(full.totals.queued, 1 + 0 + 2 + 3 + 1 + 2 + 1); // 10
  assert.equal(full.totals.overdueReferrals, 3);

  // 4. Referral with detected only (no overdue) => warning tone
  const refPending = buildHosxpReviewOverview({
    'referral-tracker': { ok: true, summary: { detected: 2, overdueCount: 0, slipIssued: 0, appointed: 0, confirmed: 0, treated: 0 } },
  });
  assert.equal(refPending.byTabId['referral-tracker'].badgeCount, 2);
  assert.equal(refPending.byTabId['referral-tracker'].badgeTone, 'warning');
  assert.equal(refPending.byTabId['referral-tracker'].sublabel, 'รอออกใบส่งตัว 2');

  // 5. All zero => clean all-clear state
  const clear = buildHosxpReviewOverview({
    'screening-2570': { ok: true, summary: {} },
    'fit-queue': { ok: true, summary: {} },
    'hep-queue': { ok: true, summary: {} },
    'dental-queue': { ok: true, counts: {} },
    'thai-med-queue': { ok: true, counts: {} },
    'referral-tracker': { ok: true, summary: {} },
    'new-person-queue': { ok: true, counts: {} },
  });
  assert.equal(clear.totals.actionable, 0);
  assert.equal(clear.totals.failed, 0);
  assert.equal(clear.totals.loadedCount, 7);
  assert.equal(clear.categories.services.badgeTone, 'none');
  assert.ok(clear.byTabId['thai-med-queue'].sublabel.includes('ไม่มีคิวค้าง'));

  // 6. Babel JSX parse checks
  for (const rel of ['components/HosxpReviewOverviewBar.jsx', 'app/hosxp-review/page.js']) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    babel.parseSync(src, { filename: rel, presets: [require.resolve('next/babel')] });
  }

  console.log('PASS: hosxp-review-overview');
}

runTests().catch((err) => {
  console.error('FAIL:', err);
  process.exitCode = 1;
});
