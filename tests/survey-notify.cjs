const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');

(async () => {
  const qrMod = await import(pathToFileURL(path.join(root, 'lib/qr-svg.mjs')).href);
  const swMod = await import(pathToFileURL(path.join(root, 'lib/survey-work.js')).href);
  const notifyMod = await import(pathToFileURL(path.join(root, 'lib/survey-notify.mjs')).href);

  // 1. Offline QR Code SVG generator
  const matrix = qrMod.encodeQrMatrix(notifyMod.DEFAULT_MY_HOUSES_URL);
  assert.ok(Array.isArray(matrix) && matrix.length >= 21 && matrix.length <= 41);
  assert.equal(matrix.length, matrix[0].length, 'QR matrix must be square');
  // Top-left finder corners must be dark
  assert.equal(matrix[0][0], true);
  assert.equal(matrix[6][6], true);
  assert.equal(matrix[3][3], true);
  assert.equal(matrix[1][1], false);
  const svg = qrMod.buildQrSvg(notifyMod.DEFAULT_MY_HOUSES_URL, { size: 80 });
  assert.ok(svg.startsWith('<svg '));
  assert.ok(svg.includes('shape-rendering="crispEdges"'));
  assert.ok(svg.includes('</svg>'));

  // 2. Sample rows & summaries
  const sampleRows = [
    { person_id: '1', moo: '4', house: '10', vhv: 'อสม. ก', residency_type: '1', status_model_version: 1, person_discharge_id: 9 },
    { person_id: '2', moo: '4', house: '10', vhv: 'อสม. ก', residency_type: '', status_model_version: 1, person_discharge_id: 9 },
    { person_id: '3', moo: '4', house: '11', vhv: 'อสม. ก', residency_type: '', status_model_version: 1, person_discharge_id: 9 },
    { person_id: '4', moo: '4', house: '12', vhv: 'อสม. ข <script>alert(1)</script>', residency_type: '1', status_model_version: 1, person_discharge_id: 9 },
    { person_id: '5', moo: '2', house: '20', vhv: 'อสม. ค', residency_type: '1', status_model_version: 1, person_discharge_id: 9 },
  ];
  const staffSummary = swMod.summarizeStaffSurvey(sampleRows);
  const ann = notifyMod.normalizeSurveyAnnouncement({
    active: true,
    title: 'สำรวจรอบที่ 1 ครบ 80%',
    message: 'เน้นปิดบ้านเกือบครบก่อนนะครับ',
    targetPct: 80,
    deadlineDate: '2027-01-15',
  });
  assert.equal(ann.active, true);
  assert.equal(ann.targetPct, 80);
  assert.equal(notifyMod.normalizeSurveyAnnouncement({ targetPct: 999 }).targetPct, 80);
  assert.equal(notifyMod.computeDaysRemaining('2027-01-15', '2027-01-10'), 5);
  assert.equal(notifyMod.computeDaysRemaining('2027-01-10', '2027-01-10'), 0);
  assert.equal(notifyMod.computeDaysRemaining('2027-01-08', '2027-01-10'), -2);

  // 3. All 4 LINE message builders + zero raw 13-digit CID leakage
  const rawCid = '1459900344108';
  const overviewMsg = notifyMod.buildSurveyLineOverviewMessage({ staffSummary, announcement: ann });
  assert.ok(overviewMsg.includes('หมู่ 2'));
  assert.ok(overviewMsg.includes('หมู่ 4'));
  assert.ok(overviewMsg.includes('สำรวจรอบที่ 1 ครบ 80%'));
  assert.ok(!overviewMsg.includes(rawCid));

  const villageMsg = notifyMod.buildSurveyLineVillageMessage({ staffSummary, moo: '4', announcement: ann });
  assert.ok(villageMsg.includes('หมู่ที่ 4'));
  assert.ok(villageMsg.includes('อสม. ก'));
  assert.ok(villageMsg.includes('ชื่นชม อสม. ที่สำรวจครบแล้ว'));
  assert.ok(!villageMsg.includes(rawCid));

  const ownerRow = staffSummary.owners.find((o) => o.owner === 'อสม. ก');
  const vhvMsg = notifyMod.buildSurveyLineVhvMessage({
    ownerRow,
    rows: [...sampleRows, { person_id: '9', moo: '4', house: rawCid, vhv: 'อสม. ก', residency_type: '', status_model_version: 1, person_discharge_id: 9 }],
  });
  assert.ok(vhvMsg.includes('สำรวจบางส่วน (เกือบครบ'));
  assert.ok(vhvMsg.includes('บ้าน 10'));
  assert.ok(vhvMsg.includes('ยังไม่เริ่มสำรวจ'));
  assert.ok(vhvMsg.includes('11'));
  assert.ok(!vhvMsg.includes(rawCid), 'VHV LINE message must strip raw 13-digit sequences');

  const partialMsg = notifyMod.buildSurveyLinePartialQuickWinMessage({ rows: sampleRows, moo: '4' });
  assert.ok(partialMsg.includes('บ้านเกือบครบ'));
  assert.ok(partialMsg.includes('10(ค้าง1)'));
  assert.ok(!partialMsg.includes(rawCid));

  // 4. Per-VHV A4 print HTML with embedded QR SVG & XSS escaping
  const html = notifyMod.buildSurveyFieldWorkPerVhvHtml({
    rows: sampleRows,
    moo: '',
    pinnedSet: new Set([JSON.stringify(['4', '10'])]),
  });
  assert.ok(html.includes('<svg '));
  assert.ok(html.includes('สแกนเข้า /my-houses'));
  assert.ok(html.includes('page-break'));
  assert.ok(html.includes('เกือบครบ (ค้าง 1/2 คน)'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  // 5. Babel JSX/JS parse checks on all 7 files
  for (const rel of [
    'lib/qr-svg.mjs',
    'lib/survey-notify.mjs',
    'app/api/survey-announcement/route.js',
    'components/VhvSurveyAnnouncementBanner.jsx',
    'components/StaffSurveyOverview.jsx',
    'components/SurveyWorkPanel.jsx',
    'app/my-houses/page.js',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.doesNotThrow(
      () => babel.parseSync(src, { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }

  console.log('PASS: survey-notify (QR SVG, 4 LINE builders, per-VHV A4 print, announcement & Babel parse)');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
