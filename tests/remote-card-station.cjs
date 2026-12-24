const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function makeValidCid(prefix12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(prefix12[i]) * (13 - i);
  }
  return prefix12 + String((11 - (sum % 11)) % 10);
}

const VALID_CID_1 = makeValidCid('110070000001');
const VALID_CID_2 = makeValidCid('110070000002');
const INVALID_CID = VALID_CID_1.slice(0, 12) + String((Number(VALID_CID_1[12]) + 1) % 10);

(async () => {
  // 1. Pure helpers
  const helper = await import('../lib/remote-card-station.mjs');
  assert.equal(helper.clampCardTtlSeconds(10), 60);
  assert.equal(helper.clampCardTtlSeconds(90), 90);
  assert.equal(helper.clampCardTtlSeconds(500), 120);
  assert.equal(helper.clampCardTtlSeconds('bad'), 90);

  assert.equal(helper.sanitizeStationId('desk-1_main'), 'desk-1_main');
  assert.equal(helper.sanitizeStationId('bad id!'), '');
  assert.equal(helper.sanitizeStationId('../x'), '');

  assert.equal(helper.isValidThaiCid(VALID_CID_1), true);
  assert.equal(helper.isValidThaiCid(INVALID_CID), false);

  const normalized = helper.normalizeCardPayload({
    cid: VALID_CID_1,
    title: 'นาย',
    fname: 'ทดสอบ',
    lname: 'ระบบ',
    birth_year: '2530',
    birth_month: '05',
    birth_day: '12',
  });
  assert.deepEqual(normalized, {
    cid: VALID_CID_1,
    title: 'นาย',
    fname: 'ทดสอบ',
    lname: 'ระบบ',
    birth_year: '2530',
    birth_month: '05',
    birth_day: '12',
  });
  assert.equal(helper.normalizeCardPayload({ cid: INVALID_CID, fname: 'X' }), null);

  const nowMs = Date.parse('2026-12-21T05:00:00Z');
  assert.equal(helper.isStationOnline({ enabled: true, last_seen: '2026-12-21T04:59:50Z' }, nowMs), true);
  assert.equal(helper.isStationOnline({ enabled: true, last_seen: '2026-12-21T04:59:30Z' }, nowMs), false);
  assert.equal(helper.isStationOnline({ enabled: false, last_seen: '2026-12-21T05:00:00Z' }, nowMs), false);

  const summary = helper.buildStationSummary(
    {
      id: 'desk-1',
      label: 'จุดลงทะเบียน 1',
      enabled: true,
      reader_name: 'ACS ACR39U',
      reader_ready: true,
      last_seen: '2026-12-21T04:59:55Z',
      latest_seq: 7,
      latest_card: { cid: VALID_CID_1, fname: 'ห้ามหลุด' },
      latest_card_expires_at: '2026-12-21T05:01:30Z',
    },
    nowMs
  );
  assert.equal(summary.online, true);
  assert.equal(summary.hasFreshCard, true);
  assert.equal(summary.latestSeq, 7);
  assert.equal(summary.latest_card, undefined);
  assert.equal(summary.cid, undefined);
  assert.ok(!JSON.stringify(summary).includes(VALID_CID_1), 'summary must never leak CID');

  // 2. SQL migration idempotency, atomic claim/finish, auto-push, expiry, RLS
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE TABLE public.app_users(id uuid PRIMARY KEY);
      INSERT INTO public.app_users VALUES ('11111111-1111-4111-8111-111111111111');
    `);
    const sql = read('migrations/20261221_remote_card_station.sql');
    await db.exec(sql);
    await db.exec(sql); // idempotent rerun

    // Heartbeat registers station
    await db.query('SELECT public.remote_card_station_heartbeat($1,$2,$3,$4)', [
      'desk-1',
      'จุดลงทะเบียน 1',
      'Reader 1',
      true,
    ]);
    const st1 = (await db.query('SELECT * FROM public.remote_card_stations WHERE id=$1', ['desk-1'])).rows[0];
    assert.equal(st1.label, 'จุดลงทะเบียน 1');
    assert.equal(st1.reader_ready, true);

    // Insert pending request & claim atomically
    const reqId = (
      await db.query(
        "INSERT INTO public.remote_card_requests(station_id,actor_id,actor_username) VALUES('desk-1','11111111-1111-4111-8111-111111111111','staff1') RETURNING id"
      )
    ).rows[0].id;

    const owner1 = '22222222-2222-4222-8222-222222222222';
    const owner2 = '33333333-3333-4333-8333-333333333333';
    const claim1 = (await db.query('SELECT public.remote_card_claim($1,$2) data', ['desk-1', owner1])).rows[0].data;
    const claim2 = (await db.query('SELECT public.remote_card_claim($1,$2) data', ['desk-1', owner2])).rows[0].data;
    assert.equal(claim1.id, reqId);
    assert.equal(claim2, null);

    // Wrong owner cannot finish
    await assert.rejects(
      db.query('SELECT public.remote_card_finish($1,$2,$3,$4,$5)', [
        reqId,
        owner2,
        JSON.stringify(normalized),
        null,
        90,
      ]),
      /REQUEST_STATE_CHANGED/
    );

    // Valid owner finishes with clamped TTL
    await db.query('SELECT public.remote_card_finish($1,$2,$3,$4,$5)', [
      reqId,
      owner1,
      JSON.stringify(normalized),
      null,
      300,
    ]);
    const doneReq = (await db.query('SELECT * FROM public.remote_card_requests WHERE id=$1', [reqId])).rows[0];
    assert.equal(doneReq.state, 'ready');
    assert.equal(doneReq.card_data.cid, VALID_CID_1);

    // Push latest & increment seq, then clear
    const seq1 = Number(
      (
        await db.query('SELECT public.remote_card_push_latest($1,$2,$3,$4,$5) seq', [
          'desk-1',
          'จุดลงทะเบียน 1',
          'Reader 1',
          JSON.stringify(normalized),
          90,
        ])
      ).rows[0].seq
    );
    assert.equal(seq1, 1);

    const seq2 = Number(
      (
        await db.query('SELECT public.remote_card_push_latest($1,$2,$3,$4,$5) seq', [
          'desk-1',
          'จุดลงทะเบียน 1',
          'Reader 1',
          null,
          90,
        ])
      ).rows[0].seq
    );
    assert.equal(seq2, 1);
    const cleared = (await db.query('SELECT latest_card FROM public.remote_card_stations WHERE id=$1', ['desk-1'])).rows[0];
    assert.equal(cleared.latest_card, null);

    // Expiry wipes card_data and latest_card on heartbeat
    await db.query('SELECT public.remote_card_push_latest($1,$2,$3,$4,$5)', [
      'desk-1',
      'จุดลงทะเบียน 1',
      'Reader 1',
      JSON.stringify(normalized),
      60,
    ]);
    await db.exec("UPDATE public.remote_card_stations SET latest_card_expires_at = now() - interval '5 seconds'");
    await db.exec("UPDATE public.remote_card_requests SET expires_at = now() - interval '5 seconds'");
    await db.query('SELECT public.remote_card_station_heartbeat($1,$2,$3,$4)', [
      'desk-1',
      'จุดลงทะเบียน 1',
      'Reader 1',
      true,
    ]);
    const afterExpSt = (await db.query('SELECT latest_card FROM public.remote_card_stations WHERE id=$1', ['desk-1'])).rows[0];
    const afterExpReq = (await db.query('SELECT state,card_data FROM public.remote_card_requests WHERE id=$1', [reqId])).rows[0];
    assert.equal(afterExpSt.latest_card, null);
    assert.equal(afterExpReq.state, 'failed');
    assert.equal(afterExpReq.card_data, null);

    // anon role must have zero access
    await db.exec('SET ROLE anon');
    await assert.rejects(db.exec('SELECT * FROM public.remote_card_stations'), /permission denied/);
    await assert.rejects(db.exec('SELECT * FROM public.remote_card_requests'), /permission denied/);
    await assert.rejects(
      db.query('SELECT public.remote_card_claim($1,$2)', ['desk-1', owner1]),
      /permission denied/
    );
    await db.exec('RESET ROLE');
  } finally {
    await db.close();
  }

  // 3. Bridge worker tests (config guards, parsing, on-demand + auto-push + no PII log leak)
  const worker = require('../scripts/remote-card-station.cjs');
  const fakeServiceKey = 'sb_secret_' + 'x'.repeat(28);
  assert.throws(
    () =>
      worker.validateStationConfig({
        supabaseUrl: 'http://example.com',
        serviceKey: fakeServiceKey,
        stationId: 'desk-1',
      }),
    /HTTPS_SUPABASE_URL_REQUIRED/
  );
  assert.throws(
    () =>
      worker.validateStationConfig({
        supabaseUrl: 'https://example.supabase.co',
        serviceKey: fakeServiceKey,
        stationId: 'desk-1',
        agentUrl: 'http://192.168.1.50:8444',
      }),
    /AGENT_URL_MUST_BE_LOOPBACK/
  );
  const validCfg = worker.validateStationConfig({
    supabaseUrl: 'https://example.supabase.co',
    serviceKey: fakeServiceKey,
    stationId: 'desk-1',
    label: 'จุด 1',
    agentUrl: 'http://127.0.0.1:8444',
    ttlSeconds: 90,
  });
  assert.equal(validCfg.ttlSeconds, 90);

  const parsedCard = worker.parseEformCardData({
    rsCode: 'Y',
    pid: VALID_CID_1,
    titleTh: 'นาง',
    firstnameTh: 'สมใจ',
    lastnameTh: 'ทดสอบ',
    birthDate: '25300512',
  });
  assert.equal(parsedCard.ok, true);
  assert.equal(parsedCard.card.birth_year, '2530');

  const logs = [];
  const fakeLogger = { log: (m) => logs.push(String(m)) };
  const calls = [];
  let cardNow = { rsCode: 'Y', pid: VALID_CID_1, titleTh: 'นาย', firstnameTh: 'ก', lastnameTh: 'ข', birthDate: '25350102' };
  let pendingJob = { id: '44444444-4444-4444-8444-444444444444', station_id: 'desk-1' };
  let seqCounter = 0;

  const fakeClient = {
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'remote_card_claim') {
        const j = pendingJob;
        pendingJob = null;
        return { data: j, error: null };
      }
      if (name === 'remote_card_push_latest') {
        if (args.p_card_data) seqCounter += 1;
        return { data: seqCounter, error: null };
      }
      return { data: null, error: null };
    },
  };
  const fakeFetch = async (url) => ({
    ok: true,
    async json() {
      if (url.includes('/getChannelList')) return [{ name: 'ACS Reader 0' }];
      return cardNow;
    },
  });

  const workerState = {};
  // Pass 1: handles on-demand request
  const r1 = await worker.stationPass({
    client: fakeClient,
    stationId: 'desk-1',
    label: 'จุด 1',
    agentUrl: 'http://127.0.0.1:8444',
    ttlSeconds: 90,
    autoPush: true,
    state: workerState,
    fetchImpl: fakeFetch,
    nowMs: 1000,
    logger: fakeLogger,
  });
  assert.equal(r1.heartbeatSent, true);
  assert.equal(r1.claimedRequest, true);
  assert.equal(r1.finishedState, 'ready');

  // Pass 2: same card already seen -> does not re-push
  const r2 = await worker.stationPass({
    client: fakeClient,
    stationId: 'desk-1',
    label: 'จุด 1',
    agentUrl: 'http://127.0.0.1:8444',
    ttlSeconds: 90,
    autoPush: true,
    state: workerState,
    fetchImpl: fakeFetch,
    nowMs: 2500,
    logger: fakeLogger,
  });
  assert.equal(r2.autoPushed, false);

  // Pass 3: new card inserted -> auto-pushes
  cardNow = { rsCode: 'Y', pid: VALID_CID_2, titleTh: 'นาง', firstnameTh: 'ค', lastnameTh: 'ง', birthDate: '25360203' };
  const r3 = await worker.stationPass({
    client: fakeClient,
    stationId: 'desk-1',
    label: 'จุด 1',
    agentUrl: 'http://127.0.0.1:8444',
    ttlSeconds: 90,
    autoPush: true,
    state: workerState,
    fetchImpl: fakeFetch,
    nowMs: 4000,
    logger: fakeLogger,
  });
  assert.equal(r3.autoPushed, true);

  // Pass 4: card removed -> clears latest
  cardNow = { rsCode: 'N' };
  const r4 = await worker.stationPass({
    client: fakeClient,
    stationId: 'desk-1',
    label: 'จุด 1',
    agentUrl: 'http://127.0.0.1:8444',
    ttlSeconds: 90,
    autoPush: true,
    state: workerState,
    fetchImpl: fakeFetch,
    nowMs: 5500,
    logger: fakeLogger,
  });
  assert.equal(r4.autoCleared, true);

  // Ensure zero CID leakage in logs
  const combinedLogs = logs.join('\n');
  assert.ok(!combinedLogs.includes(VALID_CID_1), 'logs must not leak CID 1');
  assert.ok(!combinedLogs.includes(VALID_CID_2), 'logs must not leak CID 2');

  // 3b. NHSO SmartCard Agent (127.0.0.1:8189) fallback & sticky backend tests
  assert.throws(
    () =>
      worker.validateStationConfig({
        supabaseUrl: 'https://example.supabase.co',
        serviceKey: fakeServiceKey,
        stationId: 'desk-1',
        agentUrl: 'http://127.0.0.1:8444',
        nhsoAgentUrl: 'http://192.168.1.99:8189',
      }),
    /NHSO_AGENT_URL_MUST_BE_LOOPBACK/
  );
  const nhsoDisabledCfg = worker.validateStationConfig({
    supabaseUrl: 'https://example.supabase.co',
    serviceKey: fakeServiceKey,
    stationId: 'desk-1',
    nhsoAgentUrl: 'none',
  });
  assert.equal(nhsoDisabledCfg.nhsoAgentUrl, '');

  const parsedNhsoThai = worker.parseNhsoCardData({
    pid: VALID_CID_1,
    titleName: 'นาย',
    fname: 'ทดสอบ',
    lname: 'เอ็นเอชเอสโอ',
    birthDate: '25360405',
  });
  assert.equal(parsedNhsoThai.ok, true);
  assert.equal(parsedNhsoThai.card.title, 'นาย');
  assert.equal(parsedNhsoThai.card.birth_year, '2536');

  const parsedNhsoCode = worker.parseNhsoCardData({
    pid: VALID_CID_2,
    titleName: '003',
    fname: 'สมชาย',
    lname: 'ใจดี',
    birthDate: '25300512',
  });
  assert.equal(parsedNhsoCode.ok, true);
  assert.equal(parsedNhsoCode.card.title, 'นาย');
  assert.equal(worker.parseNhsoCardData({ titleName: '003' }).code, 'NO_CARD_OR_READ_FAILED');
  assert.equal(worker.parseNhsoCardData({ pid: INVALID_CID, fname: 'X' }).code, 'INVALID_CID');

  const nhsoLogs = [];
  const nhsoLogger = { log: (m) => nhsoLogs.push(String(m)) };
  const nhsoCalls = [];
  const fetchUrls = [];
  let nhsoPresent = true;
  let nhsoJob = { id: '55555555-5555-4555-8555-555555555555', station_id: 'desk-1' };
  let nhsoSeq = 0;

  const nhsoFakeClient = {
    async rpc(name, args) {
      nhsoCalls.push({ name, args });
      if (name === 'remote_card_claim') {
        const j = nhsoJob;
        nhsoJob = null;
        return { data: j, error: null };
      }
      if (name === 'remote_card_push_latest') {
        if (args.p_card_data) nhsoSeq += 1;
        return { data: nhsoSeq, error: null };
      }
      return { data: null, error: null };
    },
  };
  const nhsoFakeFetch = async (url) => {
    fetchUrls.push(String(url));
    if (url.includes(':8444/getChannelList')) {
      return { ok: false, status: 500, async json() { return { status: 500 }; } };
    }
    if (url.includes(':8189/api/smartcard/terminals')) {
      return {
        ok: true,
        status: 200,
        async json() { return [{ terminalName: 'Feitian SCR301 0', isPresent: nhsoPresent }]; },
      };
    }
    if (url.includes(':8189/api/smartcard/read-card-only')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            pid: VALID_CID_1,
            titleName: '003',
            fname: 'ทดสอบ',
            lname: 'สำรอง',
            birthDate: '25360405',
          };
        },
      };
    }
    throw new Error(`UNEXPECTED_URL:${url}`);
  };

  const nhsoState = {};
  const n1 = await worker.stationPass({
    client: nhsoFakeClient,
    stationId: 'desk-1',
    label: 'จุด 1',
    agentUrl: 'http://127.0.0.1:8444',
    nhsoAgentUrl: 'http://127.0.0.1:8189',
    ttlSeconds: 90,
    autoPush: true,
    state: nhsoState,
    fetchImpl: nhsoFakeFetch,
    nowMs: 1000,
    logger: nhsoLogger,
  });
  assert.equal(n1.readerReady, true);
  assert.equal(n1.backend, 'nhso');
  assert.equal(n1.readerName, 'Feitian SCR301 0');
  assert.equal(n1.finishedState, 'ready');
  assert.equal(nhsoState.preferredBackend, 'nhso');
  const hb1 = nhsoCalls.find((c) => c.name === 'remote_card_station_heartbeat');
  assert.equal(hb1.args.p_reader_ready, true);
  assert.equal(hb1.args.p_reader_name, 'Feitian SCR301 0');

  // Next pass with preferredBackend='nhso' must skip 8444 completely, and isPresent=false clears without read-card-only
  fetchUrls.length = 0;
  nhsoPresent = false;
  const n2 = await worker.stationPass({
    client: nhsoFakeClient,
    stationId: 'desk-1',
    label: 'จุด 1',
    agentUrl: 'http://127.0.0.1:8444',
    nhsoAgentUrl: 'http://127.0.0.1:8189',
    ttlSeconds: 90,
    autoPush: true,
    state: nhsoState,
    fetchImpl: nhsoFakeFetch,
    nowMs: 3000,
    logger: nhsoLogger,
  });
  assert.equal(n2.readerReady, true);
  assert.equal(n2.autoCleared, true);
  assert.ok(!fetchUrls.some((u) => u.includes(':8444')), 'sticky nhso backend must skip 8444');
  assert.ok(!fetchUrls.some((u) => u.includes('read-card-only')), 'isPresent=false must not call read-card-only');
  assert.ok(!nhsoLogs.join('\n').includes(VALID_CID_1), 'NHSO logs must not leak CID');

  // 4. Babel JSX/JS parse checks
  for (const rel of [
    'lib/remote-card-station.mjs',
    'lib/eform-card.mjs',
    'app/api/card-station/route.js',
    'components/CardReaderSourceBar.jsx',
    'components/CloseRightsReview.jsx',
    'app/screening/page.js',
    'app/page.js',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(rel), { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }

  console.log('PASS: remote card station helpers, PGlite migration & RLS, PC bridge worker, zero PII leaks, and Babel parse checks');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
