const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

(async () => {
  // 1. Babel JSX/JS parse check across all touched/new files
  const files = [
    'components/GuidedTour.jsx',
    'lib/guided-tour-config.mjs',
    'components/TopBar.jsx',
    'components/MyHouseSurveyProgress.jsx',
    'components/survey/PersonCard.jsx',
    'app/page.js',
    'app/screening/page.js',
    'components/survey/AnnualHealthScreening2570Modal.jsx',
  ];
  for (const file of files) {
    assert.doesNotThrow(
      () => babel.parseSync(read(file), { filename: file, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${file}`
    );
  }

  // 2. Unit tests for lib/guided-tour-config.mjs
  const cfg = await import(pathToFileURL(path.join(root, 'lib/guided-tour-config.mjs')).href);
  const {
    TOUR_STORAGE_PREFIX,
    tourStorageKey,
    shouldAutoStartTour,
    markTourSeen,
    computeSpotlightTooltipPosition,
    GUIDED_TOURS,
  } = cfg;

  assert.equal(tourStorageKey('my-houses'), `${TOUR_STORAGE_PREFIX}my-houses`);
  assert.equal(shouldAutoStartTour('my-houses', null), false);

  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
  };
  assert.equal(shouldAutoStartTour('my-houses', mockStorage), true);
  markTourSeen('my-houses', mockStorage);
  assert.equal(shouldAutoStartTour('my-houses', mockStorage), false);
  assert.equal(shouldAutoStartTour('survey-house', mockStorage), true);

  // Safe storage error handling
  const brokenStorage = {
    getItem: () => { throw new Error('SecurityError'); },
    setItem: () => { throw new Error('QuotaExceeded'); },
  };
  assert.equal(shouldAutoStartTour('my-houses', brokenStorage), false);
  assert.doesNotThrow(() => markTourSeen('my-houses', brokenStorage));

  // Position calculation tests
  const posBelow = computeSpotlightTooltipPosition({
    targetRect: { top: 80, left: 20, bottom: 130, width: 200, height: 50 },
    viewportWidth: 360,
    viewportHeight: 740,
  });
  assert.equal(posBelow.placement, 'bottom');
  assert.equal(posBelow.top, 144);
  assert.ok(posBelow.left >= 12 && posBelow.left + posBelow.width <= 348);

  const posAbove = computeSpotlightTooltipPosition({
    targetRect: { top: 620, left: 280, bottom: 680, width: 70, height: 60 },
    viewportWidth: 360,
    viewportHeight: 740,
  });
  assert.equal(posAbove.placement, 'top');
  assert.ok(posAbove.top >= 12 && posAbove.top < 620);
  assert.ok(posAbove.left >= 12 && posAbove.left + posAbove.width <= 348, 'Must clamp horizontally on narrow phone');

  const posCenterNull = computeSpotlightTooltipPosition({
    targetRect: null,
    viewportWidth: 360,
    viewportHeight: 740,
  });
  assert.equal(posCenterNull.placement, 'center');
  assert.ok(posCenterNull.top >= 12 && posCenterNull.left >= 12);

  // Tour definition completeness
  assert.equal(GUIDED_TOURS['my-houses'].length, 4);
  assert.equal(GUIDED_TOURS['survey-house'].length, 3);
  assert.equal(GUIDED_TOURS.screening.length, 3);
  assert.equal(GUIDED_TOURS['screening-2570-modal'].length, 2);
  for (const [id, steps] of Object.entries(GUIDED_TOURS)) {
    for (const s of steps) {
      assert.ok(s.selector && s.title && s.description, `Incomplete step in ${id}`);
    }
  }

  // 3. Static anchor wiring verification across target pages/components
  const combinedTargetSources = [
    read('components/TopBar.jsx'),
    read('components/MyHouseSurveyProgress.jsx'),
    read('components/survey/PersonCard.jsx'),
    read('app/page.js'),
    read('app/screening/page.js'),
    read('components/survey/AnnualHealthScreening2570Modal.jsx'),
  ].join('\n');

  for (const steps of Object.values(GUIDED_TOURS)) {
    for (const step of steps) {
      const m = /\[data-tour="([^"]+)"\]/.exec(step.selector);
      assert.ok(m, `Expected data-tour selector in ${step.selector}`);
      assert.ok(
        combinedTargetSources.includes(`data-tour="${m[1]}"`) ||
          combinedTargetSources.includes(`'${m[1]}'`),
        `Missing data-tour="${m[1]}" attribute in target components`
      );
    }
  }

  assert.ok(read('components/MyHouseSurveyProgress.jsx').includes('tourId="my-houses"'));
  assert.ok(read('app/page.js').includes('tourId="survey-house"'));
  assert.ok(read('app/screening/page.js').includes('tourId="screening"'));
  assert.ok(read('components/survey/AnnualHealthScreening2570Modal.jsx').includes('tourId="screening-2570-modal"'));
  assert.ok(read('components/GuidedTour.jsx').includes('querySelectorAll'));

  console.log(
    'PASS guided-tour: JSX parse, storage helpers, viewport spotlight clamping, and DOM anchor wiring across my-houses, survey, and screening'
  );
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
