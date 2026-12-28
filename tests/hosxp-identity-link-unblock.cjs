const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const {
  checkTempPersonLink,
  verifyLinkedIdentityMatch,
} = require('../scripts/hosxp-identity-link-helper.cjs');
const { targetCheck: dentalTargetCheck } = require('../scripts/hosxp-dental-writer.cjs');
const { targetCheck: thaiMedTargetCheck } = require('../scripts/hosxp-thai-med-writer.cjs');
const { targetCheck: referoutTargetCheck } = require('../scripts/hosxp-referout-writer.cjs');

function makeValidCid(prefix12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(prefix12[i]) * (13 - i);
  return `${prefix12}${(11 - (sum % 11)) % 10}`;
}

function makeSimpleDb({ cid, hn = '0027463', hosxpPersonId = 31495, fname = 'ชูเดช', lname = 'พันสาย', birth = '1974-05-10' }) {
  return {
    async execute(sql, params = []) {
      const s = String(sql).trim();
      if (/FROM person WHERE cid=\?/i.test(s)) {
        return [[{ person_id: hosxpPersonId, patient_hn: hn, death: 'N', person_discharge_id: 9, fname, lname, birthdate: birth, pttype_hospmain: '10708', pttype_hospsub: '05080', pttype_no: '' }]];
      }
      if (/FROM patient WHERE cid=\?/i.test(s)) {
        return [[{ hn, death: 'N', fname, lname, birthday: birth, pttype: '89', sex: '1', cid, chwpart: '45', amppart: '01', tmbpart: '03', moopart: '14' }]];
      }
      if (/FROM ovst WHERE hn=\? AND vstdate=\?/i.test(s)) {
        return [[{ vn: '691224101010', hn, vstdate: '2026-12-24', vsttime: '10:10:10', doctor: '0020', main_dep: '048', cur_dep: '048', spclty: '01', pttype: '89' }]];
      }
      if (/FROM referout WHERE vn=\?/i.test(s)) {
        return [[]];
      }
      if (/FROM ovstdiag WHERE vn=\?/i.test(s)) {
        return [[{ icd10: 'Z121' }]];
      }
      if (/FROM health_med_provider/i.test(s)) {
        return [[{ health_med_provider_id: params[0] || 9 }]];
      }
      throw new Error(`Unhandled SQL: ${s}`);
    },
  };
}

