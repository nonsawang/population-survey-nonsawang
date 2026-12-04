const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// 1. Every modified JSX/JS page and component must parse cleanly with Next.js Babel preset
const jsxFiles = [
  'components/TopBar.jsx',
  'components/MyHouseSurveyProgress.jsx',
  'components/survey/PersonCard.jsx',
  'components/survey/ChronicEditor.jsx',
  'components/survey/AnnualHealthScreening2570Modal.jsx',
  'app/my-houses/page.js',
  'app/page.js',
  'app/screening/page.js',
  'app/map/MapComponent.js',
];

for (const file of jsxFiles) {
  const code = read(file);
  assert.doesNotThrow(
    () => babel.parseSync(code, { filename: file, presets: [require.resolve('next/babel')] }),
    `Babel JSX parse failed for ${file}`
  );
}

// 2. TopBar Option 1 VHV navigation checks
{
  const topBar = read('components/TopBar.jsx');
  assert.ok(topBar.includes("['/my-houses', 'บ้านของฉัน'"));
  assert.ok(topBar.includes("['/?survey=1', 'สำรวจครัวเรือน'"));
  assert.ok(topBar.includes("['/screening', 'คัดกรอง'"));
  assert.ok(topBar.includes("['/map', 'แผนที่'"));
  assert.ok(topBar.includes('vhv-bottom-nav'));
  assert.ok(topBar.includes('href="/vhv-guide"'));
  assert.ok(topBar.includes('<span>คู่มือ</span>'));
  assert.ok(topBar.includes('<span>ออก</span>'));
  assert.ok(topBar.includes('has-vhv-bottom-nav'));
  assert.ok(topBar.includes('survey:open-search'));
  // Staff/Admin full menu remains intact
  assert.ok(topBar.includes("'/hosxp-review'"));
  assert.ok(topBar.includes("'/dashboard'"));
}

// 3. My Houses compact layout checks
{
  const myHousesPage = read('app/my-houses/page.js');
  assert.ok(myHousesPage.includes('is-vhv-clean'));
  assert.ok(!myHousesPage.includes('วิดีโอสอนใช้งาน อสม.'));

  const myProgress = read('components/MyHouseSurveyProgress.jsx');
  assert.ok(myProgress.includes('บ้านของฉัน ({houseCounts.total} หลัง)'));
  assert.ok(myProgress.includes('quick-house-search'));
  assert.ok(myProgress.includes("{ key: 'pending', label: 'ค้าง'"));
  assert.ok(myProgress.includes("{ key: 'complete', label: 'เสร็จ'"));
  assert.ok(myProgress.includes("{ key: 'all', label: 'ทั้งหมด'"));
}

// 4. Survey page Sticky Header, search reset event, pending/completed split
{
  const surveyPage = read('app/page.js');
  assert.ok(surveyPage.includes('vhv-house-sticky'));
  assert.ok(surveyPage.includes('survey:open-search'));
  assert.ok(surveyPage.includes('is-vhv-clean'));
  assert.ok(surveyPage.includes('vhvPendingMembers'));
  assert.ok(surveyPage.includes('vhvCompletedMembers'));
  assert.ok(surveyPage.includes('compactDone: true'));
}

// 5. PersonCard 2-tab layout & anti-clipping checks
{
  const card = read('components/survey/PersonCard.jsx');
  assert.ok(card.includes('role="tablist"'));
  assert.ok(card.includes('role="tab"'));
  assert.ok(card.includes("setActiveTab('survey')"));
  assert.ok(card.includes("setActiveTab('screen70')"));
  assert.ok(card.includes('สำรวจข้อมูล (3 ข้อ)'));
  assert.ok(card.includes('คัดกรองปี 2570'));
  assert.ok(card.includes("minWidth: 0"));
  assert.ok(card.includes('flexShrink: 0'));
}

// 6. Screening, Map, and CSS compatibility with fixed VHV bottom bar + VHV Annual 2570-only restriction
{
  const screening = read('app/screening/page.js');
  assert.ok(screening.includes("user.role !== 'vhv'") || screening.includes("const isVhv = user.role === 'vhv'"));
  assert.ok(screening.includes("user?.role === 'vhv' && currentKPI !== 'ANNUAL2570'"));
  assert.ok(screening.includes("if (user?.role === 'vhv' && type !== 'ANNUAL2570') return;"));
  assert.ok(screening.includes("if (user?.role === 'vhv') return;"));
  assert.ok(screening.includes('{!isVhv && currentKPI && currentKPI !== \'ANNUAL2570\' &&'));

  const dataRoute = read('app/api/data/[...path]/route.js');
  assert.ok(dataRoute.includes('VHV_ANNUAL_SCREENING_ONLY'));

  const mapComp = read('app/map/MapComponent.js');
  assert.ok(mapComp.includes('gis-map-shell'));

  const css = read('app/globals.css');
  assert.ok(css.includes('.vhv-bottom-nav'));
  assert.ok(css.includes('.vhv-house-sticky'));
  assert.ok(css.includes('.survey-page.is-vhv-clean .card-person'));
  assert.ok(css.includes('body.has-vhv-bottom-nav .gis-map-shell'));
  assert.ok(css.includes('body.has-vhv-bottom-nav .screening-save-actions'));
  assert.ok(css.includes('.screening-modal-2570 .modal-dialog'));
  assert.ok(css.includes('.screening-modal-2570 .modal-content'));
  assert.ok(css.includes('.screening-modal-2570 .modal-footer'));

  // 7. Annual Health Screening 2570 mobile-first UI checks
  assert.ok(screening.includes('showAnnualFilters'));
  assert.ok(screening.includes('ตัวกรอง'));
  assert.ok(screening.includes('รอคัดกรอง'));
  assert.ok(screening.includes('ผู้สูงอายุ 60+'));

  const modal2570 = read('components/survey/AnnualHealthScreening2570Modal.jsx');
  assert.ok(modal2570.includes('screening-modal-2570'));
  assert.ok(modal2570.includes('visibleTabs'));
  assert.ok(modal2570.includes('profile.age >= 60 || showAll22'));
  assert.ok(modal2570.includes('goPrevStep'));
  assert.ok(modal2570.includes('goNextStep'));
  assert.ok(modal2570.includes('moreMenuOpen'));
  assert.ok(modal2570.includes('inputMode="decimal"'));
  assert.ok(modal2570.includes('inputMode="numeric"'));
}

console.log('PASS VHV mobile UI Option 1: JSX parse, 4-tab bottom bar, top-right guide/logout, sticky house header, 2-tab PersonCard, anti-clipping, CSS clearances');
