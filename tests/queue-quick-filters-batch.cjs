const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');

async function runTests() {
  const qf = await import(pathToFileURL(path.join(root, 'lib/queue-quick-filters.mjs')).href);

  // 1. Bangkok today & toggle helpers
  const fixedNow = new Date('2026-12-28T03:00:00Z'); // 10:00 ICT
  assert.equal(qf.bangkokTodayIso(fixedNow), '2026-12-28');
  assert.equal(qf.isTodayFilterActive('2026-12-28', '2026-12-28', '2026-12-28'), true);
  assert.equal(qf.isTodayFilterActive('2026-12-28', '', '2026-12-28'), false);
  assert.deepEqual(qf.toggleTodayDateRange('', '', '2026-12-28'), {
    dateFrom: '2026-12-28',
    dateTo: '2026-12-28',
  });
  assert.deepEqual(qf.toggleTodayDateRange('2026-12-28', '2026-12-28', '2026-12-28'), {
    dateFrom: '',
    dateTo: '',
  });

  // 2. Thai Med batch approve filtering (dedupe, temp P- skip, bad date drop, cap)
  const batchRes = qf.filterBatchApprovableThaiMed([
    { personId: '0020117', screenDate: '2026-12-28' },
    { personId: '0020117', screenDate: '2026-12-28' }, // duplicate
    { personId: 'P-temp-1', screenDate: '2026-12-28' }, // temp skipped
    { personId: '0006424', screenDate: 'bad-date' }, // invalid dropped
    { personId: '0006424', screenDate: '2026-12-27T10:00:00Z' },
  ]);
  assert.deepEqual(batchRes.valid, [
    { personId: '0020117', screenDate: '2026-12-28' },
    { personId: '0006424', screenDate: '2026-12-27' },
  ]);
  assert.equal(batchRes.skippedTemp, 1);

  const many = Array.from({ length: 120 }, (_, i) => ({
    personId: String(1000000 + i),
    screenDate: '2026-12-28',
  }));
  assert.equal(qf.filterBatchApprovableThaiMed(many, 100).valid.length, 100);

  // 3. Static privacy guard on Thai Med batch_approve
  const thaiMedRoute = fs.readFileSync(path.join(root, 'app/api/thai-med/route.js'), 'utf8');
  const batchIdx = thaiMedRoute.indexOf("if (action === 'batch_approve')");
  assert.ok(batchIdx > 0, 'batch_approve handler missing');
  const batchBlock = thaiMedRoute.slice(batchIdx, batchIdx + 1800);
  assert.ok(batchBlock.includes('maskedCid:'));
  assert.ok(!/\bcid\s*:/.test(batchBlock), 'Raw cid must not be logged in batch_approve');

  // 4. Babel JSX parse checks
  for (const rel of [
    'app/api/thai-med/route.js',
    'components/ThaiMedHosxpQueue.jsx',
    'components/FitScreeningHosxpQueue.jsx',
    'components/HepScreeningHosxpQueue.jsx',
    'components/DentalScreeningHosxpQueue.jsx',
    'components/Screening2570HosxpQueue.jsx',
    'app/hosxp-review/page.js',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    babel.parseSync(src, { filename: rel, presets: [require.resolve('next/babel')] });
  }

  console.log('PASS: queue-quick-filters-batch');
}

runTests().catch((err) => {
  console.error('FAIL:', err);
  process.exitCode = 1;
});
