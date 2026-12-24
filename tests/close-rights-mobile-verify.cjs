const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function makeValidCid(prefix12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(prefix12[i]) * (13 - i);
  }
  return prefix12 + String((11 - (sum % 11)) % 10);
}

const VALID_CID = makeValidCid('145990034410');
const OTHER_CID = makeValidCid('110070000002');
const INVALID_CID = VALID_CID.slice(0, 12) + String((Number(VALID_CID[12]) + 1) % 10);

(async () => {
  const id = await import('../lib/close-rights-identity.mjs');

  // 1. CID validation & masking
  assert.equal(id.isValidThaiCid(VALID_CID), true);
  assert.equal(id.isValidThaiCid(INVALID_CID), false);
  const masked = id.maskCidForAudit(VALID_CID);
  assert.ok(!masked.includes(VALID_CID), 'masked CID must never contain raw 13 digits');
  assert.match(masked, /^\d-xxxx-xxxxx-xx-\d$/);
  assert.equal(id.maskCidForAudit('bad'), '****');

  // 2. Date normalization & Thai BE parts
  assert.equal(id.normalizeBirthDateToIso('1993-04-05'), '1993-04-05');
  assert.equal(id.normalizeBirthDateToIso('1993-04-05T00:00:00Z'), '1993-04-05');
  assert.equal(id.normalizeBirthDateToIso('25360405'), '1993-04-05');
  assert.equal(id.normalizeBirthDateToIso('2536-04-05'), '1993-04-05');
  assert.equal(id.normalizeBirthDateToIso('2542-02-29'), '');

  assert.equal(id.thaiPartsToIsoDate({ day: '29', month: '02', yearBe: '2543' }), '2000-02-29');
  assert.equal(id.thaiPartsToIsoDate({ day: '29', month: '02', yearBe: '2542' }), '');
  assert.equal(id.thaiPartsToIsoDate({ day: '5', month: '4', yearBe: '1993' }), '1993-04-05');

  // 3. Barcode / Live Text CID extraction
  assert.equal(id.extractCidFromScanText(VALID_CID), VALID_CID);
  const dashed = `${VALID_CID[0]}-${VALID_CID.slice(1, 5)}-${VALID_CID.slice(5, 10)}-${VALID_CID.slice(10, 12)}-${VALID_CID[12]}`;
  assert.equal(id.extractCidFromScanText(`ID Card: ${dashed} TH`), VALID_CID);
  assert.equal(id.extractCidFromScanText(`PREFIX-${INVALID_CID}-SUFFIX`), '');

  // 4. verifyMobileLast4AndDob
  const last4 = VALID_CID.slice(-4);
  assert.equal(
    id.verifyMobileLast4AndDob({
      personCid: VALID_CID,
      personBirthDate: '1993-04-05',
      last4,
      day: '5',
      month: '4',
      yearBe: '2536',
      sawPhysicalCard: false,
    }).code,
    'PHYSICAL_CARD_ATTESTATION_REQUIRED'
  );
  assert.equal(
    id.verifyMobileLast4AndDob({
      personCid: VALID_CID,
      personBirthDate: '1993-04-05',
      last4: '12',
      day: '5',
      month: '4',
      yearBe: '2536',
      sawPhysicalCard: true,
    }).code,
    'INVALID_LAST4'
  );
  assert.equal(
    id.verifyMobileLast4AndDob({
      personCid: VALID_CID,
      personBirthDate: '1993-04-05',
      last4,
      day: '31',
      month: '04',
      yearBe: '2536',
      sawPhysicalCard: true,
    }).code,
    'INVALID_BIRTH_DATE'
  );
  assert.equal(
    id.verifyMobileLast4AndDob({
      personCid: VALID_CID,
      personBirthDate: '',
      last4,
      day: '5',
      month: '4',
      yearBe: '2536',
      sawPhysicalCard: true,
    }).code,
    'MISSING_PERSON_BIRTH_DATE'
  );
  assert.equal(
    id.verifyMobileLast4AndDob({
      personCid: VALID_CID,
      personBirthDate: '1993-04-05',
      last4: '9999',
      day: '5',
      month: '4',
      yearBe: '2536',
      sawPhysicalCard: true,
    }).code,
    'MOBILE_IDENTITY_MISMATCH'
  );
  assert.equal(
    id.verifyMobileLast4AndDob({
      personCid: VALID_CID,
      personBirthDate: '1993-04-05',
      last4,
      day: '6',
      month: '4',
      yearBe: '2536',
      sawPhysicalCard: true,
    }).code,
    'MOBILE_IDENTITY_MISMATCH'
  );
  const okLast4Dob = id.verifyMobileLast4AndDob({
    personCid: VALID_CID,
    personBirthDate: '1993-04-05',
    last4,
    day: '05',
    month: '04',
    yearBe: '2536',
    sawPhysicalCard: true,
  });
  assert.equal(okLast4Dob.ok, true);
  assert.equal(okLast4Dob.method, id.VERIFICATION_METHODS.MOBILE_LAST4_DOB);
  assert.equal(okLast4Dob.birthDate, '1993-04-05');

  // 5. verifyMobileCid13
  assert.equal(
    id.verifyMobileCid13({ personCid: VALID_CID, inputCid: VALID_CID, sawPhysicalCard: false }).code,
    'PHYSICAL_CARD_ATTESTATION_REQUIRED'
  );
  assert.equal(
    id.verifyMobileCid13({ personCid: VALID_CID, inputCid: INVALID_CID, sawPhysicalCard: true }).code,
    'INVALID_CID13'
  );
  assert.equal(
    id.verifyMobileCid13({ personCid: VALID_CID, inputCid: OTHER_CID, sawPhysicalCard: true }).code,
    'MOBILE_IDENTITY_MISMATCH'
  );
  assert.equal(
    id.verifyMobileCid13({ personCid: VALID_CID, inputCid: dashed, sawPhysicalCard: true }).ok,
    true
  );

  // 6. normalizeVerificationPayload & buildCloseIdentityAuditDetails (no PII leak)
  const defNorm = id.normalizeVerificationPayload(undefined);
  assert.equal(defNorm.ok, true);
  assert.equal(defNorm.verification.method, 'smartcard_local');
  assert.equal(id.normalizeVerificationPayload({ method: 'hack_bypass' }).ok, false);
  const mobNorm = id.normalizeVerificationPayload({
    method: 'mobile_last4_dob',
    last4: VALID_CID.slice(-4),
    birthDate: '2536-04-05',
    sawPhysicalCard: true,
  });
  assert.equal(mobNorm.ok, true);
  assert.equal(mobNorm.verification.birthDate, '1993-04-05');

  const audit = id.buildCloseIdentityAuditDetails({
    kpi: 'HEP',
    intentId: 'intent-1',
    vn: '691224120001',
    personId: '0001',
    cardCid: VALID_CID,
    verification: mobNorm.verification,
    verifiedAt: '2026-12-24T06:50:00Z',
  });
  assert.equal(audit.verificationMethod, 'mobile_last4_dob');
  assert.equal(audit.sawPhysicalCard, true);
  assert.ok(!JSON.stringify(audit).includes(VALID_CID), 'audit log must not contain raw 13-digit CID');
  assert.ok(!JSON.stringify(audit).includes('1993-04-05'), 'audit log must not contain raw birthDate');

  // 7. shouldAutoPollReadiness
  assert.deepEqual(id.shouldAutoPollReadiness(null, 'FOBT'), { active: false, reason: '' });
  assert.deepEqual(id.shouldAutoPollReadiness({ error: 'x' }, 'FOBT'), { active: false, reason: '' });
  assert.deepEqual(
    id.shouldAutoPollReadiness(
      { statusDetail: { hasTodayHep: true, isApproved: true, isImported: false, intent: null } },
      'HEP'
    ),
    { active: true, reason: 'vn' }
  );
  assert.deepEqual(
    id.shouldAutoPollReadiness(
      { statusDetail: { hasTodayFit: true, isApproved: true, isPrepared: true, isImported: false, intent: null } },
      'FOBT'
    ),
    { active: true, reason: 'vn' }
  );
  assert.deepEqual(
    id.shouldAutoPollReadiness(
      { statusDetail: { hasTodayFit: true, isApproved: true, isPrepared: false, isImported: false, intent: null } },
      'FOBT'
    ),
    { active: false, reason: '' }
  );
  assert.deepEqual(
    id.shouldAutoPollReadiness(
      { statusDetail: { hasTodayFit: true, isApproved: true, isPrepared: true, isImported: true, intent: null } },
      'FOBT'
    ),
    { active: false, reason: '' }
  );
  assert.deepEqual(
    id.shouldAutoPollReadiness(
      { statusDetail: { intent: { state: 'pending', vn: '123' } } },
      'HEP'
    ),
    { active: true, reason: 'intent' }
  );
  assert.deepEqual(
    id.shouldAutoPollReadiness(
      { statusDetail: { intent: { state: 'written', vn: '123', authenCode: 'EP123' } } },
      'HEP'
    ),
    { active: false, reason: '' }
  );

  // 8. Babel parse & static integrity checks
  for (const rel of [
    'lib/close-rights-identity.mjs',
    'app/api/close-rights/request/route.js',
    'components/CloseRightsReview.jsx',
    'app/screening/page.js',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(rel), { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }

  const reqSrc = read('app/api/close-rights/request/route.js');
  assert.ok(reqSrc.includes('CLOSE_RIGHTS_IDENTITY_VERIFY'));
  assert.ok(reqSrc.includes('verifyMobileLast4AndDob'));
  assert.ok(reqSrc.includes('verifyMobileCid13'));

  const revSrc = read('components/CloseRightsReview.jsx');
  assert.ok(revSrc.includes('shouldAutoPollReadiness'));
  assert.ok(revSrc.includes('MOBILE_LAST4_DOB'));
  assert.ok(revSrc.includes('MOBILE_CID13'));
  assert.ok(revSrc.includes('sawPhysicalCard'));

  const scrSrc = read('app/screening/page.js');
  assert.ok(scrSrc.includes("birthDate:r.birth_date||''"));

  console.log('PASS: mobile identity verification, audit log non-PII masking, smart auto-poll, Babel parse, and wiring checks');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
