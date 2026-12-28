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
  // 1. Babel JSX/JS parse check on all created/modified files
  for (const file of [
    'lib/screening-2570-hosxp.mjs',
    'app/api/health-screening-2570/hosxp-queue/route.js',
    'components/Screening2570HosxpQueue.jsx',
    'app/hosxp-review/page.js',
    'app/screening/page.js',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(file), { filename: file, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${file}`
    );
  }

  // 2. Unit tests for lib/screening-2570-hosxp.mjs
  const screenMod = await import(
    pathToFileURL(path.join(root, 'lib/health-screening-2570.mjs')).href
  );
  const hosxpMod = await import(
    pathToFileURL(path.join(root, 'lib/screening-2570-hosxp.mjs')).href
  );

  // Outlier detection tests
  const badWarnings = hosxpMod.detectScreeningOutliers(
    {
      s1: { weightKg: 5, heightCm: 300, waistCm: 15 },
      s2: { sbp1: 1200, dbp1: 80, sbp2: 120, dbp2: 125 },
      s3: { dtxMgDl: 900 },
    },
    45
  );
  assert.ok(badWarnings.includes('น้ำหนักผิดปกติ'));
  assert.ok(badWarnings.includes('ส่วนสูงผิดปกติ'));
  assert.ok(badWarnings.includes('รอบเอวผิดปกติ'));
  assert.ok(badWarnings.includes('ความดันตัวบน (SBP) ผิดปกติ'));
  assert.ok(badWarnings.includes('ความดันตัวล่าง (DBP) ผิดปกติ'));
  assert.ok(badWarnings.includes('ค่าน้ำตาล DTX ผิดปกติ'));

  assert.deepEqual(
    hosxpMod.detectScreeningOutliers(
      {
        s1: { weightKg: 62, heightCm: 165, waistCm: 80 },
        s2: { sbp1: 118, dbp1: 76 },
        s3: { dtxMgDl: 94 },
      },
      45
    ),
    []
  );

  // Queue assessment tests
  const basePerson = {
    personId: '0001234',
    cid: '1100700123451', // 110070012345 + check digit? Let's verify checksum in test or pick valid CID: 1101700207011? Let's compute valid CID below!
    title: 'นาย',
    fname: 'สมชาย',
    lname: 'ใจดี',
    fullname: 'นายสมชาย ใจดี',
    birthDate: '1980-01-15',
    moo: '1',
    house: '24/1',
    vhv: 'อสม.สมศรี',
  };
  const validRecord = {
    screenDate: '2026-11-15',
    updatedAt: '2026-11-15T08:00:00Z',
    recordedBy: 'อสม.สมศรี',
    ppSpecialCodes: ['1B52', '1B600', '1B0210'],
    formData: {
      screenDate: '2026-11-15',
      familyChronic: { dm: true, ht: false },
      s1: { weightKg: '65', heightCm: '170', waistCm: '82' },
      s2: { sbp1: '122', dbp1: '78', pulse1: '72' },
      s3: { fastingType: 'fasting', dtxMgDl: '95' },
    },
  };

  const readyItem = hosxpMod.assessScreening2570ForHosxp({
    person: basePerson,
    record: validRecord,
    syncState: null,
  });
  assert.equal(readyItem.queueStatus, 'ready');
  assert.equal(readyItem.has1B, true);
  assert.equal(readyItem.hasNcd35, true);
  assert.equal(readyItem.dmht.weightKg, 65);
  assert.equal(readyItem.dmht.sbp1, 122);
  assert.equal(readyItem.dmht.dtxMgDl, 95);
  assert.equal(readyItem.dmht.familyDm, true);
  assert.deepEqual(readyItem.ppSpecialCodes, ['1B52', '1B600', '1B0210']);

  const syncedItem = hosxpMod.assessScreening2570ForHosxp({
    person: basePerson,
    record: validRecord,
    syncState: {
      status: 'synced',
      syncedAt: '2026-11-16T09:00:00Z',
      syncedBy: 'จนท.สมหญิง',
      hosxpVn: '691116090000',
    },
  });
  assert.equal(syncedItem.queueStatus, 'synced');

  const resyncItem = hosxpMod.assessScreening2570ForHosxp({
    person: basePerson,
    record: { ...validRecord, updatedAt: '2026-11-17T10:00:00Z' },
    syncState: { status: 'synced', syncedAt: '2026-11-16T09:00:00Z' },
  });
  assert.equal(resyncItem.queueStatus, 'needs_resync');

  const reviewItem = hosxpMod.assessScreening2570ForHosxp({
    person: basePerson,
    record: {
      ...validRecord,
      formData: {
        ...validRecord.formData,
        s2: { sbp1: '1200', dbp1: '80' },
      },
    },
  });
  assert.equal(reviewItem.queueStatus, 'needs_review');
  assert.ok(reviewItem.warnings.includes('ความดันตัวบน (SBP) ผิดปกติ'));

  const blockedTemp = hosxpMod.assessScreening2570ForHosxp({
    person: { ...basePerson, personId: 'P-1790001' },
    record: validRecord,
  });
  assert.equal(blockedTemp.queueStatus, 'blocked_temp_person');

  // CSV & Print HTML export tests
  const csv = hosxpMod.buildScreening2570HosxpCsv([readyItem, syncedItem]);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM');
  assert.ok(csv.includes('"=""1100700123451"""'));
  assert.ok(csv.includes('"15/11/2569"'));
  assert.ok(csv.includes('"1B52, 1B600, 1B0210"'));
  assert.ok(csv.includes('"122/78"'));
  assert.ok(csv.includes('"VN 691116090000"'));

  const printHtml = hosxpMod.buildScreening2570HosxpPrintHtml({
    items: [
      {
        ...readyItem,
        fullname: 'นายทดสอบ <script>alert(1)</script>',
      },
    ],
    moo: '1<img src=x>',
    filterLabel: 'รอคีย์ HOSxP',
  });
  assert.ok(printHtml.includes('@page { size: A4 landscape;'));
  assert.ok(!printHtml.includes('<script>'), 'Must escape script tag in print HTML');
  assert.ok(!printHtml.includes('<img src=x'), 'Must escape HTML tags in moo');
  assert.ok(printHtml.includes('&lt;script&gt;'));
  assert.ok(printHtml.includes('คีย์ 1B แล้ว'));
  assert.ok(printHtml.includes('คีย์ NCDSCREEN แล้ว'));

  // 3. Stateful route tests for app/api/health-screening-2570/hosxp-queue/route.js
  let currentRole = 'staff';
  let authNull = false;
  let sameOriginOk = true;
  let readOnlyFlag = false;
  let reqBody = {};

  const mockTableRows = [
    {
      person_id: '0001001',
      fiscal_year: 2570,
      screen_date: '2026-11-20',
      form_data: {
        screenDate: '2026-11-20',
        s1: { weightKg: '60', heightCm: '165', waistCm: '78' },
        s2: { sbp1: '115', dbp1: '75' },
        s3: { dtxMgDl: '92', fastingType: 'fasting' },
      },
      pp_special_codes: ['1B52', '1B600', '1B0210'],
      overall_status: 'ปกติ',
      risk_count: 0,
      bmi: 22.0,
      recorded_by: 'อสม.ก',
      recorded_role: 'vhv',
      updated_at: '2026-11-20T09:00:00Z',
    },
    {
      person_id: 'P-1790099',
      fiscal_year: 2570,
      screen_date: '2026-11-18',
      form_data: {
        screenDate: '2026-11-18',
        s1: { weightKg: '55', heightCm: '160' },
      },
      pp_special_codes: ['1B52'],
      overall_status: 'ปกติ',
      risk_count: 0,
      bmi: 21.5,
      recorded_by: 'อสม.ก',
      recorded_role: 'vhv',
      updated_at: '2026-11-18T09:00:00Z',
    },
  ];
  const mockScreeningFallbackLogs = [
    {
      id: 10,
      target_id: '0002002',
      username: 'vhv2',
      created_at: '2026-11-19T10:00:00Z',
      details: JSON.stringify({
        fiscalYear: 2570,
        screenDate: '2026-11-19',
        ppSpecialCodes: ['1B52', '1B1260'],
        updatedAt: '2026-11-19T10:00:00Z',
        formData: {
          s1: { weightKg: '70', heightCm: '168' },
          s2: { sbp1: '1250', dbp1: '80' }, // outlier -> needs_review
        },
      }),
    },
  ];
  const mockSyncLogs = [];
  const mockPopulation = [
    {
      person_id: '0001001',
      cid: '1100700123451',
      title: 'นาง',
      fname: 'มาลี',
      lname: 'ดีใจ',
      birth_date: '1975-02-01',
      moo: '1',
      house: '10',
      vhv: 'อสม.ก',
      chronic: 'ปกติ',
      residency_type: '1',
    },
    {
      person_id: '0002002',
      cid: '1100700123452',
      title: 'นาย',
      fname: 'มีชัย',
      lname: 'สูงวัย',
      birth_date: '1958-03-01',
      moo: '2',
      house: '22',
      vhv: 'อสม.ข',
      chronic: 'ปกติ',
      residency_type: '1',
    },
    {
      person_id: 'P-1790099',
      cid: '-',
      title: 'น.ส.',
      fname: 'เพิ่มใหม่',
      lname: 'ชั่วคราว',
      birth_date: '1995-04-01',
      moo: '1',
      house: '99/1',
      vhv: 'อสม.ก',
      chronic: 'ปกติ',
      residency_type: '3',
    },
  ];

  const src = stripModuleSyntax(read('app/api/health-screening-2570/hosxp-queue/route.js'));
  const identityLinksMod = await import(
    pathToFileURL(path.join(root, 'lib/identity-links-server.mjs')).href
  );
  const ctx = vm.createContext({
    Response,
    URL,
    URLSearchParams,
    AbortSignal,
    ...screenMod,
    ...hosxpMod,
    ...identityLinksMod,
    authResponse: (b, s = 200) => Response.json(b, { status: s }),
    currentUser: async () =>
      authNull
        ? null
        : {
            userId: 'staff-1',
            username: 'staff01',
            displayName: 'จนท.สมหญิง',
            role: currentRole,
            moo: currentRole === 'vhv' ? '1' : null,
          },
    databaseConfig: () => ({ url: 'https://fixture.supabase.co', key: 'service-key' }),
    sameOrigin: () => sameOriginOk,
    readBody: async () => reqBody,
    isReadOnly: () => readOnlyFlag,
    readOnlyResponse: () => Response.json({ ok: false }, { status: 403 }),
    fetch: async (input, opts = {}) => {
      const url = new URL(String(input));
      const method = opts.method || 'GET';
      const restPath = url.pathname.split('/rest/v1/')[1] || '';

      if (restPath === 'annual_health_screenings_2570' && method === 'GET') {
        const offset = Number(url.searchParams.get('offset') || 0);
        return Response.json(offset === 0 ? mockTableRows : []);
      }

      if (restPath === 'activity_logs' && method === 'GET') {
        const offset = Number(url.searchParams.get('offset') || 0);
        if (offset > 0) return Response.json([]);
        const actionEq = url.searchParams.get('action');
        if (actionEq === 'eq.SCREENING_2570') return Response.json([...mockScreeningFallbackLogs]);
        if (actionEq === 'eq.SCREENING_2570_HOSXP_SYNC') {
          return Response.json([...mockSyncLogs].reverse());
        }
        return Response.json([]);
      }

      if (restPath === 'activity_logs' && method === 'POST') {
        const body = JSON.parse(opts.body);
        const rows = Array.isArray(body) ? body : [body];
        for (const r of rows) {
          mockSyncLogs.push({
            id: mockSyncLogs.length + 100,
            created_at: new Date().toISOString(),
            ...r,
          });
        }
        return Response.json(rows, { status: 201 });
      }

      if (restPath === 'population' && method === 'GET') {
        const inParam = url.searchParams.get('person_id') || '';
        const ids = inParam
          .slice(4, -1)
          .split(',')
          .map((s) => s.replace(/^"|"$/g, ''));
        return Response.json(mockPopulation.filter((p) => ids.includes(p.person_id)));
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}${url.search}`);
    },
  });
  vm.runInContext(src, ctx);

  // 3a. Auth, Role, Origin, Read-Only guards
  authNull = true;
  assert.equal((await ctx.GET({ url: 'https://localhost/api/health-screening-2570/hosxp-queue' })).status, 401);
  authNull = false;

  currentRole = 'vhv';
  assert.equal((await ctx.GET({ url: 'https://localhost/api/health-screening-2570/hosxp-queue' })).status, 403);
  assert.equal((await ctx.POST({})).status, 403);

  currentRole = 'manager';
  assert.equal((await ctx.GET({ url: 'https://localhost/api/health-screening-2570/hosxp-queue' })).status, 200);
  reqBody = { action: 'mark_synced', personIds: ['0001001'] };
  assert.equal((await ctx.POST({})).status, 403);

  currentRole = 'staff';
  sameOriginOk = false;
  assert.equal((await ctx.POST({})).status, 403);
  sameOriginOk = true;
  readOnlyFlag = true;
  assert.equal((await ctx.POST({})).status, 403);
  readOnlyFlag = false;

  // 3b. GET joins table + log fallback + population, computes summary & supports filters
  let res = await ctx.GET({ url: 'https://localhost/api/health-screening-2570/hosxp-queue?status=all' });
  assert.equal(res.status, 200);
  let data = await res.json();
  assert.equal(data.summary.total, 3);
  assert.equal(data.summary.ready, 1);
  assert.equal(data.summary.needsReview, 1);
  assert.equal(data.summary.blockedTemp, 1);
  assert.equal(data.summary.pendingSync, 2);
  assert.equal(data.items.find((i) => i.personId === '0002002').queueStatus, 'needs_review');

  // Filter by 1B code search & moo
  res = await ctx.GET({ url: 'https://localhost/api/health-screening-2570/hosxp-queue?status=all&q=1B1260' });
  data = await res.json();
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].personId, '0002002');

  // 3c. POST mark_synced rejects P-...
  reqBody = { action: 'mark_synced', personIds: ['P-1790099'] };
  assert.equal((await ctx.POST({})).status, 400);

  // 3d. POST mark_synced updates status to 'synced' and GET reflects it
  reqBody = { action: 'mark_synced', personIds: ['0001001'], hosxpVn: '691120090001' };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.updatedCount, 1);
  assert.equal(data.status, 'synced');

  res = await ctx.GET({ url: 'https://localhost/api/health-screening-2570/hosxp-queue?status=synced' });
  data = await res.json();
  assert.equal(data.summary.synced, 1);
  assert.equal(data.summary.pendingSync, 1);
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].syncInfo.hosxpVn, '691120090001');

  // 3e. POST unmark_synced reverts back to ready/pending
  reqBody = { action: 'unmark_synced', personIds: ['0001001'] };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  res = await ctx.GET({ url: 'https://localhost/api/health-screening-2570/hosxp-queue?status=ready' });
  data = await res.json();
  assert.equal(data.summary.synced, 0);
  assert.equal(data.summary.ready, 1);
  assert.equal(data.items[0].personId, '0001001');

  console.log(
    'PASS screening-2570-hosxp-queue: JSX parse, outliers, 1B/DMHT assessment, CSV/Print XSS, auth guards, sync lifecycle'
  );
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
