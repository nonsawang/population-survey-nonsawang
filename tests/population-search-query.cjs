const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');

(async () => {
  const mod = await import(
    pathToFileURL(path.join(root, 'lib/population-search-query.mjs')).href
  );
  const {
    normalizePopulationSearch,
    tokenizeThaiPersonQuery,
    buildPopulationSearchParams,
    applyPopulationSearchToParams,
    buildAgeGroupBirthDateClause,
  } = mod;

  // 1. Thai digits normalization & zero-width stripping
  assert.equal(normalizePopulationSearch(' ๓๔๕๐๕-๐๐๐๐๘๑๓๓\u200b '), '34505-00008133');

  // 2. Exact 13-digit CID (including Thai digits & hyphens)
  const exactRes = buildPopulationSearchParams('๓-๔๕๐๕-๐๐๐๐๘-๑๓-๓', {
    extraAndClauses: ['or(person_discharge_id.is.null,person_discharge_id.neq.1)'],
  });
  assert.equal(exactRes.isExactCid, true);
  assert.equal(exactRes.cidEq, '3450500008133');
  assert.deepEqual(exactRes.andClauses, ['or(person_discharge_id.is.null,person_discharge_id.neq.1)']);

  // 3. Partial CID (4–12 digits)
  const partialRes = buildPopulationSearchParams('๘๑๓๓');
  assert.equal(partialRes.isExactCid, false);
  assert.deepEqual(partialRes.andClauses, ['or(cid.ilike.*8133*,house.ilike.*8133*)']);

  // 4. Multi-word Thai name
  const multiRes = buildPopulationSearchParams('อรทัย อารีเอื้อ');
  assert.equal(multiRes.isExactCid, false);
  assert.deepEqual(multiRes.andClauses, [
    'or(fname.ilike.*อรทัย*,lname.ilike.*อรทัย*,house.ilike.*อรทัย*)',
    'or(fname.ilike.*อารีเอื้อ*,lname.ilike.*อารีเอื้อ*,house.ilike.*อารีเอื้อ*)',
  ]);

  // 5. Glued & standalone Thai title prefixes
  assert.deepEqual(tokenizeThaiPersonQuery('นางอรทัย อารีเอื้อ'), ['อรทัย', 'อารีเอื้อ']);
  assert.deepEqual(tokenizeThaiPersonQuery('นายสมชาย'), ['สมชาย']);
  assert.deepEqual(tokenizeThaiPersonQuery('นาง อรทัย'), ['อรทัย']);
  assert.deepEqual(tokenizeThaiPersonQuery('น.ส.วิภาวรรณ'), ['วิภาวรรณ']);
  assert.deepEqual(tokenizeThaiPersonQuery('นางสาวสมหญิง ดีมาก'), ['สมหญิง', 'ดีมาก']);

  // 6. House numbers (plain and slash format)
  assert.deepEqual(buildPopulationSearchParams('37/1').andClauses, ['house.ilike.*37/1*']);
  assert.deepEqual(buildPopulationSearchParams('37').andClauses, ['house.ilike.*37*']);

  // 7. Special character sanitization
  assert.deepEqual(tokenizeThaiPersonQuery('อรทัย%_(,)"*\\ อารี'), ['อรทัย', 'อารี']);

  // 8. applyPopulationSearchToParams sets raw PostgREST params (no double encoding)
  const params = new URLSearchParams();
  applyPopulationSearchToParams(params, 'นางอรทัย อารีเอื้อ');
  assert.equal(
    params.get('and'),
    '(or(fname.ilike.*อรทัย*,lname.ilike.*อรทัย*,house.ilike.*อรทัย*),or(fname.ilike.*อารีเอื้อ*,lname.ilike.*อารีเอื้อ*,house.ilike.*อารีเอื้อ*))'
  );
  assert.equal(params.get('cid'), null);

  const cidParams = new URLSearchParams();
  applyPopulationSearchToParams(cidParams, '๓๔๕๐๕๐๐๐๐๘๑๓๓');
  assert.equal(cidParams.get('cid'), 'eq.3450500008133');

  // 9. Age group birth_date clauses include BE fallback
  assert.equal(buildAgeGroupBirthDateClause('all', '2026-12-28'), null);
  assert.equal(
    buildAgeGroupBirthDateClause('0-5', '2026-12-28'),
    'or(birth_date.gte.2020-12-28,birth_date.gte.2400-01-01)'
  );
  assert.equal(
    buildAgeGroupBirthDateClause('6-12', '2026-12-28'),
    'or(and(birth_date.gte.2013-12-28,birth_date.lte.2021-12-28),birth_date.gte.2400-01-01)'
  );
  assert.equal(
    buildAgeGroupBirthDateClause('13-59', '2026-12-28'),
    'or(and(birth_date.gte.1966-12-28,birth_date.lte.2014-12-28),birth_date.gte.2400-01-01)'
  );
  assert.equal(
    buildAgeGroupBirthDateClause('60+', '2026-12-28'),
    'or(birth_date.lte.1967-12-28,birth_date.gte.2400-01-01)'
  );

  // 10. Babel parse checks for all touched files
  for (const rel of [
    'lib/population-search-query.mjs',
    'app/api/dental-screening/route.js',
    'app/api/thai-med/route.js',
    'components/survey/PersonSearch.jsx',
  ]) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.doesNotThrow(
      () => babel.parseSync(src, { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }

  console.log('PASS: population-search-query');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
