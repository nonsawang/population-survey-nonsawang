const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function stripModuleSyntax(src) {
  return src
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
    .replace(/^export\s+const\s+/gm, 'const ')
    .replace(/^export\s+\{[^}]+\};?\r?\n?/gm, '')
    .replace(/^export\s+(async\s+)?function\s+/gm, '$1function ');
}

(async () => {
  // 1. Babel JSX parse check on modified JSX/JS files
  for (const file of ['app/page.js', 'components/NewPeopleTracker.jsx', 'app/api/new-people/route.js']) {
    assert.doesNotThrow(
      () => babel.parseSync(read(file), { filename: file, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${file}`
    );
  }

  // 2. Unit tests for lib/new-house-utils.mjs
  const houseUtils = await import(pathToFileURL(path.join(root, 'lib/new-house-utils.mjs')).href);
  const mergeMod = await import(pathToFileURL(path.join(root, 'lib/person-duplicate-merge.mjs')).href);

  assert.equal(houseUtils.normalizeHouseNo('024/1'), '24/1');
  assert.equal(houseUtils.normalizeHouseNo('24 - 1'), '24/1');
  assert.equal(houseUtils.normalizeHouseNo('บ้านเลขที่ 24 / 01'), '24/1');
  assert.equal(houseUtils.normalizeHouseNo('๒๔/๑'), '24/1');
  assert.equal(houseUtils.normalizeHouseNo('007'), '7');
  assert.equal(houseUtils.normalizeHouseNo('-'), '');
  assert.equal(houseUtils.houseBaseNumber('024/3'), '24');

  const sim = houseUtils.findSimilarHouses('024/1', [
    { house: '024/1', moo: '5', memberCount: 1, headName: 'self' },
    { house: '24/1', moo: '5', memberCount: 4, headName: 'นางสมศรี' },
    { house: '24', moo: '5', memberCount: 3, headName: 'นายบุญมี' },
    { house: '24/2', moo: '5', memberCount: 2, headName: 'นายสมชาย' },
    { house: '124/1', moo: '5', memberCount: 2, headName: 'นางสาย' },
    { house: '99', moo: '5', memberCount: 5, headName: 'นายแดง' },
  ]);
  assert.equal(sim[0].house, '24/1');
  assert.equal(sim[0].matchCode, 'exact_normalized');
  assert.equal(sim[1].house, '24');
  assert.equal(sim[1].matchCode, 'same_base');
  assert.ok(!sim.some((x) => x.house === '99'));

  // 3. Route handler tests for check_name, check_similar_houses, batch_merge, merge_house, delete_new_person
  let role = 'vhv';
  let userMoo = '5';
  let reqBody = {};
  const logs = [];
  const patches = [];
  const deletes = [];

  let mockPopRows = [
    { person_id: '0008602', cid: '1000000000009', title: 'นาง', fname: 'ทองใบ', lname: 'มัชชิมะ', birth_date: '1957-04-03', moo: '5', house: '129', vhv: 'อสม.อ้อยใจ', relation: 'เจ้าบ้าน', residency_type: '1', person_discharge_id: 9, chronic: 'ความดันโลหิตสูง', latitude: 16.1, longitude: 103.6 },
    { person_id: '0009999', cid: '1000000000017', title: 'นาง', fname: 'ทองใบ', lname: 'มัชชิมะ', birth_date: '1980-01-01', moo: '1', house: '10', vhv: 'อสม.ม1', relation: 'ผู้อาศัย', residency_type: '1', person_discharge_id: 9, chronic: 'เบาหวาน', latitude: null, longitude: null },
    { person_id: 'P-1790001', cid: '1000000000009', title: 'นาง', fname: 'ทองใบ', lname: 'มัชชิมะ', birth_date: '1957-04-03', moo: '5', house: '24/1', vhv: 'อสม.อ้อยใจ', relation: 'ผู้อาศัย', residency_type: '3', person_discharge_id: 9, chronic: '-', latitude: null, longitude: null },
    { person_id: 'P-1790002', cid: '1000000000025', title: 'นาย', fname: 'สมชาย', lname: 'ใจดี', birth_date: '1970-05-05', moo: '5', house: '024/1', vhv: 'อสม.อื่น', relation: 'ผู้อาศัย', residency_type: '3', person_discharge_id: 9, chronic: 'ปกติ (ไม่มีโรค)', latitude: null, longitude: null },
    { person_id: '0008888', cid: '1000000000025', title: 'นาย', fname: 'สมชาย', lname: 'ใจดี', birth_date: '1970-05-05', moo: '5', house: '24/1', vhv: 'อสม.อ้อยใจ', relation: 'เจ้าบ้าน', residency_type: '', person_discharge_id: 9, chronic: '-', latitude: 16.12, longitude: 103.67 },
  ];

  const src = stripModuleSyntax(read('app/api/new-people/route.js'));
  const ctx = vm.createContext({
    Response,
    URL,
    URLSearchParams,
    AbortSignal,
    ...mergeMod,
    ...houseUtils,
    authResponse: (b, s = 200) => Response.json(b, { status: s }),
    currentUser: async () => ({ userId: 'u1', username: 'u1', displayName: 'ผู้ใช้ทดสอบ', role, moo: userMoo }),
    databaseConfig: () => ({ url: 'https://fixture.supabase.co', key: 'fixture-key' }),
    getSessionToken: async () => null, // exercise zero-migration REST path cleanly
    sameOrigin: () => true,
    readBody: async () => reqBody,
    isReadOnly: () => false,
    readOnlyResponse: () => Response.json({ ok: false }, { status: 403 }),
    fetch: async (input, opts = {}) => {
      const url = new URL(String(input));
      const method = opts.method || 'GET';
      const table = url.pathname.split('/rest/v1/')[1];

      if (table === 'activity_logs' && method === 'POST') {
        logs.push(JSON.parse(opts.body));
        return Response.json({});
      }
      if (table !== 'population') {
        return Response.json([]);
      }
      if (method === 'GET') {
        let rows = [...mockPopRows];
        const pEq = url.searchParams.get('person_id');
        const mEq = url.searchParams.get('moo');
        const hEq = url.searchParams.get('house');
        const fIlike = url.searchParams.get('fname');
        if (pEq?.startsWith('eq.')) rows = rows.filter((r) => r.person_id === pEq.slice(3));
        if (pEq?.startsWith('in.(')) {
          const ids = pEq.slice(4, -1).split(',');
          rows = rows.filter((r) => ids.includes(r.person_id));
        }
        if (mEq?.startsWith('eq.')) rows = rows.filter((r) => r.moo === mEq.slice(3));
        if (hEq?.startsWith('eq.')) rows = rows.filter((r) => r.house === hEq.slice(3));
        if (fIlike?.startsWith('ilike.*')) {
          const q = fIlike.slice(7, -1).toLowerCase();
          rows = rows.filter((r) => r.fname.toLowerCase().includes(q));
        }
        return Response.json(rows);
      }
      if (method === 'PATCH') {
        const body = JSON.parse(opts.body);
        patches.push({ query: url.search, body });
        return Response.json([body]);
      }
      if (method === 'DELETE') {
        const pEq = url.searchParams.get('person_id');
        deletes.push(pEq);
        mockPopRows = mockPopRows.filter((r) => `eq.${r.person_id}` !== pEq);
        return Response.json([]);
      }
      return Response.json([]);
    },
  });
  vm.runInContext(`${src}\nthis.POST = POST;`, ctx);

  // 3a. check_name minimal disclosure for VHV
  role = 'vhv';
  userMoo = '5';
  reqBody = { action: 'check_name', fname: 'ทองใบ', lname: 'มัชชิมะ', currentMoo: '5', currentHouse: '220' };
  let res = await ctx.POST({});
  assert.equal(res.status, 200);
  let data = await res.json();
  const inScopeMatch = data.matches.find((m) => m.person_id === '0008602');
  const outScopeMatch = data.matches.find((m) => m.person_id === '0009999');
  assert.ok(inScopeMatch && inScopeMatch.inScope && inScopeMatch.cid === '1000000000009');
  assert.ok(outScopeMatch && !outScopeMatch.inScope && outScopeMatch.cid === undefined && outScopeMatch.chronic === undefined);

  // 3b. check_similar_houses enforces VHV scope & finds matches
  reqBody = { action: 'check_similar_houses', moo: '1', house: '10' };
  res = await ctx.POST({});
  assert.equal(res.status, 403);
  reqBody = { action: 'check_similar_houses', moo: '5', house: '024 / 1' };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.matches[0].house, '24/1');
  assert.equal(data.matches[0].matchCode, 'exact_normalized');

  // 3c. batch_merge: VHV forbidden, staff executes batch
  reqBody = { action: 'batch_merge', pairs: [{ dupPersonId: 'P-1790001', targetPersonId: '0008602' }] };
  assert.equal((await ctx.POST({})).status, 403);

  role = 'staff';
  reqBody = {
    action: 'batch_merge',
    pairs: [
      { dupPersonId: 'P-1790001', targetPersonId: '0008602' },
      { dupPersonId: 'P-1790002', targetPersonId: '0008888' },
    ],
  };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.mergedCount, 2);
  assert.equal(data.failedCount, 0);
  assert.equal(deletes.length, 2);

  // 3d. merge_house_preview & merge_house
  mockPopRows.push({
    person_id: 'P-1790099',
    cid: null,
    title: 'นาย',
    fname: 'สมชาย',
    lname: 'ใจดี',
    birth_date: '1970-05-05',
    moo: '5',
    house: '024/1',
    vhv: 'อสม.ผิด',
    relation: 'ผู้อาศัย',
    residency_type: '3',
    person_discharge_id: 9,
    chronic: '-',
    latitude: null,
    longitude: null,
  });

  role = 'vhv';
  reqBody = { action: 'merge_house_preview', moo: '5', fromHouse: '024/1', toHouse: '24/1' };
  assert.equal((await ctx.POST({})).status, 403);

  role = 'staff';
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.toExists, true);
  assert.equal(data.toVhv, 'อสม.อ้อยใจ');
  assert.equal(data.duplicateWarnings.length, 1);

  reqBody = { action: 'merge_house', moo: '5', fromHouse: '024/1', toHouse: '9999' };
  assert.equal((await ctx.POST({})).status, 400);

  reqBody = { action: 'merge_house', moo: '5', fromHouse: '024/1', toHouse: '24/1', reason: 'พิมพ์เลขศูนย์นำหน้า' };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.movedCount, 1);
  assert.equal(patches.at(-1).body.house, '24/1');
  assert.equal(patches.at(-1).body.vhv, 'อสม.อ้อยใจ');
  assert.equal(logs.at(-1).action, 'MERGE_HOUSE');

  // 3e. delete_new_person: VHV blocked, HOSxP blocked, short reason blocked, P-... deleted & logged
  role = 'vhv';
  reqBody = { action: 'delete_new_person', personId: 'P-1790099', reason: 'คีย์ผิด' };
  assert.equal((await ctx.POST({})).status, 403);

  role = 'staff';
  reqBody = { action: 'delete_new_person', personId: '0008602', reason: 'ลองลบ HOSxP' };
  assert.equal((await ctx.POST({})).status, 400);

  reqBody = { action: 'delete_new_person', personId: 'P-1790099', reason: 'ผิด' }; // wait 'ผิด' is 3 chars; test 2 chars
  reqBody.reason = 'ab';
  assert.equal((await ctx.POST({})).status, 400);

  reqBody = { action: 'delete_new_person', personId: 'P-1790099', reason: 'คีย์ซ้ำกับคนในบ้าน' };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  assert.equal((await res.json()).deletedPersonId, 'P-1790099');
  assert.equal(logs.at(-1).action, 'DELETE_NEW_PERSON');

  console.log('PASS new-house & new-person management: house normalization, duplicate name check, similar houses, batch merge, merge house, delete wrong P-... entry');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
