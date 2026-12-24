const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function makeValidCid(prefix12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(prefix12[i]) * (13 - i);
  return prefix12 + String((11 - (sum % 11)) % 10);
}

const VALID_CID = makeValidCid('145990000088');

(async () => {
  const {
    thaiFiscalYearRange,
    findExistingVirusesByHn,
    targetCheck,
  } = require('../scripts/hosxp-hep-writer.cjs');

  // 1. Thai fiscal year boundaries
  assert.deepEqual(thaiFiscalYearRange('2026-10-01'), {
    fiscalYear: 2570,
    start: '2026-10-01',
    end: '2027-09-30',
  });
  assert.deepEqual(thaiFiscalYearRange('2026-12-24'), {
    fiscalYear: 2570,
    start: '2026-10-01',
    end: '2027-09-30',
  });
  assert.deepEqual(thaiFiscalYearRange('2026-09-30'), {
    fiscalYear: 2569,
    start: '2025-10-01',
    end: '2026-09-30',
  });
  assert.deepEqual(thaiFiscalYearRange('2026-01-26'), {
    fiscalYear: 2569,
    start: '2025-10-01',
    end: '2026-09-30',
  });

  // 2. findExistingVirusesByHn SQL scoping: lifetime vs fiscal year
  const seenSql = [];
  const captureDb = {
    async execute(sql, params) {
      seenSql.push({ sql, params });
      return [[]];
    },
  };
  await findExistingVirusesByHn(captureDb, '0006278', { checkLedger: true, allowAnnualRepeat: false });
  assert.equal(seenSql.length, 4);
  assert.ok(seenSql.every((q) => !q.sql.includes('BETWEEN')), 'general population must remain lifetime scoped');

  seenSql.length = 0;
  await findExistingVirusesByHn(captureDb, '0006278', {
    checkLedger: true,
    allowAnnualRepeat: true,
    screenDate: '2026-12-24',
  });
  assert.equal(seenSql.length, 4);
  assert.ok(seenSql.every((q) => q.sql.includes('BETWEEN ? AND ?')), 'VHV annual check must scope all 4 tables to FY');
  assert.ok(seenSql.every((q) => q.params.includes('2026-10-01') && q.params.includes('2027-09-30')));

  // 3. targetCheck: auto-detect HOSxP VHV vs non-VHV
  function makeTargetDb({ isVhv, labs = [] }) {
    return {
      async execute(sql, params) {
        if (sql.includes('FROM person WHERE cid=')) {
          return [[{ person_id: 100, cid: VALID_CID, fname: 'สมหญิง', lname: 'อาสา', birthdate: '1980-01-01', sex: '2', death: 'N', person_discharge_id: 9, patient_hn: '0006278' }]];
        }
        if (sql.includes('FROM patient WHERE cid=')) {
          return [[{ hn: '0006278', cid: VALID_CID, fname: 'สมหญิง', lname: 'อาสา', birthday: '1980-01-01', sex: '2', death: 'N' }]];
        }
        if (sql.includes('FROM village_organization_member')) {
          return [isVhv ? [{ '1': 1 }] : []];
        }
        if (sql.includes('FROM lab_head h JOIN lab_order')) {
          if (sql.includes('BETWEEN ? AND ?')) {
            const start = params[3];
            const end = params[4];
            return [labs.filter((l) => l.order_date >= start && l.order_date <= end)];
          }
          return [labs];
        }
        return [[]];
      },
    };
  }

  const person = { person_id: '0006278', cid: VALID_CID, fname: 'สมหญิง', lname: 'อาสา', birth_date: '1980-01-01' };

  // VHV with prior FY 2569 lab -> ALLOWED in FY 2570!
  const vhvAllow = await targetCheck(
    makeTargetDb({ isVhv: true, labs: [{ order_date: '2026-01-26', lab_items_code: 10216 }] }),
    { person, screenDate: '2026-12-24', hbvResult: 'negative', hcvResult: 'negative', today: '2026-12-24' }
  );
  assert.equal(vhvAllow.status, 'READY_TO_IMPORT');
  assert.equal(vhvAllow.isHosxpVhv, true);
  assert.equal(vhvAllow.allowAnnualRepeat, true);
  assert.deepEqual(vhvAllow.virusesToWrite.map((v) => v.virus), ['HBV', 'HCV']);

  // VHV already tested inside FY 2570 -> BLOCKED with ALL_HEP_ALREADY_EXIST_THIS_FY
  const vhvDupSameFy = await targetCheck(
    makeTargetDb({
      isVhv: true,
      labs: [
        { order_date: '2026-11-10', lab_items_code: 10215 },
        { order_date: '2026-11-10', lab_items_code: 10216 },
      ],
    }),
    { person, screenDate: '2026-12-24', hbvResult: 'negative', hcvResult: 'negative', today: '2026-12-24' }
  );
  assert.equal(vhvDupSameFy.status, 'ALL_HEP_ALREADY_EXIST_THIS_FY');

  // Non-VHV with prior FY 2569 lab -> STILL BLOCKED lifetime!
  const genBlocked = await targetCheck(
    makeTargetDb({
      isVhv: false,
      labs: [
        { order_date: '2026-01-26', lab_items_code: 10215 },
        { order_date: '2026-01-26', lab_items_code: 10216 },
      ],
    }),
    { person, screenDate: '2026-12-24', hbvResult: 'negative', hcvResult: 'negative', today: '2026-12-24' }
  );
  assert.equal(genBlocked.status, 'ALL_HEP_ALREADY_EXIST');

  // 4. Cleanliness check on upgrade SQL (no --, no ;)
  const upgradeSql = read('scripts/hosxp-hep-ledger-annual-vhv.sql');
  assert.ok(!upgradeSql.includes('--') && !upgradeSql.includes(';'));

  // 5. Babel JSX parse checks
  for (const rel of [
    'app/api/hep-screening/route.js',
    'components/HepScreeningHosxpQueue.jsx',
    'app/screening/page.js',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(rel), { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }

  console.log('PASS: annual HBV/HCV rule for VHVs (FY range, SQL scoping, HOSxP auto-detect, lifetime guard intact, Babel parse)');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
