const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

function stripModuleSyntax(src) {
  return src
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\r?\n/gm, '')
    .replace(/^export\s+const\s+/gm, 'const ')
    .replace(/^export\s+\{[^}]+\};?\r?\n?/gm, '')
    .replace(/^export\s+(async\s+)?function\s+/gm, '$1function ');
}

function loadRouteWithRealLogic() {
  const src = stripModuleSyntax(
    fs.readFileSync(path.join(root, 'app/api/data/[...path]/route.js'), 'utf8')
  );
  const calls = [];
  let sessionRole = 'vhv';
  let upstreamRows = [{ person_id: 'p1' }];

  const ctx = vm.createContext({
    Request,
    Response,
    Headers,
    URL,
    AbortSignal,
    sameOrigin: () => true,
    isReadOnly: () => false,
    dataAllowed: () => true,
    readOnlyResponse: () => Response.json({ code: 'READ_ONLY_MODE' }, { status: 403 }),
    getSessionToken: async () => 'session-token',
    currentUser: async () => ({ userId: 'u1', role: sessionRole, moo: '1' }),
    databaseConfig: () => ({ url: 'https://fixture.supabase.co', key: 'fixture-anon' }),
    readBody: async (req) => req.json(),
    authResponse: (body, status = 200) => Response.json(body, { status }),
    authError: (err) => Response.json({ message: err?.message || 'ERROR' }, { status: 500 }),
    fetch: async (input, options = {}) => {
      const url = String(input);
      calls.push({ url, method: options.method || 'GET', body: options.body });
      return Response.json(upstreamRows);
    },
  });
  vm.runInContext(
    `${src}\nthis.GET=handle; this.POST=handle; this.PATCH=handle;`,
    ctx
  );
  return {
    handler: ctx,
    calls,
    setRole: (r) => {
      sessionRole = r;
    },
    setUpstreamRows: (r) => {
      upstreamRows = r;
    },
  };
}

(async () => {
  const { handler, calls, setRole, setUpstreamRows } = loadRouteWithRealLogic();

  const makeReq = (method, body) =>
    new Request('https://app.test/api/data/population?person_id=eq.p1', {
      method,
      headers: { origin: 'https://app.test', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  // 1. VHV must be blocked (403) on PATCH and POST with any legacy screening field or alias
  const legacyFields = [
    'hep_screen',
    'hep_date',
    'hep_result',
    'fobt_screen',
    'fobt_date',
    'fobt_result',
    'hpv_screen',
    'hpv_date',
    'hpv_result',
    'child_dev',
    'child_date',
    'child_dev_result',
  ];

  setRole('vhv');
  for (const field of legacyFields) {
    const beforeUpstream = calls.length;
    for (const method of ['PATCH', 'POST']) {
      const payload = method === 'POST' ? [{ person_id: 'p1', [field]: 'ปกติ' }] : { [field]: 'ปกติ' };
      const res = await handler[method](makeReq(method, payload), {
        params: Promise.resolve({ path: ['population'] }),
      });
      assert.equal(res.status, 403, `${method} ${field} must return 403 for vhv`);
      assert.equal((await res.json()).code, 'VHV_ANNUAL_SCREENING_ONLY');
    }
    assert.equal(calls.length, beforeUpstream, 'blocked legacy screening write must not call Supabase');
  }

  // 2. VHV can still update normal household survey fields (chronic, relation, residency)
  {
    const before = calls.length;
    setUpstreamRows([{ person_id: 'p1', relation: 'ผู้อาศัย', chronic: 'ปกติ (ไม่มีโรค)', residency_type: '1' }]);
    const res = await handler.PATCH(
      makeReq('PATCH', { relation: 'ผู้อาศัย', chronic: 'ปกติ (ไม่มีโรค)', residency_type: '1' }),
      { params: Promise.resolve({ path: ['population'] }) }
    );
    assert.equal(res.status, 200);
    assert.equal(calls.length, before + 1);
  }

  // 3. Staff and admin can still save legacy screening fields via /api/data/population
  for (const role of ['staff', 'admin']) {
    setRole(role);
    setUpstreamRows([{ person_id: 'p1', fobt_screen: 'ปกติ', fobt_date: '2026-12-01' }]);
    const res = await handler.PATCH(
      makeReq('PATCH', { fobt_screen: 'ปกติ', fobt_date: '2026-12-01' }),
      { params: Promise.resolve({ path: ['population'] }) }
    );
    assert.equal(res.status, 200, `${role} should still be permitted to save legacy screening`);
  }

  console.log('PASS VHV screening guard: 403 on legacy KPI writes for vhv, survey edits preserved, staff/admin permitted');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
