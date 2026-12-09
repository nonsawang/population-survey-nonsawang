const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

(async () => {
  // 1. Babel JSX/JS parse check on guide page and data module
  for (const file of ['app/vhv-guide/page.js', 'lib/vhv-guide-data.mjs']) {
    assert.doesNotThrow(
      () => babel.parseSync(read(file), { filename: file, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${file}`
    );
  }

  // 2. Unit checks on lib/vhv-guide-data.mjs
  const guideData = await import(pathToFileURL(path.join(root, 'lib/vhv-guide-data.mjs')).href);
  const {
    GUIDE_CHAPTERS,
    GUIDE_FAQS,
    FONT_SCALES,
    clampFontScaleLevel,
    resolveChapterIndex,
    buildChapterShareUrl,
  } = guideData;

  assert.equal(GUIDE_CHAPTERS.length, 7);
  const seenIds = new Set();
  const seenSlugs = new Set();
  for (let i = 0; i < GUIDE_CHAPTERS.length; i += 1) {
    const ch = GUIDE_CHAPTERS[i];
    assert.equal(ch.id, i + 1, `Chapter ${i + 1} must have sequential id`);
    assert.ok(!seenIds.has(ch.id));
    assert.ok(ch.slug && !seenSlugs.has(ch.slug));
    seenIds.add(ch.id);
    seenSlugs.add(ch.slug);

    assert.ok(ch.title && ch.displayText && ch.voiceText && ch.tip && ch.mockup);
    assert.ok(Array.isArray(ch.steps) && ch.steps.length >= 3);
    assert.ok(
      Array.isArray(ch.practiceSteps) && ch.practiceSteps.length >= 3,
      `Chapter ${ch.id} must have >= 3 practiceSteps`
    );

    const targets = new Set();
    for (const ps of ch.practiceSteps) {
      assert.ok(ps.targetId && ps.instruction);
      assert.ok(!targets.has(ps.targetId), `Duplicate targetId ${ps.targetId} in chapter ${ch.id}`);
      targets.add(ps.targetId);
    }
  }

  assert.ok(Array.isArray(GUIDE_FAQS) && GUIDE_FAQS.length >= 5);
  for (const faq of GUIDE_FAQS) {
    assert.ok(faq.id && faq.question && faq.answer);
    assert.ok(Array.isArray(faq.steps) && faq.steps.length >= 2);
    assert.ok(seenIds.has(faq.relatedChapterId), `Invalid FAQ chapter ref: ${faq.relatedChapterId}`);
  }

  // Deep link chapter resolution
  assert.equal(resolveChapterIndex('1'), 0);
  assert.equal(resolveChapterIndex(' 3 '), 2);
  assert.equal(resolveChapterIndex('7'), 6);
  assert.equal(resolveChapterIndex('gps'), 2);
  assert.equal(resolveChapterIndex('screening'), 5);
  assert.equal(resolveChapterIndex('map'), 6);
  assert.equal(resolveChapterIndex('99'), 0);
  assert.equal(resolveChapterIndex('0'), 0);
  assert.equal(resolveChapterIndex('bad-slug'), 0);
  assert.equal(resolveChapterIndex(null), 0);

  // Share URL & font scale helpers
  assert.equal(
    buildChapterShareUrl('https://population-survey-nonsawang.vercel.app/', 6),
    'https://population-survey-nonsawang.vercel.app/vhv-guide?chapter=6'
  );
  assert.equal(buildChapterShareUrl('', 3), '/vhv-guide?chapter=3');

  assert.equal(clampFontScaleLevel(-5), 0);
  assert.equal(clampFontScaleLevel(1), 1);
  assert.equal(clampFontScaleLevel(99), FONT_SCALES.length - 1);
  assert.equal(clampFontScaleLevel('bad'), 0);

  // 3. Verify page wires all 7 mockups, deep links, practice mode, font scale, and FAQ
  const pageSrc = read('app/vhv-guide/page.js');
  for (const ch of GUIDE_CHAPTERS) {
    assert.ok(
      pageSrc.includes(`'${ch.mockup}'`) || ch.mockup === 'health-map',
      `Missing mockup renderer check for ${ch.mockup}`
    );
    for (const ps of ch.practiceSteps) {
      assert.ok(
        pageSrc.includes(`targetId="${ps.targetId}"`),
        `Missing practice TargetButton for targetId="${ps.targetId}"`
      );
    }
  }
  assert.ok(pageSrc.includes('?chapter='));
  assert.ok(pageSrc.includes('ก-') && pageSrc.includes('ก+'));
  assert.ok(pageSrc.includes('ลองแตะตามทีละขั้น'));
  assert.ok(pageSrc.includes('GUIDE_FAQS'));

  console.log(
    'PASS vhv-guide: 7 chapters, all interactive tap targets wired, deep-link chapter resolution, font scaling, and FAQ checks'
  );
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
