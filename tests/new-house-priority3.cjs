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
  // 1. Babel JSX/JS parse check on all modified/created files
  for (const file of [
    'components/NewPeopleTracker.jsx',
    'app/api/new-people/route.js',
    'lib/house-gps.mjs',
    'lib/hosxp-export-utils.mjs',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(file), { filename: file, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${file}`
    );
  }

  // 2. Pure unit tests for lib/hosxp-export-utils.mjs
  const exportUtils = await import(
    pathToFileURL(path.join(root, 'lib/hosxp-export-utils.mjs')).href
  );

  assert.equal(exportUtils.escapeHtml(`<script>alert("x&'y")</script>`), '&lt;script&gt;alert(&quot;x&amp;&#39;y&quot;)&lt;/script&gt;');
  assert.equal(exportUtils.formatHosxpBirthDateBE('1957-04-03'), '03/04/2500');
  assert.equal(exportUtils.formatHosxpBirthDateBE('2025-02-30'), '');
  assert.equal(exportUtils.formatHosxpBirthDateBE(''), '');

  const sampleHouses = [
    {
      key: '5|99/1',
      moo: '5',
      house: '99/1',
      vhv: 'อสม.อ้อยใจ',
      has_gps: true,
      latitude: 16.1234567,
      longitude: 103.654321,
      ready_members: 1,
      missing_cid_members: 0,
      members: [{ fullname: 'นายสมชาย ใจดี', relation: 'เจ้าบ้าน', cid: '1450100123456' }],
    },
  ];
  const samplePeople = [
    {
      person_id: 'P-1790001',
      moo: '5',
      house: '99/1',
      house_in_hosxp: false,
      title: 'นาย',
      fname: 'สมชาย',
      lname: 'ใจดี',
      fullname: 'นายสมชาย ใจดี',
      cid: '1450100123456',
      birth_date: '1980-05-15',
      relation: 'เจ้าบ้าน',
      residency_type: '1',
      chronic: 'ปกติ (ไม่มีโรค)',
      vhv: 'อสม.อ้อยใจ',
    },
  ];

  const csv = exportUtils.buildHosxpWorksheetCsv({
    newHouses: sampleHouses,
    readyPeople: samplePeople,
  });
  assert.ok(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM');
  assert.ok(csv.includes('"เปิดบ้านใหม่ใน HOSxP"'));
  assert.ok(csv.includes('"ขึ้นทะเบียนบุคคลเข้า HOSxP"'));
  assert.ok(csv.includes('"=""1450100123456"""'), 'CID must use ="..." formula guard');
  assert.ok(csv.includes('"15/05/2523"'));
  assert.ok(csv.includes('"16.1234567"'));
  assert.ok(csv.includes('"103.6543210"'));

  const printHtml = exportUtils.buildHosxpWorksheetPrintHtml({
    newHouses: [
      {
        ...sampleHouses[0],
        house: '99/1<img src=x onerror=alert(1)>',
      },
    ],
    readyPeople: samplePeople,
    moo: '5<script>',
    vhv: 'อ้อยใจ',
    generatedAt: new Date('2026-12-08T00:00:00Z'),
  });
  assert.ok(printHtml.includes('@page { size: A4 landscape;'));
  assert.ok(printHtml.includes('ส่วนที่ 1: บ้านใหม่ที่ต้องเปิดทะเบียนบ้านใน HOSxP'));
  assert.ok(printHtml.includes('ส่วนที่ 2: รายชื่อบุคคลที่พร้อมขึ้นทะเบียนเข้า HOSxP'));
  assert.ok(!printHtml.includes('<script>'), 'XSS script tag must be escaped');
  assert.ok(!printHtml.includes('<img src=x'), 'XSS img tag must be escaped');
  assert.ok(printHtml.includes('&lt;script&gt;'));

  // 3. queueHouseGps temporary GPS fallback tests
  const gpsMod = await import(pathToFileURL(path.join(root, 'lib/house-gps.mjs')).href);

  // 3a. Normal HOSxP house succeeds via RPC without calling /api/new-people
  {
    let fetchCalls = 0;
    const alerts = [];
    const ok = await gpsMod.queueHouseGps({
      moo: '1',
      house: '10',
      coords: { latitude: 16.1111111, longitude: 103.2222222, accuracy: 18 },
      swal: async (opts) => {
        alerts.push(opts);
        return { isConfirmed: true };
      },
      supabase: {
        rpc: async () => ({ error: null }),
      },
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    assert.equal(ok, true);
    assert.equal(fetchCalls, 0);
    assert.equal(alerts[1].title, 'บันทึกพิกัดบนเว็บแล้ว');
  }

  // 3b. New house returning HOUSE_NOT_UNIQUE falls back cleanly to POST /api/new-people
  {
    const fetched = [];
    const alerts = [];
    const ok = await gpsMod.queueHouseGps({
      moo: '5',
      house: '99/1',
      coords: { latitude: 16.1234567, longitude: 103.654321, accuracy: 22 },
      swal: async (opts) => {
        alerts.push(opts);
        return { isConfirmed: true };
      },
      supabase: {
        rpc: async () => ({ error: new Error('HOUSE_NOT_UNIQUE') }),
      },
      fetchImpl: async (url, opts) => {
        fetched.push({ url, body: JSON.parse(opts.body) });
        return new Response(
          JSON.stringify({ ok: true, mode: 'temp_new_house_gps', updatedCount: 3 }),
          { status: 200 }
        );
      },
    });
    assert.equal(ok, true);
    assert.equal(fetched.length, 1);
    assert.equal(fetched[0].url, '/api/new-people');
    assert.equal(fetched[0].body.action, 'save_temp_house_gps');
    assert.equal(fetched[0].body.moo, '5');
    assert.equal(fetched[0].body.house, '99/1');
    assert.equal(alerts[1].title, 'บันทึกพิกัดชั่วคราวสำหรับบ้านใหม่แล้ว');
  }

  // 3c. Ambiguous existing HOSxP house where fallback rejects with 409 HOUSE_IN_HOSXP rethrows original RPC error
  {
    await assert.rejects(
      gpsMod.queueHouseGps({
        moo: '1',
        house: '10',
        coords: { latitude: 16.1, longitude: 103.2, accuracy: 20 },
        swal: async () => ({ isConfirmed: true }),
        supabase: {
          rpc: async () => ({ error: new Error('HOUSE_NOT_UNIQUE') }),
        },
        fetchImpl: async () =>
          new Response(JSON.stringify({ ok: false, code: 'HOUSE_IN_HOSXP' }), { status: 409 }),
      }),
      (err) => err.message.includes('HOUSE_NOT_UNIQUE')
    );
  }

  // 4. Route handler tests for POST /api/new-people action='save_temp_house_gps'
  let role = 'vhv';
  let userMoo = '1';
  let reqBody = {};
  const auditLogs = [];
  const patches = [];
  const snapshotHouses = [{ house_id: 'H001', moo: '1', address: '10' }];
  const popRows = [
    { person_id: 'P-1790001', moo: '1', house: '99/1', latitude: null, longitude: null },
    { person_id: 'P-1790002', moo: '1', house: '99/1', latitude: null, longitude: null },
    { person_id: '000010', moo: '1', house: '10', latitude: null, longitude: null },
  ];

  const mergeMod = await import(pathToFileURL(path.join(root, 'lib/person-duplicate-merge.mjs')).href);
  const houseUtils = await import(pathToFileURL(path.join(root, 'lib/new-house-utils.mjs')).href);

  const src = stripModuleSyntax(read('app/api/new-people/route.js'));
  const ctx = vm.createContext({
    Response,
    URL,
    URLSearchParams,
    AbortSignal,
    ...mergeMod,
    ...houseUtils,
    authResponse: (b, s = 200) => Response.json(b, { status: s }),
    currentUser: async () => ({ userId: 'u1', username: 'vhv1', displayName: 'อสม.ทดสอบ', role, moo: userMoo }),
    databaseConfig: () => ({ url: 'https://fixture.supabase.co', key: 'fixture-key' }),
    getSessionToken: async () => null,
    sameOrigin: () => true,
    readBody: async () => reqBody,
    isReadOnly: () => false,
    readOnlyResponse: () => Response.json({ ok: false }, { status: 403 }),
    fetch: async (input, opts = {}) => {
      const url = new URL(String(input));
      const method = opts.method || 'GET';
      const table = url.pathname.split('/rest/v1/')[1];

      if (table === 'house_gps_batches' && method === 'GET') {
        return Response.json([{ id: 'batch-1' }]);
      }
      if (table === 'house_gps_snapshot' && method === 'GET') {
        const m = url.searchParams.get('moo')?.slice(3);
        const addr = url.searchParams.get('address')?.slice(3);
        return Response.json(snapshotHouses.filter((h) => h.moo === m && h.address === addr));
      }
      if (table === 'population' && method === 'GET') {
        const m = url.searchParams.get('moo')?.slice(3);
        const h = url.searchParams.get('house')?.slice(3);
        return Response.json(popRows.filter((r) => r.moo === m && r.house === h));
      }
      if (table === 'population' && method === 'PATCH') {
        const m = url.searchParams.get('moo')?.slice(3);
        const h = url.searchParams.get('house')?.slice(3);
        const body = JSON.parse(opts.body);
        patches.push({ moo: m, house: h, body });
        const matched = popRows.filter((r) => r.moo === m && r.house === h);
        for (const row of matched) Object.assign(row, body);
        return Response.json(matched);
      }
      if (table === 'activity_logs' && method === 'POST') {
        auditLogs.push(JSON.parse(opts.body));
        return Response.json({}, { status: 201 });
      }
      return Response.json([]);
    },
  });
  vm.runInContext(src, ctx);

  // 4a. Manager blocked (403)
  role = 'manager';
  reqBody = { action: 'save_temp_house_gps', moo: '1', house: '99/1', latitude: 16.1, longitude: 103.6, accuracy: 20 };
  assert.equal((await ctx.POST({})).status, 403);

  // 4b. Out-of-scope VHV blocked (403)
  role = 'vhv';
  userMoo = '1';
  reqBody = { action: 'save_temp_house_gps', moo: '2', house: '99/1', latitude: 16.1, longitude: 103.6, accuracy: 20 };
  assert.equal((await ctx.POST({})).status, 403);

  // 4c. Null/zero coordinates & >100m accuracy rejected (400)
  reqBody = { action: 'save_temp_house_gps', moo: '1', house: '99/1', latitude: null, longitude: '', accuracy: 20 };
  assert.equal((await ctx.POST({})).status, 400);
  reqBody = { action: 'save_temp_house_gps', moo: '1', house: '99/1', latitude: 16.1, longitude: 103.6, accuracy: 120 };
  assert.equal((await ctx.POST({})).status, 400);

  // 4d. Existing house in HOSxP snapshot rejected (409 HOUSE_IN_HOSXP)
  reqBody = { action: 'save_temp_house_gps', moo: '1', house: '10', latitude: 16.1, longitude: 103.6, accuracy: 18 };
  let res = await ctx.POST({});
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'HOUSE_IN_HOSXP');

  // 4e. Missing house in population returns 404
  reqBody = { action: 'save_temp_house_gps', moo: '1', house: '777', latitude: 16.1, longitude: 103.6, accuracy: 18 };
  assert.equal((await ctx.POST({})).status, 404);

  // 4f. Valid new house saves temp GPS to population and logs TEMP_HOUSE_GPS
  reqBody = { action: 'save_temp_house_gps', moo: '1', house: '99/1', latitude: 16.12345678, longitude: 103.65432109, accuracy: 19.4 };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.mode, 'temp_new_house_gps');
  assert.equal(data.updatedCount, 2);
  assert.equal(data.latitude, 16.1234568);
  assert.equal(data.longitude, 103.6543211);
  assert.equal(popRows[0].latitude, 16.1234568);
  assert.equal(popRows[1].longitude, 103.6543211);
  assert.equal(auditLogs.at(-1).action, 'TEMP_HOUSE_GPS');

  console.log(
    'PASS new-house Priority 3: HOSxP worksheet CSV/Print export, XSS escaping, queueHouseGps temp fallback, and save_temp_house_gps route'
  );
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
