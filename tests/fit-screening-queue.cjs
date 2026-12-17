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

function cidWithCheck(prefix12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(prefix12[i]) * (13 - i);
  return prefix12 + String((11 - (sum % 11)) % 10);
}

const VALID_CID_1 = cidWithCheck('110070012345');
const VALID_CID_2 = cidWithCheck('145990034410');

(async () => {
  // 1. Babel JSX/JS parse checks
  for (const file of [
    'lib/fit-screening-hosxp.mjs',
    'app/api/fit-screening/route.js',
    'components/FitScreeningHosxpQueue.jsx',
    'app/hosxp-review/page.js',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(file), { filename: file, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${file}`
    );
  }

  // Ensure route selects payload (not non-existent lab_result) on hosxp_fit_preparations
  const routeText = read('app/api/fit-screening/route.js');
  assert(routeText.includes('hosxp_fit_preparations?history_id=in.'));
  assert(!routeText.includes('lab_result,prepared_at'));

  // Ensure tab #fit-queue is wired into app/hosxp-review/page.js
  const reviewPage = read('app/hosxp-review/page.js');
  assert(reviewPage.includes("fit-queue"));
  assert(reviewPage.includes("คัดกรอง FIT Test"));
  assert(reviewPage.includes("FitScreeningHosxpQueue"));

  // 2. Pure domain module tests
  const fitMod = await import(pathToFileURL(path.join(root, 'lib/fit-screening-hosxp.mjs')).href);

  const neg = fitMod.buildFitHosxpCodes('ปกติ');
  assert.deepEqual(neg, {
    diagnosis: 'Z121',
    pttype: 'PP',
    labCode: 10214,
    feeCode: '3905544',
    labResult: 'Negative',
    ppCode: '1B0060',
    estimatedPrice: 60,
    hasPositive: false,
  });

  const pos = fitMod.buildFitHosxpCodes('ผิดปกติ');
  assert.deepEqual(pos, {
    diagnosis: 'Z121',
    pttype: 'PP',
    labCode: 10214,
    feeCode: '3905544',
    labResult: 'Positive',
    ppCode: '1B0061',
    estimatedPrice: 60,
    hasPositive: true,
  });

  // Status matrix checks
  const basePerson = {
    person_id: '0006424',
    cid: VALID_CID_1,
    title: 'นาย',
    fname: 'กฤตพล',
    lname: 'ทดสอบ',
    birth_date: '1980-01-10',
    moo: '1',
    house: '12',
  };
  const hist = { id: 'h-1', person_id: '0006424', result: 'ปกติ', screen_date: '2026-12-17', source: 'app' };

  assert.equal(
    fitMod.assessFitScreeningForHosxp({ person: { ...basePerson, person_id: 'P-99' }, historyRow: hist }).queueStatus,
    'blocked_temp_person'
  );
  assert.equal(
    fitMod.assessFitScreeningForHosxp({ person: { ...basePerson, cid: '1234567890123' }, historyRow: hist }).queueStatus,
    'invalid_cid'
  );
  assert.equal(
    fitMod.assessFitScreeningForHosxp({ person: { ...basePerson, fobt_screen: 'ปกติ', fobt_date: '2026-11-01' } }).queueStatus,
    'legacy_no_history'
  );
  assert.equal(
    fitMod.assessFitScreeningForHosxp({ person: basePerson, historyRow: hist }).queueStatus,
    'pending_review'
  );
  assert.equal(
    fitMod.assessFitScreeningForHosxp({ person: basePerson, historyRow: hist, reviewRow: { history_id: 'h-1' } }).queueStatus,
    'approved_only'
  );
  assert.equal(
    fitMod.assessFitScreeningForHosxp({ person: basePerson, historyRow: hist, reviewRow: { history_id: 'h-1' }, prepRow: { id: 'p-1' } }).queueStatus,
    'queued_for_lan'
  );

  const imported = fitMod.assessFitScreeningForHosxp({
    person: basePerson,
    historyRow: hist,
    reviewRow: { history_id: 'h-1', approved_at: '2026-12-17T01:00:00Z' },
    prepRow: { id: 'p-1', prepared_at: '2026-12-17T01:01:00Z' },
    importRow: {
      preparation_id: 'p-1',
      vn: '691217121520',
      lab_order_number: 3836,
      import_status: 'imported',
      claim_checks: { auth: true, invoice: true },
    },
    closeIntentRow: { id: 'i-1', vn: '691217121520', state: 'written' },
    submissionRow: { id: 's-1', state: 'confirmed', authen_code: 'EP998877', seq: '42' },
  });
  assert.equal(imported.queueStatus, 'imported');
  assert.equal(imported.vn, '691217121520');
  assert.equal(imported.isClosedRights, true);
  assert.equal(imported.hasInvoice, true);
  assert.equal(imported.closeInfo.authenCode, 'EP998877');

  // 3. CSV formula injection & HTML XSS escaping
  const dangerous = {
    ...imported,
    fullname: '=CMD("calc") <script>alert(1)</script>',
    house: '+1/2',
  };
  const csv = fitMod.buildFitHosxpCsv([dangerous]);
  assert(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM');
  assert(csv.includes("'=CMD"), 'CSV must neutralize leading = formula');
  assert(csv.includes("'+1/2"), 'CSV must neutralize leading + formula');

  const html = fitMod.buildFitHosxpPrintHtml({ items: [dangerous] });
  assert(!html.includes('<script>alert(1)</script>'), 'Print HTML must escape <script>');
  assert(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  // 4. Route GET & POST tests in VM
  let authNull = false;
  let currentRole = 'staff';
  let sameOriginOk = true;
  let readOnlyFlag = false;
  let reqBody = {};
  const rpcLog = [];

  const mockHist = [
    { id: 'h-1', person_id: '0006424', result: 'ปกติ', screen_date: '2026-12-17', source: 'app', recorded_at: '2026-12-17T05:14:00Z' },
    { id: 'h-2', person_id: '0006425', result: 'ผิดปกติ', screen_date: '2026-12-16', source: 'app', recorded_at: '2026-12-16T05:14:00Z' },
  ];
  const mockPop = [
    { person_id: '0006424', cid: VALID_CID_1, title: 'นาย', fname: 'ปกติ', lname: 'ดีมาก', birth_date: '1970-01-01', moo: '1', house: '10', fobt_screen: 'ปกติ', fobt_date: '2026-12-17' },
    { person_id: '0006425', cid: VALID_CID_2, title: 'นาง', fname: 'ผลบวก', lname: 'ต้องตาม', birth_date: '1968-05-05', moo: '2', house: '22', fobt_screen: 'ผิดปกติ', fobt_date: '2026-12-16' },
  ];
  const mockReviews = [{ history_id: 'h-1', approved_at: '2026-12-17T05:15:00Z' }];
  const mockPreps = [{ id: 'p-1', history_id: 'h-1', person_id: '0006424', screen_date: '2026-12-17', state: 'awaiting_lan_validation', prepared_at: '2026-12-17T05:16:00Z' }];
  const mockImports = [{ preparation_id: 'p-1', vn: '691217121520', lab_order_number: 3836, import_status: 'imported', imported_at: '2026-12-17T05:17:00Z', claim_status: 'ready', claim_checks: { auth: true, invoice: true } }];
  const mockIntents = [{ id: 'i-1', preparation_id: 'p-1', vn: '691217121520', state: 'written', closure_id: 'sub-1' }];
  const mockSubs = [{ id: 'sub-1', state: 'confirmed', visit_number: '691217121520', seq: '55', authen_code: 'EP112233' }];

  const routeSrc = stripModuleSyntax(routeText);
  const ctx = vm.createContext({
    Response,
    URL,
    URLSearchParams,
    AbortSignal,
    ...fitMod,
    authResponse: (b, s = 200) => Response.json(b, { status: s }),
    getSessionToken: async () => (authNull ? null : 'sess-tok-1'),
    currentUser: async () =>
      authNull
        ? null
        : { userId: 'u-1', username: 'staff01', role: currentRole },
    databaseConfig: () => ({ url: 'https://fixture.supabase.co', key: 'svc-key' }),
    sameOrigin: () => sameOriginOk,
    readBody: async () => reqBody,
    isReadOnly: () => readOnlyFlag,
    readOnlyResponse: () => Response.json({ ok: false }, { status: 403 }),
    fetch: async (input, opts = {}) => {
      const url = new URL(String(input));
      const restPath = url.pathname.split('/rest/v1/')[1] || '';
      const offset = Number(url.searchParams.get('offset') || 0);
      if ((opts.method || 'GET') === 'GET' && offset > 0) return Response.json([]);

      if (restPath === 'screening_history') return Response.json(mockHist);
      if (restPath === 'population') return Response.json(mockPop);
      if (restPath === 'screening_review') return Response.json(mockReviews);
      if (restPath === 'hosxp_fit_preparations') return Response.json(mockPreps);
      if (restPath === 'hosxp_fit_import_results') return Response.json(mockImports);
      if (restPath === 'fit_close_intents') return Response.json(mockIntents);
      if (restPath === 'nhso_close_submissions') return Response.json(mockSubs);

      if (restPath.startsWith('rpc/')) {
        const rpcName = restPath.slice(4);
        const body = JSON.parse(opts.body || '{}');
        rpcLog.push({ rpcName, body, appSession: opts.headers?.['x-app-session'] });
        if (rpcName === 'screening_review_approve') return Response.json({ approved: true });
        if (rpcName === 'hosxp_fit_preview') {
          if (body.p_history === 'h-err') {
            return Response.json({ message: 'FIT_CHANGED_REFRESH' }, { status: 400 });
          }
          if (body.p_history === 'h-already') {
            return Response.json({ lab_result: 'Negative', state: 'awaiting_lan_validation' });
          }
          return Response.json({ lab_result: 'Positive', state: 'not_prepared' });
        }
        if (rpcName === 'hosxp_fit_prepare') {
          return Response.json({ id: 'p-new', state: 'awaiting_lan_validation' });
        }
      }
      throw new Error('UNEXPECTED_FETCH ' + restPath);
    },
  });
  vm.runInContext(routeSrc, ctx);

  // Guards
  authNull = true;
  assert.equal((await ctx.GET({ url: 'https://x/api/fit-screening' })).status, 401);
  authNull = false;
  currentRole = 'vhv';
  assert.equal((await ctx.GET({ url: 'https://x/api/fit-screening' })).status, 403);
  currentRole = 'staff';

  // GET all
  const allRes = await ctx.GET({ url: 'https://x/api/fit-screening?status=all' });
  assert.equal(allRes.status, 200);
  const allJson = await allRes.json();
  assert.equal(allJson.ok, true);
  assert.equal(allJson.summary.total, 2);
  assert.equal(allJson.summary.imported, 1);
  assert.equal(allJson.summary.closedRights, 1);
  assert.equal(allJson.summary.pendingReview, 1);
  assert.equal(allJson.summary.positiveCount, 1);
  // Positive item must sort first
  assert.equal(allJson.items[0].personId, '0006425');
  assert.equal(allJson.items[1].vn, '691217121520');

  // Search by Authen code
  const qRes = await ctx.GET({ url: 'https://x/api/fit-screening?status=all&q=EP112233' });
  const qJson = await qRes.json();
  assert.equal(qJson.items.length, 1);
  assert.equal(qJson.items[0].personId, '0006424');

  // POST guards
  sameOriginOk = false;
  assert.equal((await ctx.POST({})).status, 403);
  sameOriginOk = true;
  readOnlyFlag = true;
  assert.equal((await ctx.POST({})).status, 403);
  readOnlyFlag = false;
  currentRole = 'manager';
  reqBody = { action: 'approve_and_prepare', historyIds: ['h-2'] };
  assert.equal((await ctx.POST({})).status, 403);
  currentRole = 'staff';

  // POST approve_and_prepare succeeds for h-2 and skips double-prepare for h-already
  reqBody = { action: 'approve_and_prepare', historyIds: ['h-2', 'h-already'] };
  const postRes = await ctx.POST({});
  assert.equal(postRes.status, 200);
  const postJson = await postRes.json();
  assert.equal(postJson.succeededCount, 2);
  assert.equal(postJson.failedCount, 0);
  const prepCalls = rpcLog.filter((c) => c.rpcName === 'hosxp_fit_prepare');
  assert.equal(prepCalls.length, 1);
  assert.equal(prepCalls[0].body.p_confirmed_result, 'Positive');
  assert.equal(prepCalls[0].appSession, 'sess-tok-1');

  // POST error mapping
  reqBody = { action: 'approve_and_prepare', historyIds: ['h-err'] };
  const errRes = await ctx.POST({});
  assert.equal(errRes.status, 409);
  const errJson = await errRes.json();
  assert(errJson.error.includes('เปลี่ยนแปลง'));

  console.log('PASS: fit-screening-queue');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
