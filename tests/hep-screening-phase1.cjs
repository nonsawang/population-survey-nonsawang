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
  // 1. Babel JSX/JS parse checks on all new/modified files
  for (const file of [
    'lib/hep-screening-hosxp.mjs',
    'app/api/hep-screening/route.js',
    'components/HepScreeningHosxpQueue.jsx',
    'app/screening/page.js',
    'app/hosxp-review/page.js',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(file), { filename: file, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${file}`
    );
  }

  // 2. Pure domain module tests (lib/hep-screening-hosxp.mjs)
  const screen2570Mod = await import(
    pathToFileURL(path.join(root, 'lib/health-screening-2570.mjs')).href
  );
  const hosxp2570Mod = await import(
    pathToFileURL(path.join(root, 'lib/screening-2570-hosxp.mjs')).href
  );
  const hepMod = await import(
    pathToFileURL(path.join(root, 'lib/hep-screening-hosxp.mjs')).href
  );

  // Polarity check: 1B0100 / 1B0110 = Positive, 1B0101 / 1B0111 = Negative
  const bothPosB = hepMod.buildHepHosxpCodes({ hbvResult: 'positive', hcvResult: 'negative' });
  assert.deepEqual(bothPosB.labCodes, [10215, 10216]);
  assert.deepEqual(bothPosB.labResults, { 10215: 'Positive', 10216: 'Negative' });
  assert.deepEqual(bothPosB.feeCodes, ['3905559', '3905560']);
  assert.deepEqual(bothPosB.ppCodes, ['1B0100', '1B0111']);
  assert.equal(bothPosB.estimatedPrice, 100);
  assert.equal(bothPosB.hasPositive, true);
  assert.equal(bothPosB.testedScope, 'both');

  const bothPosC = hepMod.buildHepHosxpCodes({ hbvResult: 'negative', hcvResult: 'positive' });
  assert.deepEqual(bothPosC.ppCodes, ['1B0101', '1B0110']);

  const hcvOnly = hepMod.buildHepHosxpCodes({ hbvResult: '', hcvResult: 'negative' });
  assert.deepEqual(hcvOnly.labCodes, [10216]);
  assert.deepEqual(hcvOnly.feeCodes, ['3905560']);
  assert.deepEqual(hcvOnly.ppCodes, ['1B0111']);
  assert.equal(hcvOnly.estimatedPrice, 50);
  assert.equal(hcvOnly.testedScope, 'hcv_only');
  assert.equal(hcvOnly.hasPositive, false);

  const hbvOnly = hepMod.buildHepHosxpCodes({ hbvResult: 'negative', hcvResult: '' });
  assert.deepEqual(hbvOnly.labCodes, [10215]);
  assert.deepEqual(hbvOnly.feeCodes, ['3905559']);
  assert.deepEqual(hbvOnly.ppCodes, ['1B0101']);
  assert.equal(hbvOnly.estimatedPrice, 50);
  assert.equal(hbvOnly.testedScope, 'hbv_only');

  assert.equal(hepMod.deriveCombinedHepSummary('positive', 'negative'), 'ผิดปกติ');
  assert.equal(hepMod.deriveCombinedHepSummary('negative', ''), 'ปกติ');
  assert.equal(hepMod.deriveCombinedHepSummary('', ''), '');

  const validCid = '1100700123455';
  const personBase = {
    personId: '0001001',
    cid: validCid,
    title: 'นาย',
    fname: 'สมชาย',
    lname: 'ใจดี',
    birthDate: '1980-05-10',
    moo: '1',
    house: '24',
  };

  // Precedence: newer screenDate wins between detailRecord and annualS4Record
  const mergedNewerS4 = hepMod.assessHepScreeningForHosxp({
    person: personBase,
    detailRecord: {
      hbvResult: 'negative',
      hcvResult: '',
      screenDate: '2026-11-10',
      updatedAt: '2026-11-10T09:00:00Z',
    },
    annualS4Record: {
      hbvResult: 'negative',
      hbcResult: 'positive',
      screenDate: '2026-12-01',
      updatedAt: '2026-12-01T09:00:00Z',
    },
  });
  assert.equal(mergedNewerS4.source, 'screening_2570');
  assert.equal(mergedNewerS4.hcvResult, 'positive');
  assert.equal(mergedNewerS4.hasPositive, true);
  assert.equal(mergedNewerS4.queueStatus, 'ready');
  assert.equal(mergedNewerS4.bornBefore2535, true);

  // Legacy combined fallback -> needs_split
  const legacyItem = hepMod.assessHepScreeningForHosxp({
    person: { ...personBase, hep_screen: 'ผิดปกติ', hep_date: '2026-10-05' },
  });
  assert.equal(legacyItem.queueStatus, 'needs_split');
  assert.equal(legacyItem.needsSplit, true);
  assert.equal(legacyItem.source, 'legacy_combined');
  assert.equal(legacyItem.hasPositive, true);

  // Synced + newer edit -> needs_resync
  const resyncItem = hepMod.assessHepScreeningForHosxp({
    person: personBase,
    detailRecord: {
      hbvResult: 'negative',
      hcvResult: 'negative',
      screenDate: '2026-12-05',
      updatedAt: '2026-12-06T10:00:00Z',
    },
    syncState: { status: 'synced', syncedAt: '2026-12-05T10:00:00Z', hosxpVn: '691205100001' },
  });
  assert.equal(resyncItem.queueStatus, 'needs_resync');

  // CSV & Print HTML XSS safety
  const csv = hepMod.buildHepHosxpCsv([mergedNewerS4]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"=""1100700123455"""'));
  assert.ok(csv.includes('"01/12/2569"'));
  assert.ok(csv.includes('"1B0101, 1B0110"'));
  assert.ok(csv.includes('Viral Load'));

  const printHtml = hepMod.buildHepHosxpPrintHtml({
    items: [{ ...mergedNewerS4, fullname: 'นายทดสอบ <script>alert(1)</script>' }],
    moo: '1<img src=x>',
    filterLabel: 'รอนำเข้า',
  });
  assert.ok(!printHtml.includes('<script>'));
  assert.ok(!printHtml.includes('<img src=x'));
  assert.ok(printHtml.includes('&lt;script&gt;'));
  assert.ok(printHtml.includes('Viral Load'));

  // 3. Stateful route tests for app/api/hep-screening/route.js
  let currentRole = 'staff';
  let authNull = false;
  let sameOriginOk = true;
  let readOnlyFlag = false;
  let reqBody = {};

  const mockPop = [
    {
      person_id: '0001001',
      cid: validCid,
      title: 'นาย',
      fname: 'สมชาย',
      lname: 'ใจดี',
      birth_date: '1980-01-15',
      moo: '1',
      house: '10',
      vhv: 'อสม.ก',
      hep_screen: 'ปกติ',
      hep_date: '2026-12-01',
      updated_at: '2026-12-01T08:00:00Z',
    },
    {
      person_id: '0002002',
      cid: '1100700123451', // invalid checksum CID
      title: 'นาง',
      fname: 'สายใจ',
      lname: 'เดิม',
      birth_date: '1975-03-01',
      moo: '2',
      house: '20',
      vhv: 'อสม.ข',
      hep_screen: 'ผิดปกติ',
      hep_date: '2026-11-15',
      updated_at: '2026-11-15T08:00:00Z',
    },
    {
      person_id: '0003003',
      cid: validCid,
      title: 'นาง',
      fname: 'มาลี',
      lname: 'ฟอร์มเจ็ดศูนย์',
      birth_date: '1985-06-01',
      moo: '1',
      house: '30',
      vhv: 'อสม.ก',
      hep_screen: '-',
      hep_date: null,
      updated_at: null,
    },
    {
      person_id: 'P-1790099',
      cid: '-',
      title: 'นาย',
      fname: 'ใหม่',
      lname: 'ชั่วคราว',
      birth_date: '1982-01-01',
      moo: '1',
      house: '99',
      vhv: 'อสม.ก',
      hep_screen: 'ปกติ',
      hep_date: '2026-12-02',
      updated_at: '2026-12-02T08:00:00Z',
    },
  ];
  const mockDetailLogs = [
    {
      id: 1,
      target_id: '0001001',
      username: 'staff01',
      created_at: '2026-12-01T08:00:00Z',
      details: JSON.stringify({
        hbvResult: '',
        hcvResult: 'negative',
        combinedResult: 'ปกติ',
        screenDate: '2026-12-01',
        servicePlaceTypeId: 2,
        recordedBy: 'staff01',
        updatedAt: '2026-12-01T08:00:00Z',
      }),
    },
  ];
  const mockScreening2570Fallback = [
    {
      id: 11,
      target_id: '0003003',
      username: 'vhv1',
      created_at: '2026-12-05T09:00:00Z',
      details: JSON.stringify({
        fiscalYear: 2570,
        screenDate: '2026-12-05',
        updatedAt: '2026-12-05T09:00:00Z',
        formData: {
          s4: { hbvResult: 'positive', hbcResult: 'negative' },
        },
      }),
    },
  ];
  const mockSyncLogs = [];

  const routeSrc = stripModuleSyntax(read('app/api/hep-screening/route.js'));
  const identityLinksMod = await import(
    pathToFileURL(path.join(root, 'lib/identity-links-server.mjs')).href
  );
  const ctx = vm.createContext({
    Response,
    URL,
    URLSearchParams,
    AbortSignal,
    ...screen2570Mod,
    ...hosxp2570Mod,
    ...hepMod,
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
        return Response.json({ code: 'PGRST205', message: 'missing' }, { status: 404 });
      }

      if (restPath === 'activity_logs' && method === 'GET') {
        const offset = Number(url.searchParams.get('offset') || 0);
        if (offset > 0) return Response.json([]);
        const actionEq = url.searchParams.get('action');
        const targetEq = url.searchParams.get('target_id');
        let rows = [];
        if (actionEq === 'eq.HEP_SCREENING_DETAIL') rows = [...mockDetailLogs].reverse();
        else if (actionEq === 'eq.SCREENING_2570') rows = [...mockScreening2570Fallback].reverse();
        else if (actionEq === 'eq.HEP_HOSXP_SYNC') rows = [...mockSyncLogs].reverse();
        if (targetEq?.startsWith('eq.')) {
          const tid = targetEq.slice(3);
          rows = rows.filter((r) => r.target_id === tid);
        } else if (targetEq?.startsWith('in.(')) {
          const ids = targetEq.slice(4, -1).split(',').map((s) => s.replace(/^"|"$/g, ''));
          rows = rows.filter((r) => ids.includes(r.target_id));
        }
        return Response.json(rows);
      }

      if (restPath === 'activity_logs' && method === 'POST') {
        const body = JSON.parse(opts.body);
        const rows = Array.isArray(body) ? body : [body];
        for (const r of rows) {
          const entry = {
            id: mockDetailLogs.length + mockSyncLogs.length + 100,
            created_at: new Date().toISOString(),
            ...r,
          };
          if (r.action === 'HEP_SCREENING_DETAIL') mockDetailLogs.push(entry);
          else if (r.action === 'HEP_HOSXP_SYNC') mockSyncLogs.push(entry);
        }
        return Response.json(rows, { status: 201 });
      }

      if (restPath === 'population' && method === 'GET') {
        const pidEq = url.searchParams.get('person_id') || '';
        const hepNotNull = url.searchParams.get('hep_screen');
        let rows = [...mockPop];
        if (pidEq.startsWith('eq.')) {
          const id = pidEq.slice(3);
          rows = rows.filter((p) => p.person_id === id);
        } else if (pidEq.startsWith('in.(')) {
          const ids = pidEq.slice(4, -1).split(',').map((s) => s.replace(/^"|"$/g, ''));
          rows = rows.filter((p) => ids.includes(p.person_id));
        } else if (hepNotNull === 'not.is.null') {
          rows = rows.filter((p) => p.hep_screen !== null && p.hep_screen !== undefined);
        }
        return Response.json(rows);
      }

      if (restPath === 'population' && method === 'PATCH') {
        const pid = (url.searchParams.get('person_id') || '').slice(3);
        const idx = mockPop.findIndex((p) => p.person_id === pid);
        if (idx === -1) return Response.json([]);
        const patch = JSON.parse(opts.body);
        mockPop[idx] = { ...mockPop[idx], ...patch };
        return Response.json([mockPop[idx]]);
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}${url.search}`);
    },
  });
  vm.runInContext(routeSrc, ctx);

  // 3a. Auth, Role, Origin, Read-Only guards
  authNull = true;
  assert.equal((await ctx.GET({ url: 'https://localhost/api/hep-screening' })).status, 401);
  authNull = false;

  currentRole = 'vhv';
  assert.equal((await ctx.GET({ url: 'https://localhost/api/hep-screening' })).status, 403);
  assert.equal((await ctx.POST({})).status, 403);

  currentRole = 'manager';
  assert.equal((await ctx.GET({ url: 'https://localhost/api/hep-screening' })).status, 200);
  reqBody = { action: 'mark_synced', personIds: ['0001001'] };
  assert.equal((await ctx.POST({})).status, 403);

  currentRole = 'staff';
  sameOriginOk = false;
  assert.equal((await ctx.POST({})).status, 403);
  sameOriginOk = true;
  readOnlyFlag = true;
  assert.equal((await ctx.POST({})).status, 403);
  readOnlyFlag = false;

  // 3b. GET multi-source merge + filters + single-person endpoint
  let res = await ctx.GET({ url: 'https://localhost/api/hep-screening?status=all' });
  assert.equal(res.status, 200);
  let data = await res.json();
  assert.equal(data.summary.total, 4);
  assert.equal(data.summary.ready, 2); // 0001001 (HEP detail) + 0003003 (2570 s4 fallback)
  assert.equal(data.summary.needsSplit, 1); // 0002002 (legacy)
  assert.equal(data.summary.blockedTemp, 1); // P-1790099
  assert.equal(data.summary.positiveCount, 2); // 0002002 (legacy ผิดปกติ) + 0003003 (HBV+)
  assert.equal(data.summary.hcvOnly, 1);
  assert.equal(data.summary.bothTested, 1);

  res = await ctx.GET({ url: 'https://localhost/api/hep-screening?virus=hcv_only' });
  data = await res.json();
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].personId, '0001001');

  res = await ctx.GET({ url: 'https://localhost/api/hep-screening?personId=0003003' });
  data = await res.json();
  assert.equal(data.item.source, 'screening_2570');
  assert.equal(data.item.hbvResult, 'positive');
  assert.equal(data.item.hcvResult, 'negative');

  // 3c. POST save_detail validation & syncing both population + HEP_SCREENING_DETAIL
  reqBody = { action: 'save_detail', personId: '0002002', hbvResult: '', hcvResult: '', screenDate: '2026-12-10' };
  assert.equal((await ctx.POST({})).status, 400);

  reqBody = { action: 'save_detail', personId: '0002002', hbvResult: 'positive', hcvResult: 'negative', screenDate: '2999-01-01' };
  assert.equal((await ctx.POST({})).status, 400);

  reqBody = {
    action: 'save_detail',
    personId: '0002002',
    hbvResult: 'positive',
    hcvResult: 'negative',
    screenDate: '2026-12-10',
    servicePlaceTypeId: 1,
  };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.combinedResult, 'ผิดปกติ');
  assert.deepEqual(data.hosxp.ppCodes, ['1B0100', '1B0111']);
  assert.equal(mockPop.find((p) => p.person_id === '0002002').hep_date, '2026-12-10');

  res = await ctx.GET({ url: 'https://localhost/api/hep-screening?personId=0002002' });
  data = await res.json();
  assert.equal(data.item.queueStatus, 'ready');
  assert.equal(data.item.needsSplit, false);
  assert.equal(data.item.servicePlaceTypeId, 1);

  // 3d. POST approve_for_lan checks: rejects P-..., rejects invalid CID, rejects needs_split, accepts valid
  reqBody = { action: 'approve_for_lan', personIds: ['P-1790099'] };
  assert.equal((await ctx.POST({})).status, 400);
  reqBody = { action: 'approve_for_lan', personIds: ['0002002'] }; // invalid CID checksum
  assert.equal((await ctx.POST({})).status, 400);

  mockPop.push({
    person_id: '0004004',
    cid: validCid,
    title: 'นาย',
    fname: 'ยังไม่แยก',
    lname: 'ทดสอบ',
    birth_date: '1970-01-01',
    moo: '1',
    house: '40',
    vhv: 'อสม.ก',
    hep_screen: 'ปกติ',
    hep_date: '2026-11-01',
    updated_at: '2026-11-01T08:00:00Z',
  });
  reqBody = { action: 'approve_for_lan', personIds: ['0004004'] }; // valid CID but needs_split
  res = await ctx.POST({});
  assert.equal(res.status, 400);
  data = await res.json();
  assert.deepEqual(data.needsSplitPersonIds, ['0004004']);

  reqBody = { action: 'approve_for_lan', personIds: ['0001001', '0003003'] };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.status, 'approved_for_lan');
  assert.equal(data.updatedCount, 2);

  res = await ctx.GET({ url: 'https://localhost/api/hep-screening?status=approved_for_lan' });
  data = await res.json();
  assert.equal(data.summary.approvedForLan, 2);

  reqBody = { action: 'cancel_lan_approval', personIds: ['0001001'] };
  assert.equal((await ctx.POST({})).status, 200);

  reqBody = { action: 'mark_synced', personIds: ['0001001'], hosxpVn: '691214150001' };
  assert.equal((await ctx.POST({})).status, 200);
  res = await ctx.GET({ url: 'https://localhost/api/hep-screening?status=synced' });
  data = await res.json();
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].syncInfo.hosxpVn, '691214150001');

  reqBody = { action: 'unmark_synced', personIds: ['0001001'] };
  assert.equal((await ctx.POST({})).status, 200);

  console.log(
    'PASS hep-screening-phase1: JSX parse, 1B010x/1B011x polarity, 50/100 pricing, multi-source merge, save_detail, CSV/Print XSS, auth & split guards'
  );
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
