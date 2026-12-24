const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

(async () => {
  const dental = await import('../lib/dental-screening.mjs');

  // 1. Age-group defaults
  assert.equal(dental.defaultDentitionMode(3), 'deciduous');
  assert.equal(dental.defaultDentitionMode(8), 'mixed');
  assert.equal(dental.defaultDentitionMode(25), 'permanent');
  assert.equal(dental.defaultDentitionMode(68), 'permanent');

  assert.equal(dental.inferDentalCareTypeId(25, true), 1);
  assert.equal(dental.inferDentalCareTypeId(4, false), 2);
  assert.equal(dental.inferDentalCareTypeId(9, false), 3);
  assert.equal(dental.inferDentalCareTypeId(65, false), 4);
  assert.equal(dental.inferDentalCareTypeId(35, false), 5);

  // Check real dttm default presets
  assert.ok(dental.defaultDtmainCodes(2, 2).includes('000159')); // อนุบาล ออกหน่วย
  assert.ok(dental.defaultDtmainCodes(3, 2).includes('000160')); // ประถม ออกหน่วย
  assert.ok(dental.defaultDtmainCodes(1, 1).includes('000164')); // ANC
  assert.ok(dental.defaultDtmainCodes(4, 1).includes('000167')); // ผู้สูงอายุ / ทั้งปาก

  // 2. DMFT / dmft / posterior occlusion / gum worst score / ICD-10 / PP Special
  const sAdult = dental.computeDentalSummary({
    dentitionMode: 'permanent',
    age: 65,
    dentalCareTypeId: 4,
    teethMap: {
      '16': 'D',
      '26': 'F',
      '36': 'M',
      '46': 'R',
      '17': 'M',
      '27': 'M',
    },
    gumSextants: { '1': 0, '2': 1, '3': 2, '4': 3, '5': 0, '6': 9 },
  });
  assert.equal(sAdult.pcaries, 2); // 16 (D) + 46 (R)
  assert.equal(sAdult.pfilling, 1); // 26 (F)
  assert.equal(sAdult.pextract, 3); // 36, 17, 27
  assert.equal(sAdult.dmftTotal, 6);
  assert.equal(sAdult.pteeth, 29); // 32 - 3 missing (M)
  assert.equal(sAdult.elderlyHas20Teeth, true);
  assert.equal(sAdult.gumResult, 3); // worst non-9 CPI
  assert.equal(sAdult.needScaling, 'Y');
  assert.equal(sAdult.needFluoride, 'Y');
  assert.equal(sAdult.needPfilling, 1);
  assert.equal(sAdult.needPfillingTc, '16');
  assert.equal(sAdult.needPextract, 1);
  assert.equal(sAdult.needPextractTc, '46');
  assert.equal(sAdult.permanentPerma, 4); // 17/47, 16/46(R), 26/36(M), 27/37 lost -> 4 left
  assert.ok(sAdult.icd10Codes.includes('Z012'));
  assert.ok(sAdult.icd10Codes.includes('K020'));
  assert.ok(!sAdult.icd10Codes.includes('K029'));
  assert.ok(sAdult.icd10Codes.includes('K083'));
  assert.ok(sAdult.icd10Codes.includes('K053'));
  assert.deepEqual(sAdult.ppSpecialCodes, ['1B1262']);

  // Healthy elderly
  const sHealthy = dental.computeDentalSummary({
    dentitionMode: 'permanent',
    age: 62,
    dentalCareTypeId: 4,
    teethMap: {},
    gumSextants: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0 },
  });
  assert.equal(sHealthy.dmftTotal, 0);
  assert.equal(sHealthy.pteeth, 32);
  assert.equal(sHealthy.permanentPerma, 8);
  assert.equal(sHealthy.overallStatus, 'ปกติ');
  assert.deepEqual(sHealthy.ppSpecialCodes, ['1B1260']);
  assert.ok(!sHealthy.icd10Codes.includes('K020'));

  const sFluoride = dental.computeDentalSummary({
    dentitionMode: 'permanent',
    age: 62,
    dentalCareTypeId: 4,
    teethMap: {},
    gumSextants: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0 },
    overrides: { needFluoride: 'Y' },
  });
  assert.ok(sFluoride.icd10Codes.includes('K020'));

  // Mixed dentition child
  const sMixed = dental.computeDentalSummary({
    dentitionMode: 'mixed',
    age: 8,
    dentalCareTypeId: 3,
    teethMap: { '55': 'D', '65': 'F', '16': 'N', '26': 'L' },
    gumSextants: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0 },
  });
  assert.equal(sMixed.dcaries, 1);
  assert.equal(sMixed.dfilling, 1);
  assert.equal(sMixed.dmftDeciduousTotal, 2);
  assert.equal(sMixed.needSealant, 1);
  assert.equal(sMixed.needSealantTc, '16');

  // 2b. HOSxP advice flags & care presets
  assert.equal(dental.HOSXP_ADVICE_OPTIONS.length, 7);
  assert.ok(dental.DENTAL_CARE_TEXT_PRESETS.length >= 4);
  assert.equal(dental.createDefaultAdviceFlags().advice3, 'Y');
  assert.equal(dental.createDefaultAdviceFlags().advice1, 'N');
  const normAdvice = dental.normalizeAdviceFlags({ advice2: 'Y', advice4: true });
  assert.equal(normAdvice.advice2, 'Y');
  assert.equal(normAdvice.advice4, 'Y');
  assert.equal(normAdvice.advice3, 'N');
  assert.equal(sHealthy.adviceFlags.advice3, 'Y');

  // 3. Print HTML escaping
  const html = dental.buildDentalPrintHtml({
    person: { name: '<script>alert(1)</script>', age: 10, house: '1/2', moo: '3' },
    record: { screen_date: '2026-12-21', dental_care_type_id: 3, service_place_type_id: 2, care_text: '<b>x</b>' },
    summary: sMixed,
  });
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  // 4. SQL migration in PGlite (idempotent + unique constraint + anon denied)
  const db = new PGlite();
  try {
    await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;');
    const sql = read('migrations/20261221_dental_screenings.sql');
    await db.exec(sql);
    await db.exec(sql);

    await db.query(
      "INSERT INTO public.dental_screenings(person_id, screen_date, dentition_mode, overall_status) VALUES('0006424','2026-12-21','permanent','ปกติ')"
    );
    await assert.rejects(
      db.query(
        "INSERT INTO public.dental_screenings(person_id, screen_date, dentition_mode, overall_status) VALUES('0006424','2026-12-21','permanent','ปกติ')"
      ),
      /unique/i
    );
    await db.exec('SET ROLE anon');
    await assert.rejects(db.exec('SELECT * FROM public.dental_screenings'), /permission denied/);
    await db.exec('RESET ROLE');
  } finally {
    await db.close();
  }

  // 5. Babel JSX parse checks
  for (const rel of [
    'lib/dental-screening.mjs',
    'components/dental/DentalOdontogram.jsx',
    'app/api/dental-screening/route.js',
    'app/dental/page.js',
    'components/TopBar.jsx',
    'app/screening/page.js',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(rel), { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }

  console.log('PASS: dental screening engine, live HOSxP mappings, HTML escaping, PGlite migration & RLS, and Babel parse checks');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
