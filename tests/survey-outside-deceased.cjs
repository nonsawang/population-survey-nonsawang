const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

(async () => {
  const { surveyOutcomeStatus, isSurveyExemptComplete } = await import('../lib/population-status.js');

  // 1. New-model deceased
  const decNew = surveyOutcomeStatus({
    status_model_version: 1,
    residency_type: '1',
    person_discharge_id: 1,
  });
  assert.equal(decNew.kind, 'deceased');
  assert.equal(decNew.isExemptComplete, true);
  assert.equal(isSurveyExemptComplete({ residencyType: '1', dischargeCode: '1', deceased: true }), true);
  assert.equal(isSurveyExemptComplete({ residencyType: '1', dischargeCode: '1' }), true);

  // 2. Legacy deceased (status_model_version !== 1, residency_type === '4')
  const decLegacy = surveyOutcomeStatus({
    status_model_version: 0,
    residency_type: '4',
    person_discharge_id: null,
  });
  assert.equal(decLegacy.kind, 'deceased');
  assert.equal(decLegacy.isExemptComplete, true);
  assert.ok(decLegacy.shortLabel.includes('เสียชีวิต'));

  // 3. Outside area (Type 4) - raw DB row and mapped UI person
  const outRaw = surveyOutcomeStatus({
    status_model_version: 1,
    residency_type: '4',
    person_discharge_id: 9,
  });
  assert.equal(outRaw.kind, 'outside');
  assert.equal(outRaw.isExemptComplete, true);
  assert.ok(outRaw.detailLabel.includes('Type 4'));

  const outMapped = surveyOutcomeStatus({
    residencyType: '4',
    dischargeCode: '9',
    deceased: false,
    statusModelVersion: 1,
  });
  assert.equal(outMapped.kind, 'outside');
  assert.equal(outMapped.isExemptComplete, true);

  // 4. Combined deceased + Type 4
  const both = surveyOutcomeStatus({
    status_model_version: 1,
    residency_type: '4',
    person_discharge_id: 1,
  });
  assert.equal(both.kind, 'deceased');
  assert.ok(both.detailLabel.includes('เสียชีวิต'));
  assert.ok(both.detailLabel.includes('Type 4'));

  // 5. Discharged moved out (2) & missing (3)
  assert.equal(surveyOutcomeStatus({ residencyType: '1', dischargeCode: '2' }).kind, 'moved_out');
  assert.equal(surveyOutcomeStatus({ residencyType: '1', dischargeCode: '3' }).kind, 'missing');
  assert.equal(isSurveyExemptComplete({ status_model_version: 1, residency_type: '1', person_discharge_id: 2 }), true);
  assert.equal(isSurveyExemptComplete({ status_model_version: 1, residency_type: '1', person_discharge_id: 3 }), true);

  // 6. Active Type 0, 1, 2 (ไม่อยู่จริง), 3, and legacy Type 0 must NOT be exempt-complete
  for (const type of ['0', '1', '2', '3', '']) {
    assert.equal(
      surveyOutcomeStatus({ status_model_version: 1, residency_type: type, person_discharge_id: 9 }),
      null,
      `Active type ${type} must not be exempt`
    );
    assert.equal(
      isSurveyExemptComplete({ residencyType: type, dischargeCode: '9', deceased: false }),
      false,
      `Mapped active type ${type} must not be exempt`
    );
  }
  assert.equal(
    surveyOutcomeStatus({ status_model_version: 0, residency_type: '0', person_discharge_id: null }),
    null,
    'Legacy type 0 must remain active for review'
  );
  assert.equal(surveyOutcomeStatus(null), null);

  // 7. Babel parse checks
  for (const file of ['lib/population-status.js', 'components/survey/PersonCard.jsx', 'app/page.js']) {
    const code = read(file);
    assert.doesNotThrow(
      () => babel.parseSync(code, { filename: file, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${file}`
    );
  }

  // 8. Structural assertions for PersonCard & SurveyPage
  const card = read('components/survey/PersonCard.jsx');
  assert.ok(card.includes('surveyOutcomeStatus'));
  assert.ok(card.includes('const exemptOutcome = surveyOutcomeStatus(person);'));
  assert.ok(card.includes('if (!exemptOutcome)'));
  assert.ok(card.includes('{exemptOutcome.icon} {exemptOutcome.shortLabel}'));
  assert.ok(card.includes('{exemptOutcome.detailLabel}'));
  assert.ok(card.includes('ถือว่าสำรวจแล้ว ({exemptOutcome.shortLabel})'));
  assert.ok(card.includes('ปกติไม่ต้องคัดกรองสุขภาพประจำปี 2570'));

  const page = read('app/page.js');
  assert.ok(page.includes('isSurveyExemptComplete'));
  assert.ok(page.includes('if (isSurveyExemptComplete(p)) return true;'));
  assert.ok(page.includes('deceased: status.deceased'));
  assert.ok(page.includes('statusModelVersion: r.status_model_version ?? null'));

  // Make sure exemptOutcome is checked in both isSlimDone and full header
  const detailMatches = card.match(/\{exemptOutcome\.detailLabel\}/g) || [];
  assert.ok(detailMatches.length >= 3, 'detailLabel should render in compact header, normal header, and expanded panel');

  console.log('PASS: outside-area/deceased outcome status, Babel parse, PersonCard detail display, and SurveyPage completion logic');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
