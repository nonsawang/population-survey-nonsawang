const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

(async () => {
  const tm = await import('../lib/thai-med-service.mjs');

  // 1. Default outreach mode ('N') & live HN 0020117 reference mapping
  const dflt = tm.createDefaultThaiMedDraft();
  assert.equal(dflt.inHospcodeService, 'N', 'Must default to outreach (N)');
  assert.equal(dflt.includeOpdFee, false, 'Must not include 100 THB OPD fee');
  assert.equal(dflt.operations[0].itemId, 63);

  const armZone = tm.THAI_MED_BODY_ZONES.find((z) => z.key === 'arm');
  assert.equal(armZone.icd10Primary, 'M6263');
  assert.equal(armZone.icd10ThaiMed, 'U7503');
  assert.equal(armZone.organId, 33);

  // 2. Summary total without 100 THB OPD fee = 250
  const sRef = tm.computeThaiMedSummary({
    ...dflt,
    bodyZoneKey: 'arm',
    icd10Primary: 'M6263',
    icd10ThaiMed: 'U7503',
    organId: 33,
    vitals: { bps: '117', bpd: '72', pulse: '80', temperature: '37', bw: '51', height: '155' },
  });
  assert.equal(sRef.operationTotal, 250);
  assert.equal(sRef.opdFee, 0);
  assert.equal(sRef.grandTotal, 250);
  assert.equal(sRef.bmi, 21.228);
  assert.deepEqual(sRef.icd10Codes, ['M6263', 'U7503']);
  assert.equal(sRef.safety.hasRedFlag, false);

  // Even legacy drafts with includeOpdFee: true must not add 100 THB OPD fee
  const sLegacyOpd = tm.computeThaiMedSummary({ ...dflt, includeOpdFee: true });
  assert.equal(sLegacyOpd.opdFee, 0);
  assert.equal(sLegacyOpd.grandTotal, 250);

  // 3. Strict mode separation: massage strips herbalDrugs; herbal strips operations
  const sMassageStripsHerbs = tm.computeThaiMedSummary({
    ...dflt,
    serviceKind: 'massage',
    herbalDrugs: [{ icode: '1660112', qty: 1 }],
  });
  assert.equal(sMassageStripsHerbs.serviceKind, 'massage');
  assert.equal(sMassageStripsHerbs.operations.length, 1);
  assert.equal(sMassageStripsHerbs.herbalDrugs.length, 0);
  assert.equal(sMassageStripsHerbs.drugTotal, 0);
  assert.equal(sMassageStripsHerbs.grandTotal, 250);

  const herbalDraft = tm.createDefaultThaiMedDraft({ serviceKind: 'herbal' });
  assert.equal(herbalDraft.serviceKind, 'herbal');
  assert.equal(herbalDraft.operations.length, 0);
  assert.ok(tm.THAI_MED_HERBAL_PRESETS.length >= 6);
  const sWithHerbs = tm.computeThaiMedSummary({
    ...herbalDraft,
    operations: [{ key: '63:3903052', itemId: 63, icode: '3903052', minutes: 60 }], // must be stripped!
    herbalDrugs: [
      { icode: '1660112', qty: 1 },
      { icode: '1800515', qty: 20, nedReason: 'ec' },
    ],
  });
  assert.equal(sWithHerbs.serviceKind, 'herbal');
  assert.equal(sWithHerbs.operations.length, 0);
  assert.equal(sWithHerbs.operationTotal, 0);
  assert.equal(sWithHerbs.drugTotal, 115);
  assert.equal(sWithHerbs.grandTotal, 115);
  assert.equal(tm.THAI_MED_NED_REASONS.length, 6);
  assert.equal(tm.normalizeNedReason('ed'), 'ED');
  assert.equal(tm.normalizeNedReason('ZZ'), '');
  assert.equal(sWithHerbs.herbalDrugs[0].nedReason, '');
  assert.equal(sWithHerbs.herbalDrugs[1].nedReason, 'EC');
  const auditHerb = tm.buildThaiMedAuditDetails({
    personId: '0020117',
    cid: '1459900344108',
    screenDate: '2026-12-29',
    draft: herbalDraft,
    summary: sWithHerbs,
    recordedBy: 'staff',
  });
  assert.equal(auditHerb.serviceKind, 'herbal');
  assert.equal(auditHerb.herbalDrugs[1].nedReason, 'EC');

  // 4. Promotion operation auto-adds U778 when thaiMed empty
  const sPromote = tm.computeThaiMedSummary({
    ...dflt,
    icd10ThaiMed: '',
    operations: [{ itemId: 56, minutes: 15 }],
  });
  assert.ok(sPromote.icd10Codes.includes('U778'));

  // 4B. Massage+Compress UC (3903052) vs Direct-Billing OFC/LGO (3905558)
  assert.equal(tm.resolveThaiMedOperation({ itemId: 63, minutes: 60 }).icode, '3903052');
  assert.equal(tm.resolveThaiMedOperation({ key: '63:3903052', itemId: 63 }).icode, '3903052');
  assert.equal(tm.resolveThaiMedOperation({ key: '63:3905558', itemId: 63 }).icode, '3905558');
  assert.equal(tm.resolveThaiMedOperation({ itemId: 63, icode: '3905558' }).key, '63:3905558');

  const sDirect = tm.computeThaiMedSummary({
    ...dflt,
    operations: [{ key: '63:3905558', itemId: 63, icode: '3905558', minutes: 60 }],
  });
  assert.equal(sDirect.operations.length, 1);
  assert.equal(sDirect.operations[0].icode, '3905558');
  assert.equal(sDirect.operationTotal, 250);
  assert.equal(sDirect.opdFee, 0);
  assert.equal(sDirect.grandTotal, 250);

  // Mutual exclusion: passing both UC and Direct-Billing keeps only 1 (never bills 500)
  const sBoth = tm.computeThaiMedSummary({
    ...dflt,
    operations: [
      { key: '63:3903052', itemId: 63, icode: '3903052', minutes: 60 },
      { key: '63:3905558', itemId: 63, icode: '3905558', minutes: 60 },
    ],
  });
  assert.equal(sBoth.operations.length, 1);
  assert.equal(sBoth.operations[0].icode, '3905558');
  assert.equal(sBoth.operationTotal, 250);

  const auditDirect = tm.buildThaiMedAuditDetails({
    personId: '0020117',
    cid: '1459900344108',
    screenDate: '2026-12-28',
    draft: dflt,
    summary: sDirect,
    recordedBy: 'staff',
  });
  assert.equal(auditDirect.operations[0].key, '63:3905558');
  assert.equal(auditDirect.operations[0].icode, '3905558');

  // Legacy draft without key/icode resolves to UC 3903052
  const sLegacy = tm.computeThaiMedSummary({
    ...dflt,
    operations: [{ itemId: 63, minutes: 60 }],
  });
  assert.equal(sLegacy.operations[0].key, '63:3903052');
  assert.equal(sLegacy.operations[0].icode, '3903052');

  // 5. Red-flag safety alerts
  assert.equal(tm.evaluateThaiMedSafety({ bps: '165', bpd: '95', temperature: '37' }).hasRedFlag, true);
  assert.equal(tm.evaluateThaiMedSafety({ bps: '120', bpd: '80', temperature: '38.2' }).hasRedFlag, true);
  assert.equal(tm.evaluateThaiMedSafety({ hasOpenWound: true }).hasRedFlag, true);
  assert.equal(tm.evaluateThaiMedSafety({ hasFracture: true }).hasRedFlag, true);

  // 6. Privacy: zero raw 13-digit CID in audit payload
  const sampleCid = '1459900344108';
  const audit = tm.buildThaiMedAuditDetails({
    personId: '0020117',
    cid: sampleCid,
    screenDate: '2026-12-24',
    draft: dflt,
    summary: sWithHerbs,
    recordedBy: 'staff',
  });
  assert.ok(!JSON.stringify(audit).includes(sampleCid));
  assert.equal(audit.maskedCid, '1-xxxx-xxxxx-xx-8');
  assert.equal(audit.inHospcodeService, 'N');

  // 7. Print HTML XSS escaping & herbal drug display
  const html = tm.buildThaiMedPrintHtml({
    person: { name: '<script>alert(1)</script>', age: 55, house: '12', moo: '14' },
    record: { ...dflt, screenDate: '2026-12-25', cc: 'ปวดบ่า', note: '<b>test</b>' },
    summary: sWithHerbs,
  });
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('ครีมไพล'));
  assert.ok(html.includes('นอกสถานบริการ'));

  // 8. Babel JSX parse checks
  for (const rel of [
    'lib/thai-med-service.mjs',
    'components/thai-med/ThaiMedBodyMap.jsx',
    'app/api/thai-med/route.js',
    'app/thai-med/page.js',
    'components/TopBar.jsx',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(rel), { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }

  console.log('PASS: thai-med-phase1');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
