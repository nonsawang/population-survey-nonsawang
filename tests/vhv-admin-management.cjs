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
    'app/api/admin/vhv/route.js',
    'components/VhvManagementTab.jsx',
    'app/admin/page.js',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(file), { filename: file, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${file}`
    );
  }

  // 2. Unit tests for lib/vhv-admin-utils.mjs
  const vhvUtils = await import(pathToFileURL(path.join(root, 'lib/vhv-admin-utils.mjs')).href);

  assert.equal(vhvUtils.cleanCidDigits('๑๒๓๔-๕๖๗๘-๙๐๑๒-๓'), '1234567890123');
  assert.equal(vhvUtils.cleanCidDigits('1234567890123999'), '1234567890123');
  assert.equal(vhvUtils.buildVhvUsername('๑-๒๓๔๕-๖๗๘๙๐-๑๒-๓'), 'vhv890123');
  assert.equal(vhvUtils.buildVhvUsername('123456'), '');
  assert.equal(vhvUtils.normalizeVhvName('  นางสมศรี   ใจดี  '), 'นางสมศรี ใจดี');
  assert.deepEqual(vhvUtils.parseMooList(' ๑ , 2, abc, 1 , ๓ '), ['1', '2', '3']);

  assert.deepEqual(
    vhvUtils.computeVhvSyncDiff({
      oldName: 'สมศรี ใจดี',
      oldMoos: ['1', '2'],
      newName: 'สมศรี มีสุข',
      newMoos: ['1', '3'],
      isActive: true,
    }),
    {
      toDelete: [
        { name: 'สมศรี ใจดี', moo: '1' },
        { name: 'สมศรี ใจดี', moo: '2' },
      ],
      toEnsure: [
        { name: 'สมศรี มีสุข', moo: '1' },
        { name: 'สมศรี มีสุข', moo: '3' },
      ],
    }
  );

  assert.deepEqual(
    vhvUtils.computeVhvSyncDiff({
      oldName: 'สมศรี ใจดี',
      oldMoos: ['1', '2'],
      newName: 'สมศรี ใจดี',
      newMoos: ['1'],
      isActive: true,
    }),
    {
      toDelete: [{ name: 'สมศรี ใจดี', moo: '2' }],
      toEnsure: [{ name: 'สมศรี ใจดี', moo: '1' }],
    }
  );

  assert.deepEqual(
    vhvUtils.computeVhvSyncDiff({
      oldName: 'สมศรี ใจดี',
      oldMoos: ['1'],
      newName: 'สมศรี ใจดี',
      newMoos: ['1'],
      isActive: false,
    }),
    {
      toDelete: [{ name: 'สมศรี ใจดี', moo: '1' }],
      toEnsure: [],
    }
  );

  const invite = vhvUtils.buildVhvInviteMessage({
    displayName: '  นางสมศรี  ใจดี ',
    username: 'vhv456789',
    moo: '1,2',
  });
  assert.ok(invite.includes('นางสมศรี ใจดี'));
  assert.ok(invite.includes('หมู่ที่ 1, 2'));
  assert.ok(invite.includes('vhv456789'));
  assert.ok(invite.includes('https://population-survey-nonsawang.vercel.app/login'));
  assert.ok(!invite.includes('1234567456789'));

  // 3. Stateful route tests for app/api/admin/vhv/route.js
  let currentRole = 'admin';
  let currentAuthNull = false;
  let sameOriginOk = true;
  let readOnlyFlag = false;
  let sessionToken = 'tok-admin-1';
  let reqBody = {};
  let nextIdSeq = 10;

  const mockUsers = [
    {
      id: 'vhv-old-1',
      username: 'vhv111111',
      display_name: 'นางสมหญิง เก่า',
      role: 'vhv',
      moo: '1',
      is_active: true,
      last_login: '2026-11-01T08:00:00Z',
      created_at: '2026-01-01T00:00:00Z',
      line_user_id: 'U_SECRET_LINE_OLD_1',
    },
    {
      id: 'vhv-target-2',
      username: 'vhv222222',
      display_name: 'นางสาวมาลี รับต่อ',
      role: 'vhv',
      moo: '1',
      is_active: true,
      last_login: null,
      created_at: '2026-05-01T00:00:00Z',
      line_user_id: null,
    },
  ];
  const mockVhvData = [
    { name: 'นางสมหญิง เก่า', moo: '1' },
    { name: 'นางสาวมาลี รับต่อ', moo: '1' },
  ];
  const mockPopulation = [
    { person_id: '001', vhv: 'นางสมหญิง เก่า', moo: '1', house: '10' },
    { person_id: '002', vhv: 'นางสมหญิง เก่า', moo: '1', house: '10' },
    { person_id: '003', vhv: 'นางสมหญิง เก่า', moo: '2', house: '99' },
    { person_id: '004', vhv: 'นางสาวมาลี รับต่อ', moo: '1', house: '25' },
  ];
  const mockTransfers = [
    { state: 'pending', from_vhv: 'นางสมหญิง เก่า', to_vhv: 'นางสาวมาลี รับต่อ' },
  ];
  const auditLogs = [];
  const rpcCalls = [];

  const src = stripModuleSyntax(read('app/api/admin/vhv/route.js'));
  const ctx = vm.createContext({
    Response,
    URL,
    URLSearchParams,
    AbortSignal,
    ...vhvUtils,
    authResponse: (b, s = 200) => Response.json(b, { status: s }),
    currentUser: async () =>
      currentAuthNull
        ? null
        : { userId: 'admin-1', username: 'admin', displayName: 'ผู้ดูแลระบบ', role: currentRole, moo: null },
    databaseConfig: (priv) => ({
      url: 'https://fixture.supabase.co',
      key: priv ? 'service-key' : 'anon-key',
    }),
    getSessionToken: async () => sessionToken,
    sameOrigin: () => sameOriginOk,
    readBody: async () => reqBody,
    isReadOnly: () => readOnlyFlag,
    readOnlyResponse: () => Response.json({ ok: false }, { status: 403 }),
    fetch: async (input, opts = {}) => {
      const url = new URL(String(input));
      const method = opts.method || 'GET';
      const restPath = url.pathname.split('/rest/v1/')[1] || '';

      if (restPath === 'rpc/app_admin_save_user' && method === 'POST') {
        const body = JSON.parse(opts.body);
        rpcCalls.push({ headers: opts.headers, body });
        if (!body.p_id) {
          if (mockUsers.some((u) => u.username === String(body.p_username).toLowerCase())) {
            return Response.json({ message: 'USERNAME_EXISTS' }, { status: 400 });
          }
          nextIdSeq += 1;
          const id = `vhv-new-${nextIdSeq}`;
          mockUsers.push({
            id,
            username: String(body.p_username).toLowerCase(),
            display_name: body.p_display_name,
            role: body.p_role,
            moo: body.p_moo,
            is_active: body.p_active,
            last_login: null,
            created_at: '2026-12-05T00:00:00Z',
            line_user_id: null,
          });
          return Response.json({ success: true, id });
        }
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
        const gt = url.searchParams.get('person_id')?.startsWith('gt.')
          ? url.searchParams.get('person_id').slice(3)
          : null;
        let rows = [...mockPopulation].sort((a, b) => a.person_id.localeCompare(b.person_id));
        if (gt) rows = rows.filter((r) => r.person_id > gt);
        return Response.json(rows);
      }

      if (restPath === 'population' && method === 'PATCH') {
        const targetVhv = url.searchParams.get('vhv')?.slice(3);
        const patch = JSON.parse(opts.body);
        const updated = [];
        for (const p of mockPopulation) {
          if (p.vhv === targetVhv) {
            Object.assign(p, patch);
            updated.push({ person_id: p.person_id, moo: p.moo, house: p.house });
          }
        }
        return Response.json(updated);
      }

      if (restPath === 'house_transfer_requests' && method === 'GET') {
        return Response.json([...mockTransfers]);
      }

      if (restPath === 'activity_logs' && method === 'POST') {
        auditLogs.push(JSON.parse(opts.body));
        return Response.json({}, { status: 201 });
      }

      throw new Error(`Unexpected fetch: ${method} ${url.pathname}${url.search}`);
    },
  });
  vm.runInContext(src, ctx);

  // 3a. Auth and security guards
  currentAuthNull = true;
  assert.equal((await ctx.GET()).status, 401);
  currentAuthNull = false;

  currentRole = 'staff';
  assert.equal((await ctx.GET()).status, 403);
  currentRole = 'vhv';
  assert.equal((await ctx.POST({})).status, 403);
  currentRole = 'admin';

  sameOriginOk = false;
  assert.equal((await ctx.POST({})).status, 403);
  sameOriginOk = true;

  readOnlyFlag = true;
  assert.equal((await ctx.POST({})).status, 403);
  readOnlyFlag = false;

  // 3b. GET returns workload, line_linked, and strips raw line_user_id
  let res = await ctx.GET();
  assert.equal(res.status, 200);
  let rawJson = await res.text();
  assert.ok(!rawJson.includes('U_SECRET_LINE_OLD_1'), 'Raw line_user_id must never be exposed');
  let data = JSON.parse(rawJson);
  assert.equal(data.ok, true);
  assert.equal(data.summary.total, 2);
  assert.equal(data.summary.active, 2);
  assert.equal(data.summary.lineLinked, 1);
  const oldRow = data.vhvs.find((x) => x.id === 'vhv-old-1');
  assert.equal(oldRow.house_count, 2);
  assert.equal(oldRow.person_count, 3);
  assert.equal(oldRow.pending_transfers, 1);
  assert.equal(oldRow.line_linked, true);
  assert.equal(oldRow.in_vhv_data, true);

  // 3c. POST save_vhv (create) syncs app_users + vhv_data + activity_logs
  reqBody = {
    action: 'save_vhv',
    displayName: '  นางใหม่  ขยันดี  ',
    moo: '1, 2',
    cid: '1-4501-00456-78-9',
    isActive: true,
  };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.username, 'vhv456789');
  assert.equal(data.displayName, 'นางใหม่ ขยันดี');
  assert.equal(data.moo, '1,2');
  assert.equal(rpcCalls.at(-1).headers['x-app-session'], 'tok-admin-1');
  assert.ok(mockVhvData.some((r) => r.name === 'นางใหม่ ขยันดี' && r.moo === '1'));
  assert.ok(mockVhvData.some((r) => r.name === 'นางใหม่ ขยันดี' && r.moo === '2'));
  assert.equal(auditLogs.at(-1).action, 'ADMIN_CREATE_VHV');
  const newVhvId = data.id;

  // 3d. POST save_vhv (rename + change moo) updates app_users + vhv_data diff + population.vhv
  mockPopulation.push({ person_id: '005', vhv: 'นางใหม่ ขยันดี', moo: '2', house: '88' });
  reqBody = {
    action: 'save_vhv',
    id: newVhvId,
    displayName: 'นางใหม่ เปลี่ยนสกุล',
    moo: '2,3',
    cid: '',
    isActive: true,
  };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.renamedPopulationCount, 1);
  assert.equal(mockPopulation.find((p) => p.person_id === '005').vhv, 'นางใหม่ เปลี่ยนสกุล');
  assert.ok(!mockVhvData.some((r) => r.name === 'นางใหม่ ขยันดี'));
  assert.ok(mockVhvData.some((r) => r.name === 'นางใหม่ เปลี่ยนสกุล' && r.moo === '2'));
  assert.ok(mockVhvData.some((r) => r.name === 'นางใหม่ เปลี่ยนสกุล' && r.moo === '3'));
  assert.equal(auditLogs.at(-1).action, 'ADMIN_UPDATE_VHV');

  // 3e. POST offboard_vhv (transfer_all) transfers houses, cleans vhv_data, deactivates, unlinks LINE
  reqBody = {
    action: 'offboard_vhv',
    vhvId: 'vhv-old-1',
    transferMode: 'transfer_all',
    targetVhvId: 'vhv-target-2',
    reason: 'เกษียณอายุ',
  };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.transferredPersons, 3);
  assert.equal(data.transferredHouses, 2);
  assert.equal(data.targetVhvName, 'นางสาวมาลี รับต่อ');
  assert.equal(mockPopulation.filter((p) => p.vhv === 'นางสมหญิง เก่า').length, 0);
  assert.equal(mockPopulation.filter((p) => p.vhv === 'นางสาวมาลี รับต่อ').length, 4);
  assert.ok(!mockVhvData.some((r) => r.name === 'นางสมหญิง เก่า'));
  // Target VHV received a moo 2 house, so vhv_data should ensure moo 2 too
  assert.ok(mockVhvData.some((r) => r.name === 'นางสาวมาลี รับต่อ' && r.moo === '2'));
  const offboarded = mockUsers.find((u) => u.id === 'vhv-old-1');
  assert.equal(offboarded.is_active, false);
  assert.equal(offboarded.line_user_id, null);
  assert.equal(auditLogs.at(-1).action, 'ADMIN_OFFBOARD_VHV');

  // 3f. POST reactivate_vhv restores active status and vhv_data
  reqBody = { action: 'reactivate_vhv', vhvId: 'vhv-old-1' };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  assert.equal(mockUsers.find((u) => u.id === 'vhv-old-1').is_active, true);
  assert.ok(mockVhvData.some((r) => r.name === 'นางสมหญิง เก่า' && r.moo === '1'));
  assert.equal(auditLogs.at(-1).action, 'ADMIN_REACTIVATE_VHV');

  // 3g. POST unlink_line clears line_user_id, triggers RPC session revocation, logs
  mockUsers.find((u) => u.id === 'vhv-old-1').line_user_id = 'U_REBOUND_999';
  const rpcCountBeforeUnlink = rpcCalls.length;
  reqBody = { action: 'unlink_line', vhvId: 'vhv-old-1' };
  res = await ctx.POST({});
  assert.equal(res.status, 200);
  assert.equal(mockUsers.find((u) => u.id === 'vhv-old-1').line_user_id, null);
  assert.equal(rpcCalls.length, rpcCountBeforeUnlink + 1);
  assert.equal(auditLogs.at(-1).action, 'ADMIN_UNLINK_LINE');

  console.log(
    'PASS vhv-admin-management: helpers, auth/origin/readonly guards, workload & LINE privacy, create/rename/offboard/reactivate/unlink_line'
  );
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