async function runTests() {
  const cid = makeValidCid('325040038096');
  const tempPid = 'P-1776485647986';
  const validLink = {
    person_id: tempPid,
    cid,
    hn: '0027463',
    hosxp_person_id: '31495',
  };

  // 1. Helper checks
  assert.deepEqual(checkTempPersonLink('', null), { ok: false, status: 'TEMP_PERSON_NOT_ALLOWED' });
  assert.deepEqual(checkTempPersonLink(tempPid, null), { ok: false, status: 'TEMP_PERSON_NOT_ALLOWED' });
  assert.deepEqual(checkTempPersonLink(tempPid, validLink), { ok: true });
  assert.deepEqual(checkTempPersonLink('0006424', null), { ok: true });

  assert.deepEqual(verifyLinkedIdentityMatch({ linkedIdentity: validLink, cid, hosxpPersonId: 31495, hn: '0027463' }), { ok: true });
  assert.deepEqual(verifyLinkedIdentityMatch({ linkedIdentity: validLink, cid, hosxpPersonId: 99999, hn: '0027463' }), { ok: false, status: 'IDENTITY_LINK_CHANGED' });
  assert.deepEqual(verifyLinkedIdentityMatch({ linkedIdentity: validLink, cid, hosxpPersonId: 31495, hn: '0000001' }), { ok: false, status: 'IDENTITY_LINK_CHANGED' });
  assert.deepEqual(verifyLinkedIdentityMatch({ linkedIdentity: { ...validLink, cid: '1111111111111' }, cid, hosxpPersonId: 31495, hn: '0027463' }), { ok: false, status: 'IDENTITY_LINK_CHANGED' });

  // 2. Writers unblock linked P- and still block unlinked or tampered P-
  const db = makeSimpleDb({ cid });
  const person = { person_id: tempPid, cid, fname: 'ชูเดช', lname: 'พันสาย', birth_date: '1974-05-10' };

  assert.equal((await dentalTargetCheck(db, { person, record: { screen_date: '2026-12-24' }, today: '2026-12-28' })).status, 'TEMP_PERSON_NOT_ALLOWED');
  assert.equal((await dentalTargetCheck(db, { person, record: { screen_date: '2026-12-24' }, today: '2026-12-28', linkedIdentity: validLink })).status, 'READY_TO_IMPORT');
  assert.equal((await dentalTargetCheck(db, { person, record: { screen_date: '2026-12-24' }, today: '2026-12-28', linkedIdentity: { ...validLink, hn: '0099999' } })).status, 'IDENTITY_LINK_CHANGED');

  assert.equal((await thaiMedTargetCheck(db, { person, record: { screenDate: '2026-12-24', operations: [{ itemId: 63 }] }, today: '2026-12-28' })).status, 'TEMP_PERSON_NOT_ALLOWED');
  assert.equal((await thaiMedTargetCheck(db, { person, record: { screenDate: '2026-12-24', operations: [{ itemId: 63 }] }, today: '2026-12-28', linkedIdentity: validLink })).status, 'READY_TO_IMPORT');

  assert.equal((await referoutTargetCheck(db, { type: 'FIT', person, screenDate: '2026-12-24' })).status, 'TEMP_PERSON_NOT_ALLOWED');
  assert.equal((await referoutTargetCheck(db, { type: 'FIT', person, screenDate: '2026-12-24', linkedIdentity: validLink })).status, 'READY_TO_IMPORT');

  // 3. Domain assessment helpers unblock linked P-
  const hepMod = await import(pathToFileURL(path.join(root, 'lib/hep-screening-hosxp.mjs')).href);
  const s2570Mod = await import(pathToFileURL(path.join(root, 'lib/screening-2570-hosxp.mjs')).href);
  const qfMod = await import(pathToFileURL(path.join(root, 'lib/queue-quick-filters.mjs')).href);

  const hepBlocked = hepMod.assessHepScreeningForHosxp({ person: { ...person, person_id: tempPid }, detailRecord: { hbvResult: 'negative', screenDate: '2026-12-24' } });
  assert.equal(hepBlocked.queueStatus, 'blocked_temp_person');
  const hepAllowed = hepMod.assessHepScreeningForHosxp({ person: { ...person, person_id: tempPid }, detailRecord: { hbvResult: 'negative', screenDate: '2026-12-24' }, linkedHn: '0027463' });
  assert.equal(hepAllowed.queueStatus, 'ready');
  assert.equal(hepAllowed.linkedHn, '0027463');

  const sBlocked = s2570Mod.assessScreening2570ForHosxp({ person: { ...person, person_id: tempPid }, record: { screen_date: '2026-12-24', form_data: {} } });
  assert.equal(sBlocked.queueStatus, 'blocked_temp_person');
  const sAllowed = s2570Mod.assessScreening2570ForHosxp({ person: { ...person, person_id: tempPid }, record: { screen_date: '2026-12-24', form_data: {} }, linkedHn: '0027463' });
  assert.notEqual(sAllowed.queueStatus, 'blocked_temp_person');
  assert.equal(sAllowed.linkedHn, '0027463');

  const tmBatch = qfMod.filterBatchApprovableThaiMed(
    [{ personId: tempPid, screenDate: '2026-12-24' }, { personId: 'P-unlinked', screenDate: '2026-12-24' }],
    100,
    new Set([tempPid])
  );
  assert.deepEqual(tmBatch.valid, [{ personId: tempPid, screenDate: '2026-12-24' }]);
  assert.equal(tmBatch.skippedTemp, 1);

  // 4. Static check: dead duplicate queue block removed from dental POST
  const dentalRoute = fs.readFileSync(path.join(root, 'app/api/dental-screening/route.js'), 'utf8');
  assert.equal((dentalRoute.match(/if \(action === 'queue'\)/g) || []).length, 1);

  // 5. Babel JSX/JS parse checks + node --check
  for (const rel of [
    'lib/identity-links-server.mjs',
    'app/api/dental-screening/route.js',
    'components/DentalScreeningHosxpQueue.jsx',
    'app/api/thai-med/route.js',
    'components/ThaiMedHosxpQueue.jsx',
    'app/api/screening-referral/route.js',
    'components/ReferralFollowupTracker.jsx',
    'app/api/hep-screening/route.js',
    'app/api/health-screening-2570/hosxp-queue/route.js',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    babel.parseSync(src, { filename: rel, presets: [require.resolve('next/babel')] });
  }

  for (const rel of [
    'scripts/hosxp-identity-link-helper.cjs',
    'scripts/hosxp-dental-writer.cjs',
    'scripts/hosxp-dental-import.cjs',
    'scripts/hosxp-thai-med-writer.cjs',
    'scripts/hosxp-thai-med-import.cjs',
    'scripts/hosxp-referout-writer.cjs',
    'scripts/hosxp-referout-import.cjs',
    'scripts/hosxp-hep-writer.cjs',
    'scripts/hosxp-hep-import.cjs',
    'scripts/hosxp-screening2570-writer.cjs',
    'scripts/hosxp-screening2570-import.cjs',
  ]) {
    execFileSync(process.execPath, ['--check', path.join(root, rel)]);
  }

  console.log('PASS: hosxp-identity-link-unblock');
}

runTests().catch((err) => {
  console.error('FAIL:', err);
  process.exitCode = 1;
});
