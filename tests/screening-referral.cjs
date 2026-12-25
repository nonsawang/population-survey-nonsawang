const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

(async () => {
  const ref = await import('../lib/screening-referral.mjs');

  // 1. Thai numeral & date helpers
  assert.equal(ref.toThaiDigits('043-518200'), '๐๔๓-๕๑๘๒๐๐');
  assert.equal(ref.formatThaiShortDateBE('2024-08-23'), '๒๓ ส.ค. ๒๕๖๗');
  assert.equal(ref.formatThaiShortDateBE('2024-08-23', { thaiDigits: false }), '23 ส.ค. 2567');
  assert.equal(ref.formatThaiWeekdayDateBE(''), 'วันอังคาร');
  assert.equal(ref.formatThaiWeekdayDateBE('2026-12-29'), 'วันอังคารที่ ๒๙ ธ.ค. ๒๕๖๙');
  // 2026-12-25 is Friday -> next Tuesday is 2026-12-29
  assert.equal(ref.nextTuesdayIso(new Date('2026-12-25T05:00:00Z')), '2026-12-29');

  const refNo = ref.generateReferralRefNo('FIT', new Date('2026-12-25T05:00:00Z'));
  assert.match(refNo, /^REF-FIT-2570-12251200$/);

  // 2. FIT Test Positive official A4 form HTML & XSS escaping
  const sampleCid = '1459900344108';
  const fitHtml = ref.buildFitReferralPrintHtml({
    fullname: 'น.ส.อุไร นาเจิมทอง',
    age: 62,
    house: '114',
    moo: '14',
    chronic: 'ปฏิเสธ <script>alert(1)</script>',
    medications: 'ไม่มี',
    appointmentDate: '2024-08-23',
    refNo: 'REF-FIT-2570-0001',
  });
  assert.ok(fitHtml.includes('บัตรนัดผู้ป่วยโครงการคัดกรองมะเร็งลำไส้ใหญ่ไส้ตรง'));
  assert.ok(fitHtml.includes('กลุ่ม Fit Test Positive อำเภอเมืองร้อยเอ็ด'));
  assert.ok(fitHtml.includes('ศัลยกรรม ชั้น ๓ อาคารเฉลิมพระเกียรติจุฬาภรณ์'));
  assert.ok(fitHtml.includes('เบอร์ ๓๐'));
  assert.ok(fitHtml.includes('งดน้ำและอาหารก่อนมาตรวจ ๖-๘ ชั่วโมง'));
  assert.ok(fitHtml.includes('๐๔๓-๕๑๘๒๐๐ ต่อ ๗๓๐๗'));
  assert.ok(fitHtml.includes('๒๓ ส.ค. ๒๕๖๗'));
  assert.ok(fitHtml.includes('๖๒'));
  assert.ok(!fitHtml.includes('<script>alert(1)</script>'));
  assert.ok(fitHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  // 3. Hepatitis B/C official A4 form HTML & XSS escaping
  const hepHtml = ref.buildHepReferralPrintHtml({
    fullname: 'นายโสธร ด้วงคำ',
    house: '245',
    moo: '16',
    patientPhone: '096-2562790',
    appointmentDate: '2026-12-29',
    genericTuesday: true,
    hbvPositive: true,
    hcvPositive: true,
    previousDoctor: 'อ.วิจัก <b>x</b>',
  });
  assert.ok(hepHtml.includes('ใบนัดคลินิกตรวจคัดกรองไวรัสตับอักเสบบี/ซี'));
  assert.ok(hepHtml.includes('รพ.สต.บ้านโนนสว่าง ต.เหนือเมือง อ.เมือง จ.ร้อยเอ็ด'));
  assert.ok(hepHtml.includes('ตึกจุฬาภรณ์ชั้น ๑ ตรวจคัดกรอง'));
  assert.ok(hepHtml.includes('ชั้น ๒ ห้อง ๒๕๗'));
  assert.ok(hepHtml.includes('นายกฤตพล วิศิษฏ์ศิลป์'));
  assert.ok(hepHtml.includes('๐๙๖-๖๓๗๔๙๙๓'));
  assert.ok(hepHtml.includes('อ.วิจัก'));
  assert.ok(!hepHtml.includes('<b>x</b>'));
  assert.ok(hepHtml.includes('&lt;b&gt;x&lt;/b&gt;'));
  assert.equal((hepHtml.match(/class="chk-mark">✓</g) || []).length, 2);

  // When only HBV positive -> only 1 checkmark
  const hepOneHtml = ref.buildHepReferralPrintHtml({
    fullname: 'นายทดสอบ',
    house: '1',
    moo: '1',
    hbvPositive: true,
    hcvPositive: false,
  });
  assert.equal((hepOneHtml.match(/class="chk-mark">✓</g) || []).length, 1);

  // 4. Privacy: zero raw 13-digit CID in copy text or audit logs
  const copyFit = ref.buildReferralCopyText({
    type: 'FIT',
    fullname: 'น.ส.อุไร นาเจิมทอง',
    age: 62,
    house: '114',
    moo: '14',
    cid: sampleCid,
    appointmentDate: '2026-12-30',
  });
  assert.ok(!copyFit.includes(sampleCid));
  assert.ok(copyFit.includes('1-xxxx-xxxxx-xx-8'));

  const audit = ref.buildReferralAuditDetails({
    type: 'HEP',
    refNo: 'REF-HEP-2570-0001',
    personId: '0006424',
    cid: sampleCid,
    hbvPositive: true,
    hcvPositive: false,
    previousDoctor: 'อ.วิจัก',
  });
  assert.ok(!JSON.stringify(audit).includes(sampleCid));
  assert.equal(audit.maskedCid, '1-xxxx-xxxxx-xx-8');
  assert.equal(audit.hbvPositive, true);
  assert.equal(audit.hcvPositive, false);

  // 4b. Phase 2: Referral Follow-up Tracker overdue, stage derivation, non-PII & CSV safety
  const ov30 = ref.computeReferralOverdue({
    screenDate: '2026-11-20',
    stage: 'detected',
    todayIso: '2026-12-25',
  });
  assert.equal(ov30.level, 'critical');
  assert.equal(ov30.daysSinceScreen, 35);

  const ov14 = ref.computeReferralOverdue({
    screenDate: '2026-12-08',
    stage: 'detected',
    todayIso: '2026-12-25',
  });
  assert.equal(ov14.level, 'warning');
  assert.equal(ov14.daysSinceScreen, 17);

  const ovMissed = ref.computeReferralOverdue({
    screenDate: '2026-12-10',
    stage: 'appointed',
    appointmentDate: '2026-12-20',
    todayIso: '2026-12-25',
  });
  assert.equal(ovMissed.level, 'missed_appt');

  const ovClosed = ref.computeReferralOverdue({
    screenDate: '2026-10-01',
    stage: 'treated',
    appointmentDate: '2026-10-15',
    todayIso: '2026-12-25',
  });
  assert.equal(ovClosed.level, 'none');

  const rowDetected = ref.buildReferralTrackerRow({
    type: 'FIT',
    person: { person_id: '001', cid: sampleCid, title: 'นาย', fname: 'เอ', lname: 'บี', birth_date: '1964-01-01', moo: '14', house: '10', vhv: 'อสม.แดง' },
    screenDate: '2026-12-01',
    todayIso: '2026-12-25',
  });
  assert.equal(rowDetected.stage, 'detected');
  assert.ok(!JSON.stringify(rowDetected).includes(sampleCid));

  const rowIssued = ref.buildReferralTrackerRow({
    type: 'HEP',
    person: { person_id: '002', cid: sampleCid, title: 'นาง', fname: 'ซี', lname: 'ดี', moo: '14', house: '11', vhv: 'อสม.ฟ้า' },
    screenDate: '2026-12-20',
    hbvResult: 'positive',
    hcvResult: 'positive',
    issuedLog: { refNo: 'REF-HEP-2570-001', appointmentDate: '2026-12-29' },
    todayIso: '2026-12-25',
  });
  assert.equal(rowIssued.stage, 'slip_issued');
  assert.equal(rowIssued.resultSummary, 'HBV+ / HCV+');

  const rowFollowed = ref.buildReferralTrackerRow({
    type: 'FIT',
    person: { person_id: '003', cid: sampleCid, title: 'นาย', fname: 'อี', lname: 'เอฟ', moo: '1', house: '5' },
    screenDate: '2026-11-01',
    issuedLog: { refNo: 'REF-FIT-2570-002' },
    followupLog: { stage: 'confirmed', confirmOutcome: 'polyp', confirmDate: '2026-12-10', treatmentNote: '=1+1' },
    todayIso: '2026-12-25',
  });
  assert.equal(rowFollowed.stage, 'confirmed');
  assert.equal(rowFollowed.overdue.level, 'none');
  assert.equal(rowFollowed.confirmOutcomeLabel, 'พบติ่งเนื้อ (Polyp)');

  const followupAudit = ref.buildReferralFollowupAuditDetails({
    type: 'FIT',
    personId: '003',
    cid: sampleCid,
    stage: 'confirmed',
    confirmOutcome: 'polyp',
  });
  assert.ok(!JSON.stringify(followupAudit).includes(sampleCid));
  assert.equal(followupAudit.maskedCid, '1-xxxx-xxxxx-xx-8');

  const csv = ref.buildReferralTrackerCsv([rowFollowed]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes("'=1+1"), 'CSV must neutralize formula injection');

  // 5. Babel JSX parse checks
  for (const rel of [
    'lib/screening-referral.mjs',
    'app/api/screening-referral/route.js',
    'components/ScreeningReferralModal.jsx',
    'components/ReferralFollowupTracker.jsx',
    'app/hosxp-review/page.js',
    'app/screening/page.js',
    'components/FitScreeningHosxpQueue.jsx',
    'components/HepScreeningHosxpQueue.jsx',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(rel), { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }

  console.log('PASS: screening-referral templates, official Thai A4 forms, XSS escaping, non-PII audit/copy, and Babel parse checks');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
