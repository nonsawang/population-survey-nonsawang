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
  // 1. Babel JSX/JS parse check on all Phase 2 files
  for (const file of [
    'components/VhvManagementTab.jsx',
    'components/VhvSplitHousesModal.jsx',
    'components/VhvSyncCheckPanel.jsx',
    'app/api/admin/vhv/route.js',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(file), { filename: file, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${file}`
    );
  }

  // 2. Unit tests for Phase 2 helpers in lib/vhv-admin-utils.mjs
  const vhvUtils = await import(pathToFileURL(path.join(root, 'lib/vhv-admin-utils.mjs')).href);

  assert.equal(vhvUtils.stripThaiVhvPrefix('อสม. นางสมศรี  ใจดี'), 'สมศรี ใจดี');
  assert.equal(vhvUtils.stripThaiVhvPrefix('น.ส.มาลี สุขใจ'), 'มาลี สุขใจ');
  assert.equal(vhvUtils.levenshteinDistance('สมศรี ใจดี', 'สมศรี ใจดี'), 0);
  assert.equal(vhvUtils.levenshteinDistance('สมศรี ใจด', 'สมศรี ใจดี'), 1);

  const activeSample = [
    { id: 'v1', display_name: 'นางสมศรี ใจดี', moo: '1', is_active: true },
    { id: 'v2', display_name: 'นายวิชัย กล้าหาญ', moo: '2', is_active: true },
  ];
  assert.deepEqual(
    vhvUtils.suggestMatchingActiveVhv('นางสมศรี   ใจดี', activeSample, ['1']),
    { id: 'v1', display_name: 'นางสมศรี ใจดี', moo: '1', matchReason: 'เว้นวรรคต่างกัน' }
  );
  assert.deepEqual(
    vhvUtils.suggestMatchingActiveVhv('อสม.สมศรี ใจดี', activeSample, ['1']),
    { id: 'v1', display_name: 'นางสมศรี ใจดี', moo: '1', matchReason: 'คำนำหน้าต่างกัน' }
  );
  assert.deepEqual(
    vhvUtils.suggestMatchingActiveVhv('สมศรี ใจด', activeSample, ['1']),
    { id: 'v1', display_name: 'นางสมศรี ใจดี', moo: '1', matchReason: 'สะกดใกล้เคียง' }
  );
  assert.equal(vhvUtils.suggestMatchingActiveVhv('ชื่ออื่น ไม่เกี่ยวข้อง', activeSample, ['3']), null);

  const grouped = vhvUtils.groupHousesFromPopulation([
    { person_id: '1', moo: '2', house: '5', title: 'นาย', fname: 'วิชัย', lname: 'มีสุข', relation: 'เจ้าบ้าน' },
    { person_id: '2', moo: '1', house: '10', title: 'นาง', fname: 'บี', lname: 'ดี', relation: 'ผู้อาศัย' },
    { person_id: '3', moo: '1', house: '2', title: 'นาย', fname: 'เอก', lname: 'หนึ่ง', relation: 'ผู้อาศัย' },
    { person_id: '4', moo: '1', house: '2', title: 'นาง', fname: 'สอง', lname: 'หนึ่ง', relation: 'เจ้าบ้าน' },
  ]);
  assert.deepEqual(
    grouped.map((h) => `${h.moo}:${h.house}:${h.headName}:${h.memberCount}`),
    ['1:2:นางสอง หนึ่ง:2', '1:10:นางบี ดี:1', '2:5:นายวิชัย มีสุข:1']
  );

  const health = vhvUtils.analyzeVhvSyncHealth({
    vhvUsers: [
      { id: 'v1', username: 'vhv1', display_name: 'นางสมศรี ใจดี', moo: '1', is_active: true },
      { id: 'v2', username: 'vhv2', display_name: 'นางสุดา ขยัน', moo: '2', is_active: true },
      { id: 'v3', username: 'vhv3', display_name: 'นางเก่า ลาออก', moo: '1', is_active: false },
    ],
    vhvDataRows: [
      { name: 'นางสมศรี ใจดี', moo: '1' },
      { name: 'นางสมศรี ใจดี', moo: '5' }, // wrong_moo
      { name: 'นางเก่า ลาออก', moo: '1' }, // inactive
      { name: 'นายผี ไม่มีบัญชี', moo: '3' }, // no_account
      // v2 ('นางสุดา ขยัน', '2') missing!
    ],
    populationRows: [
      { person_id: 'p1', vhv: 'นางสมศรี ใจดี', moo: '1', house: '1' },
      { person_id: 'p2', vhv: 'นางสมศรี  ใจดี', moo: '1', house: '2' }, // whitespace mismatch
      { person_id: 'p3', vhv: 'นางเก่า ลาออก', moo: '1', house: '3' }, // inactive orphan
      { person_id: 'p4', vhv: 'ไม่ระบุ', moo: '1', house: '4' },
    ],
  });
  assert.equal(health.summary.orphanNameCount, 2);
  assert.equal(health.summary.orphanHouseCount, 2);
  assert.equal(health.summary.staleDropdownCount, 3);
  assert.equal(health.summary.missingDropdownCount, 1);
  assert.equal(health.summary.totalIssues, 6);
  assert.equal(
    health.orphanPopulationNames.find((o) => o.normName === 'นางสมศรี ใจดี')?.suggestedVhv?.id,
    'v1'
  );
  assert.equal(
    health.orphanPopulationNames.find((o) => o.normName === 'นางเก่า ลาออก')?.isInactiveAccount,
    true
  );
  assert.deepEqual(
    health.staleVhvDataRows.map((r) => `${r.name}:${r.moo}:${r.reason}`),
    [
      'นางสมศรี ใจดี:5:wrong_moo',
      'นางเก่า ลาออก:1:inactive',
      'นายผี ไม่มีบัญชี:3:no_account',
    ]
  );
  assert.equal(health.missingFromVhvData[0].id, 'v2');
  assert.deepEqual(health.missingFromVhvData[0].missingMoos, ['2']);

  // 3. Stateful route tests for Phase 2 actions in app/api/admin/vhv/route.js
  let reqBody = {};
  const mockUsers = [
    {
      id: 'vhv-src',
      username: 'vhv100001',
      display_name: 'นางต้นทาง แบ่งโซน',
      role: 'vhv',
      moo: '1',
      is_active: true,
      last_login: null,
      created_at: '2026-01-01T00:00:00Z',
      line_user_id: 'U_PRIVATE_TOKEN_SRC',
    },
    {
      id: 'vhv-t1',
      username: 'vhv100002',
      display_name: 'นางรับหนึ่ง ใจดี',
      role: 'vhv',
      moo: '1',
      is_active: true,
      last_login: null,
      created_at: '2026-01-01T00:00:00Z',
      line_user_id: 'U_PRIVATE_TOKEN_T1',
    },
    {
      id: 'vhv-t2',
      username: 'vhv100003',
      display_name: 'นางรับสอง มีสุข',
      role: 'vhv',
      moo: '2',
      is_active: true,
      last_login: null,
      created_at: '2026-01-01T00:00:00Z',
      line_user_id: null,
    },
    {
      id: 'vhv-off',
      username: 'vhv100004',
      display_name: 'นางเดิม ลาออก',
      role: 'vhv',
      moo: '1',
      is_active: false,
      last_login: null,
      created_at: '2025-01-01T00:00:00Z',
      line_user_id: null,
    },
  ];
  const mockVhvData = [
    { name: 'นางต้นทาง แบ่งโซน', moo: '1' },
    { name: 'นางรับหนึ่ง ใจดี', moo: '1' },
    // 'นางรับสอง มีสุข' moo '2' missing intentionally to test syncMissingActive
    { name: 'นางเดิม ลาออก', moo: '1' },
    { name: 'ชื่อค้าง ไม่มีบัญชี', moo: '9' },
  ];
  const mockPopulation = [
    { person_id: 'p01', vhv: 'นางต้นทาง แบ่งโซน', moo: '1', house: '10', title: 'นาย', fname: 'สม', lname: 'ชา', relation: 'เจ้าบ้าน' },
    { person_id: 'p02', vhv: 'นางต้นทาง แบ่งโซน', moo: '1', house: '10', title: 'นาง', fname: 'สุ', lname: 'ชา', relation: 'ผู้อาศัย' },
    { person_id: 'p03', vhv: 'นางต้นทาง แบ่งโซน', moo: '1', house: '2', title: 'นาง', fname: 'บี', lname: 'ดี', relation: 'เจ้าบ้าน' },
    { person_id: 'p04', vhv: 'นางต้นทาง แบ่งโซน', moo: '2', house: '20', title: 'นาย', fname: 'ซี', lname: 'ดี', relation: 'เจ้าบ้าน' },
    { person_id: 'p05', vhv: 'นางรับหนึ่ง  ใจดี', moo: '1', house: '99', title: 'นาง', fname: 'ดี', lname: 'มาก', relation: 'เจ้าบ้าน' }, // double-space typo!
  ];
  const auditLogs = [];

  const src = stripModuleSyntax(read('app/api/admin/vhv/route.js'));
  const ctx = vm.createContext({
    Response,
    URL,
    URLSearchParams,
    AbortSignal,
    ...vhvUtils,
    authResponse: (b, s = 200) => Response.json(b, { status: s }),
    currentUser: async () => ({
      userId: 'admin-1',
      username: 'admin',
      displayName: 'ผู้ดูแลระบบ',
      role: 'admin',
      moo: null,
    }),
    databaseConfig: (priv) => ({
      url: 'https://fixture.supabase.co',
      key: priv ? 'service-key' : 'anon-key',
    }),
    getSessionToken: async () => 'tok-admin',
    sameOrigin: () => true,
    readBody: async () => reqBody,
    isReadOnly: () => false,
    readOnlyResponse: () => Response.json({ ok: false }, { status: 403 }),
    fetch: async (input, opts = {}) => {
      const url = new URL(String(input));
      const method = opts.method || 'GET';
      const restPath = url.pathname.split('/rest/v1/')[1] || '';

      if (restPath === 'rpc/app_admin_save_user' && method === 'POST') {
        const body = JSON.parse(opts.body);
        const existing = mockUsers.find((u) => u.id === body.p_id);
        if (!existing) return Response.json({ message: 'USER_NOT_FOUND' }, { status: 400 });
        existing.display_name = body.p_display_name;
        existing.moo = body.p_moo;
        existing.is_active = body.p_active;
        return Response.json({ success: true, id: existing.id });
      }
      if (restPath === 'app_users' && method === 'GET') {
        let rows = [...mockUsers];
        const idEq = url.searchParams.get('id');
        const roleEq = url.searchParams.get('role');
        if (idEq?.startsWith('eq.')) rows = rows.filter((u) => u.id === idEq.slice(3));
        if (roleEq?.startsWith('eq.')) rows = rows.filter((u) => u.role === roleEq.slice(3));
        return Response.json(rows);
      }
      if (restPath === 'app_users' && method === 'PATCH') {
        const idEq = url.searchParams.get('id')?.slice(3);
        const patch = JSON.parse(opts.body);
        for (const u of mockUsers) {
          if (u.id === idEq) Object.assign(u, patch);
        }
        return Response.json([]);
      }
      if (restPath === 'vhv_data' && method === 'GET') {
        return Response.json([...mockVhvData]);
      }
      if (restPath === 'vhv_data' && method === 'POST') {
        const row = JSON.parse(opts.body);
        if (!mockVhvData.some((r) => r.name === row.name && r.moo === row.moo)) {
          mockVhvData.push({ name: row.name, moo: row.moo });
        }
        return Response.json([row], { status: 201 });
      }
      if (restPath === 'vhv_data' && method === 'DELETE') {
        const delName = url.searchParams.get('name')?.slice(3);
        const delMoo = url.searchParams.get('moo')?.slice(3);
        for (let i = mockVhvData.length - 1; i >= 0; i -= 1) {
          if (mockVhvData[i].name === delName && mockVhvData[i].moo === delMoo) {
            mockVhvData.splice(i, 1);
          }
        }
        return Response.json([]);
      }
      if (restPath === 'population' && method === 'GET') {
        let rows = [...mockPopulation].sort((a, b) => a.person_id.localeCompare(b.person_id));
        const vhvEq = url.searchParams.get('vhv');
        const gt = url.searchParams.get('person_id');
        if (vhvEq?.startsWith('eq.')) rows = rows.filter((r) => r.vhv === vhvEq.slice(3));
        if (gt?.startsWith('gt.')) rows = rows.filter((r) => r.person_id > gt.slice(3));
        return Response.json(rows);
      }
      if (restPath === 'population' && method === 'PATCH') {
        const vhvEq = url.searchParams.get('vhv')?.slice(3);
        const mooEq = url.searchParams.get('moo')?.slice(3);
        const houseEq = url.searchParams.get('house')?.slice(3);
        const patch = JSON.parse(opts.body);
        const updated = [];
        for (const p of mockPopulation) {
          if (vhvEq !== undefined && p.vhv !== vhvEq) continue;
          if (mooEq !== undefined && p.moo !== mooEq) continue;
          if (houseEq !== undefined && p.house !== houseEq) continue;
          Object.assign(p, patch);
          updated.push({ person_id: p.person_id, moo: p.moo, house: p.house });
        }
        return Response.json(updated);
      }
      if (restPath === 'activity_logs' && method === 'POST') {
        auditLogs.push(JSON.parse(opts.body));
        return Response.json({}, { status: 201 });
      }
      throw new Error(`Unexpected fetch: ${method} ${url.pathname}${url.search}`);
    },
  });
  vm.runInContext(src, ctx);

  // 3a. GET ?mode=houses
  let res = await ctx.GET({ url: 'https://localhost/api/admin/vhv?mode=houses&vhvId=vhv-src' });
  assert.equal(res.status, 200);
  let data = await res.json();
  assert.equal(data.totalHouses, 3);
  assert.equal(data.totalPersons, 4);
  assert.deepEqual(
    data.houses.map((h) => `${h.moo}:${h.house}:${h.headName}:${h.memberCount}`),
    ['1:2:นางบี ดี:1', '1:10:นายสม ชา:2', '2:20:นายซี ดี:1']
  );

  // 3b. GET ?mode=sync_check (never leaks line_user_id)
  res = await ctx.GET({ url: 'https://localhost/api/admin/vhv?mode=sync_check' });
  assert.equal(res.status, 200);
  const rawSyncText = await res.text();
  assert.ok(!rawSyncText.includes('U_PRIVATE_TOKEN'));
  data = JSON.parse(rawSyncText);
  assert.equal(data.orphanPopulationNames.length, 1);
  assert.equal(data.orphanPopulationNames[0].suggestedVhv.id, 'vhv-t1');
  assert.equal(data.staleVhvDataRows.length, 2);
  assert.equal(data.missingFromVhvData.length, 1);
  assert.equal(data.missingFromVhvData[0].id, 'vhv-t2');

  // 3c. POST fix_orphan_name cleans double-space typo in population.vhv
  reqBody = {
    action: 'fix_orphan_name',
    rawNames: ['นางรับหนึ่ง  ใจดี'],
    targetVhvId: 'vhv-t1',
    clearToUnspecified: false,
  };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.updatedHouses, 1);
  assert.equal(data.updatedPersons, 1);
  assert.equal(mockPopulation.find((p) => p.person_id === 'p05').vhv, 'นางรับหนึ่ง ใจดี');
  assert.equal(auditLogs.at(-1).action, 'ADMIN_SYNC_FIX_ORPHAN_VHV');

  // 3d. POST cleanup_vhv_data deletes stale rows and adds missing active rows
  reqBody = {
    action: 'cleanup_vhv_data',
    removeRows: [
      { name: 'นางเดิม ลาออก', moo: '1' },
      { name: 'ชื่อค้าง ไม่มีบัญชี', moo: '9' },
      { name: 'นางรับหนึ่ง ใจดี', moo: '1' }, // active owner -> MUST NOT be deleted!
    ],
    syncMissingActive: true,
  };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.deletedCount, 2);
  assert.equal(data.insertedCount, 1);
  assert.ok(mockVhvData.some((r) => r.name === 'นางรับหนึ่ง ใจดี' && r.moo === '1'));
  assert.ok(mockVhvData.some((r) => r.name === 'นางรับสอง มีสุข' && r.moo === '2'));
  assert.ok(!mockVhvData.some((r) => r.name === 'นางเดิม ลาออก'));
  assert.equal(auditLogs.at(-1).action, 'ADMIN_SYNC_VHV_DATA');

  // 3e. POST reassign_houses splits 2 of vhv-src's houses to vhv-t1 (leaves house 1:10 untouched)
  reqBody = {
    action: 'reassign_houses',
    sourceVhvId: 'vhv-src',
    assignments: [
      { moo: '1', house: '2', targetVhvId: 'vhv-t1' },
      { moo: '2', house: '20', targetVhvId: 'vhv-t2' },
    ],
    reason: 'แบ่งโซนบ้านรอบแรก',
  };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.reassignedHouses, 2);
  assert.equal(data.reassignedPersons, 2);
  assert.equal(data.breakdown.length, 2);
  assert.equal(mockPopulation.find((p) => p.person_id === 'p03').vhv, 'นางรับหนึ่ง ใจดี');
  assert.equal(mockPopulation.find((p) => p.person_id === 'p04').vhv, 'นางรับสอง มีสุข');
  assert.equal(mockPopulation.find((p) => p.person_id === 'p01').vhv, 'นางต้นทาง แบ่งโซน');
  assert.equal(auditLogs.at(-1).action, 'ADMIN_REASSIGN_VHV_HOUSES');

  // 3f. POST offboard_vhv with transferMode='split' moves remaining house 1:10 and deactivates + unlinks LINE
  reqBody = {
    action: 'offboard_vhv',
    vhvId: 'vhv-src',
    transferMode: 'split',
    assignments: [{ moo: '1', house: '10', targetVhvId: 'vhv-t2' }],
    reason: 'ลาออกแบ่งโซนเสร็จสิ้น',
  };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.transferredHouses, 1);
  assert.equal(data.transferredPersons, 2);
  assert.equal(data.splitBreakdown[0].targetVhvName, 'นางรับสอง มีสุข');
  assert.equal(mockPopulation.find((p) => p.person_id === 'p01').vhv, 'นางรับสอง มีสุข');
  assert.equal(mockPopulation.find((p) => p.person_id === 'p02').vhv, 'นางรับสอง มีสุข');
  assert.ok(mockVhvData.some((r) => r.name === 'นางรับสอง มีสุข' && r.moo === '1'));
  assert.ok(!mockVhvData.some((r) => r.name === 'นางต้นทาง แบ่งโซน'));
  const srcUserAfter = mockUsers.find((u) => u.id === 'vhv-src');
  assert.equal(srcUserAfter.is_active, false);
  assert.equal(srcUserAfter.line_user_id, null);
  assert.equal(auditLogs.at(-1).action, 'ADMIN_OFFBOARD_VHV');

  console.log(
    'PASS vhv-admin-phase2: JSX parse, prefix/fuzzy matchers, house grouping, sync_check, orphan fix, dropdown cleanup, split reassign, offboard split'
  );
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
