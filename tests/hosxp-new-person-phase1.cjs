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

const VALID_CID = makeValidCid('145990180636');
const INVALID_CID = VALID_CID.slice(0, 12) + String((Number(VALID_CID[12]) + 1) % 10);

(async () => {
  const np = await import('../lib/hosxp-new-person.mjs');

  // 1. Inference helpers (aligned with HN 0027461)
  assert.equal(np.inferSexFromTitle('ด.ญ.'), '2');
  assert.equal(np.inferSexFromTitle('นาย'), '1');
  assert.equal(np.inferSexFromTitle('นางสาว'), '2');
  assert.equal(np.inferSexFromTitle(''), '');

  assert.equal(np.inferDefaultPttype(7, '1'), '71');
  assert.equal(np.inferDefaultPttype(35, '3'), '89');
  assert.equal(np.inferDefaultPttype(68, '1'), '77');
  assert.equal(np.inferDefaultPttype(35, '4'), 'WA');

  assert.equal(np.inferDefaultOccupation(7), '906');
  assert.equal(np.inferDefaultOccupation(40), '001');

  // 2. validateNewPersonRegistration
  const inAreaOk = np.validateNewPersonRegistration(
    {
      cid: VALID_CID,
      title: 'ด.ญ.',
      fname: 'ทดสอบ',
      lname: 'ใหม่',
      birthDate: '2019-04-25',
      residencyType: '1',
      pttype: 'L2',
      hospmain: '11069',
      occupation: '906',
      house: '334',
      moo: '14',
      vhv: 'อสม. ก',
      allowCreateNewHouse: false,
    },
    { todayIso: '2026-12-25' }
  );
  assert.equal(inAreaOk.ok, true);
  assert.equal(inAreaOk.data.sex, '2');
  assert.equal(inAreaOk.data.pttype, 'L2');
  assert.equal(inAreaOk.data.hospmain, '11069');
  assert.equal(inAreaOk.data.moo, '14');

  const inAreaMissingMoo = np.validateNewPersonRegistration(
    {
      cid: VALID_CID,
      title: 'นาย',
      fname: 'ทดสอบ',
      lname: 'ขาดหมู่',
      birthDate: '1990-01-01',
      residencyType: '3',
      house: '10',
      moo: '',
    },
    { todayIso: '2026-12-25' }
  );
  assert.equal(inAreaMissingMoo.ok, false);

  const walkinOk = np.validateNewPersonRegistration(
    {
      cid: VALID_CID,
      title: 'นาย',
      fname: 'วอล์คอิน',
      lname: 'นอกเขต',
      birthDate: '1990-01-01',
      residencyType: '4',
      house: '',
      moo: '',
    },
    { todayIso: '2026-12-25' }
  );
  assert.equal(walkinOk.ok, true);
  assert.equal(walkinOk.data.pttype, 'WA');
  assert.equal(walkinOk.data.house, '-');
  assert.equal(walkinOk.data.moo, '-');

  assert.equal(
    np.validateNewPersonRegistration(
      { cid: INVALID_CID, title: 'นาย', fname: 'ก', lname: 'ข', birthDate: '1990-01-01', residencyType: '4' },
      { todayIso: '2026-12-25' }
    ).ok,
    false
  );
  assert.equal(
    np.validateNewPersonRegistration(
      { cid: VALID_CID, title: 'นาย', fname: 'ก', lname: 'ข', birthDate: '2030-01-01', residencyType: '4' },
      { todayIso: '2026-12-25' }
    ).ok,
    false
  );

  // 3. Hybrid New-House Rule in evaluateNewPersonQueueReadiness
  const basePerson = {
    person_id: 'P-1',
    cid: VALID_CID,
    title: 'ด.ญ.',
    fname: 'ทดสอบ',
    lname: 'ใหม่',
    birth_date: '2019-04-25',
    house: '334',
    moo: '14',
    residency_type: '1',
  };
  const baseProfile = { sex: '2', pttype: 'L2', residencyType: '1', allowCreateNewHouse: false };

  const existingHouseRes = np.evaluateNewPersonQueueReadiness({
    person: basePerson,
    profile: baseProfile,
    houseExistsInHosxp: true,
    linked: false,
  });
  assert.equal(existingHouseRes.readyToApprove, true);
  assert.equal(existingHouseRes.needsNewHouseConfirm, false);

  const newHouseBlocked = np.evaluateNewPersonQueueReadiness({
    person: { ...basePerson, house: '999/1' },
    profile: baseProfile,
    houseExistsInHosxp: false,
    similarHouses: [{ house: '999', moo: '14', memberCount: 3 }],
    linked: false,
  });
  assert.equal(newHouseBlocked.readyToApprove, false);
  assert.equal(newHouseBlocked.needsNewHouseConfirm, true);
  assert.ok(newHouseBlocked.blockers.some((b) => b.code === 'NEW_HOUSE_CONFIRMATION_REQUIRED'));

  const newHouseConfirmed = np.evaluateNewPersonQueueReadiness({
    person: { ...basePerson, house: '999/1' },
    profile: { ...baseProfile, allowCreateNewHouse: true },
    houseExistsInHosxp: false,
    linked: false,
  });
  assert.equal(newHouseConfirmed.readyToApprove, true);

  const walkinReadiness = np.evaluateNewPersonQueueReadiness({
    person: { ...basePerson, residency_type: '4', house: '-', moo: '-' },
    profile: { sex: '2', pttype: 'WA', residencyType: '4', allowCreateNewHouse: false },
    houseExistsInHosxp: false,
    linked: false,
  });
  assert.equal(walkinReadiness.readyToApprove, true);
  assert.equal(walkinReadiness.needsNewHouseConfirm, false);

  // 4. Audit log must never leak raw 13-digit CID or birthDate
  const audit = np.buildSafeProfileAuditDetails({
    data: inAreaOk.data,
    source: 'smartcard_remote',
    allowCreateNewHouse: false,
  });
  assert.ok(!JSON.stringify(audit).includes(VALID_CID), 'audit must not contain raw CID');
  assert.ok(!JSON.stringify(audit).includes('2019-04-25'), 'audit must not contain raw birthDate');
  assert.match(audit.maskedCid, /^\d-xxxx-xxxxx-xx-\d$/);

  // 5. Regression guard: loadHosxpHousesByMoo merges authoritative house_gps_snapshot and synced rows show houseExistsInHosxp=true
  const npRoute = read('app/api/hosxp-new-person/route.js');
  assert.ok(npRoute.includes('house_gps_batches'), 'route must read house_gps_batches');
  assert.ok(npRoute.includes('house_gps_snapshot'), 'route must merge house_gps_snapshot');
  assert.ok(npRoute.includes("queueStatus === 'synced' || Boolean(qState.houseId)"), 'synced/houseId rows must resolve houseExistsInHosxp=true');
  assert.ok(npRoute.includes('person_discharge_id'), 'hosxp-new-person must select person_discharge_id');
  assert.ok(npRoute.includes('[1, 2, 3].includes(discharge)'), 'hosxp-new-person must skip deceased/discharged rows');

  const newPeopleRoute = read('app/api/new-people/route.js');
  assert.ok(newPeopleRoute.includes('person_identity_links'), 'new-people must check person_identity_links');
  assert.ok(newPeopleRoute.includes('is_hn_issued'), 'new-people must expose is_hn_issued');
  assert.ok(newPeopleRoute.includes('linked_hn'), 'new-people must expose linked_hn and counts.linked_hn');
  assert.ok(newPeopleRoute.includes('unlinked_total'), 'new-people must expose counts.unlinked_total');

  const trackerSrc = read('components/NewPeopleTracker.jsx');
  assert.ok(trackerSrc.includes('hideLinked'), 'NewPeopleTracker must support hideLinked filter');
  assert.ok(trackerSrc.includes('is_hn_issued'), 'NewPeopleTracker must render is_hn_issued badge');

  // 6. Babel JSX/JS parse checks
  for (const rel of [
    'lib/hosxp-new-person.mjs',
    'app/api/hosxp-new-person/route.js',
    'app/api/new-people/route.js',
    'components/NewPeopleTracker.jsx',
    'components/RegisterScreeningPerson.jsx',
    'components/NewPersonHosxpQueue.jsx',
    'app/hosxp-review/page.js',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(rel), { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }

  console.log('PASS: hosxp-new-person phase 1 helpers, Hybrid new-house rule, non-PII audit log, and Babel parse checks');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
