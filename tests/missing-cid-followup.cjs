const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const babel = require('next/dist/compiled/babel/core');
const matcher = require('../scripts/hosxp-missing-cid-match.cjs');

const root = path.resolve(__dirname, '..');

function makeValidCid(prefix12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(prefix12[i]) * (13 - i);
  return `${prefix12}${(11 - (sum % 11)) % 10}`;
}

(async () => {
  const mod = await import(
    pathToFileURL(path.join(root, 'lib/missing-cid-followup.mjs')).href
  );
  const {
    MISSING_CID_REASONS,
    buildMissingCidLeaderboard,
    buildLineFollowupMessage,
    buildMissingCidA4PrintHtml,
  } = mod;

  assert.ok(MISSING_CID_REASONS.length >= 5);

  const sampleRows = [
    {
      person_id: 'P-1',
      fullname: 'นายทดสอบ <script>alert(1)</script>',
      moo: '1',
      house: '12',
      vhv: 'อสม. ก',
      birth_date: null,
      relation: 'ผู้อาศัย',
      followup_note: null,
    },
    {
      person_id: 'P-2',
      fullname: 'นางสมหญิง ดีงาม',
      moo: '1',
      house: '5',
      vhv: 'อสม. ก',
      birth_date: '1980-05-01',
      relation: 'บุตร',
      followup_note: { reasonCode: 'newborn_pending' },
    },
    {
      person_id: 'P-3',
      fullname: 'ด.ช.ตัวน้อย น่ารัก',
      moo: '22',
      house: '99',
      vhv: 'อสม. ข',
      birth_date: '2026-01-01',
      relation: 'บุตร',
      followup_note: null,
    },
  ];

  // 1. Leaderboard sorting
  const lb = buildMissingCidLeaderboard(sampleRows);
  assert.equal(lb.byMoo[0].moo, '1');
  assert.equal(lb.byMoo[0].total, 2);
  assert.equal(lb.byMoo[0].missingDob, 1);
  assert.equal(lb.byMoo[0].withReason, 1);
  assert.equal(lb.byMoo[1].moo, '22');
  assert.equal(lb.byVhv[0].vhv, 'อสม. ก');
  assert.equal(lb.byVhv[0].total, 2);

  // 2. LINE message formatting + zero raw 13-digit CID leakage
  const rawCid = makeValidCid('145990034410');
  const lineMsg = buildLineFollowupMessage({
    rows: [...sampleRows, { ...sampleRows[0], fullname: `หลุดเลข ${rawCid}` }],
    moo: '1',
  });
  assert.ok(lineMsg.includes('หมู่ที่ 1'));
  assert.ok(lineMsg.includes('อสม. ก'));
  assert.ok(lineMsg.includes('ขาดเลขบัตร+วันเกิด'));
  assert.ok(lineMsg.includes('เด็กแรกเกิดรอสูติบัตร'));
  assert.ok(lineMsg.includes('/my-houses'));
  assert.ok(!lineMsg.includes(rawCid), 'LINE message must never expose raw 13-digit CID');

  // 3. A4 print HTML: per-VHV page break, 13 digit boxes, XSS escaping
  const html = buildMissingCidA4PrintHtml({ rows: sampleRows, moo: '' });
  assert.ok(html.includes('page-break'));
  assert.ok(html.includes('class="dbox'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  // 4. HOSxP matcher tiers & masked-only output
  const cid1 = makeValidCid('145990034411');
  const cid2 = makeValidCid('145990034412');
  const cid3 = makeValidCid('145990034413');
  const cid4 = makeValidCid('145990034414');
  const cid5 = makeValidCid('145990034415');
  const { summary, matches } = matcher.matchMissingCidRows(
    [
      { person_id: 'P-a', fname: 'ก', lname: 'หนึ่ง', birth_date: '1990-01-01', house: '1', moo: '1' },
      { person_id: 'P-b', fname: 'ข', lname: 'สอง', birth_date: null, house: '22', moo: '5' },
      { person_id: 'P-c', fname: 'ค', lname: 'สาม', birth_date: null, house: '99', moo: '8' },
      { person_id: 'P-d', fname: 'ง', lname: 'สี่', birth_date: null, house: '10', moo: '3' },
      { person_id: 'P-e', fname: 'จ', lname: 'ห้า', birth_date: null, house: '10', moo: '3' },
    ],
    [
      { source: 'person', person_id: 1, hn: '0000001', cid: cid1, fname: 'ก', lname: 'หนึ่ง', birthdate: '1990-01-01', house: '9', moo: '2' },
      { source: 'person', person_id: 2, hn: '0000002', cid: cid2, fname: 'ข', lname: 'สอง', birthdate: '1985-05-05', house: '22', moo: '05' },
      { source: 'patient', person_id: null, hn: '0000003', cid: cid3, fname: 'ค', lname: 'สาม', birthdate: '1970-03-03', house: '7', moo: '1' },
      { source: 'person', person_id: 4, hn: '0000004', cid: cid4, fname: 'ง', lname: 'สี่', birthdate: '1971-01-01', house: '1', moo: '1' },
      { source: 'person', person_id: 5, hn: '0000005', cid: cid5, fname: 'ง', lname: 'สี่', birthdate: '1972-02-02', house: '2', moo: '2' },
    ]
  );
  assert.equal(summary.exact_name_dob, 1);
  assert.equal(summary.exact_name_house, 1);
  assert.equal(summary.exact_name_unique, 1);
  assert.equal(summary.exact_name_multi, 1);
  assert.equal(summary.no_match, 1);
  const safeList = matches.map(matcher.sanitizeMatchForOutput);
  const dumped = JSON.stringify(safeList);
  for (const c of [cid1, cid2, cid3, cid4, cid5]) {
    assert.ok(!dumped.includes(c), 'Sanitized match output must never contain raw CID');
  }

  // 5. Babel JSX/JS parse checks & node --check
  for (const rel of [
    'lib/missing-cid-followup.mjs',
    'components/VhvMissingCidBanner.jsx',
    'components/NewPeopleTracker.jsx',
    'app/my-houses/page.js',
    'app/api/new-people/route.js',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.doesNotThrow(
      () => babel.parseSync(src, { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }
  execFileSync(process.execPath, ['--check', path.join(root, 'scripts/hosxp-missing-cid-match.cjs')]);

  console.log('PASS: missing-cid-followup');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
