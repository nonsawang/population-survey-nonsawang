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

const VALID_CID = makeValidCid('110070000001');
const WALKIN_CID = makeValidCid('110070000002');
const INVALID_CID = VALID_CID.slice(0, 12) + String((Number(VALID_CID[12]) + 1) % 10);

(async () => {
  // 1. PGlite migration, idempotency, atomic claim/finish, expiry, RLS
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE TABLE public.app_users(id uuid PRIMARY KEY);
      INSERT INTO public.app_users VALUES ('11111111-1111-4111-8111-111111111111');
    `);
    const sql = read('migrations/20261224_hosxp_lookup_requests.sql');
    assert.ok(!/^\s*BEGIN\s*;/im.test(sql), 'migration must not wrap in BEGIN;');
    await db.exec(sql);
    await db.exec(sql); // idempotent rerun

    const reqId = (
      await db.query(
        "INSERT INTO public.hosxp_lookup_requests(query_cid, actor_id, actor_username) VALUES ($1, '11111111-1111-4111-8111-111111111111', 'staff1') RETURNING id",
        [VALID_CID]
      )
    ).rows[0].id;

    const owner1 = '22222222-2222-4222-8222-222222222222';
    const owner2 = '33333333-3333-4333-8333-333333333333';

    const c1 = (await db.query('SELECT public.hosxp_lookup_claim($1) data', [owner1])).rows[0].data;
    const c2 = (await db.query('SELECT public.hosxp_lookup_claim($1) data', [owner2])).rows[0].data;
    assert.equal(c1.id, reqId);
    assert.equal(c1.query_cid, VALID_CID);
    assert.equal(c2, null);

    // Wrong owner rejected
    await assert.rejects(
      db.query('SELECT public.hosxp_lookup_finish($1,$2,$3,$4,$5)', [
        reqId,
        owner2,
        'found',
        JSON.stringify({ cid: VALID_CID }),
        null,
      ]),
      /LOOKUP_STATE_CHANGED/
    );

    // Valid owner finishes
    await db.query('SELECT public.hosxp_lookup_finish($1,$2,$3,$4,$5)', [
      reqId,
      owner1,
      'found',
      JSON.stringify({ cid: VALID_CID, fname: 'ทดสอบ' }),
      null,
    ]);
    const doneRow = (await db.query('SELECT state, result_data FROM public.hosxp_lookup_requests WHERE id=$1', [reqId])).rows[0];
    assert.equal(doneRow.state, 'found');
    assert.equal(doneRow.result_data.cid, VALID_CID);

    // Expiry wipes result_data
    await db.exec("UPDATE public.hosxp_lookup_requests SET expires_at = now() - interval '5 seconds'");
    await db.query('SELECT public.hosxp_lookup_claim($1)', [owner2]);
    const expiredRow = (await db.query('SELECT state, result_data FROM public.hosxp_lookup_requests WHERE id=$1', [reqId])).rows[0];
    assert.equal(expiredRow.state, 'expired');
    assert.equal(expiredRow.result_data, null);

    // anon denied
    await db.exec('SET ROLE anon');
    await assert.rejects(db.exec('SELECT * FROM public.hosxp_lookup_requests'), /permission denied/);
    await assert.rejects(db.query('SELECT public.hosxp_lookup_claim($1)', [owner1]), /permission denied/);
    await db.exec('RESET ROLE');
  } finally {
    await db.close();
  }

  // 2. Pure helpers (lib/hosxp-lookup.mjs)
  const helper = await import('../lib/hosxp-lookup.mjs');
  assert.equal(helper.isValidThaiCid(VALID_CID), true);
  assert.equal(helper.isValidThaiCid(INVALID_CID), false);
  assert.equal(helper.normalizeMoo('04'), '4');
  assert.equal(helper.normalizeMoo('หมู่ 14'), '14');
  assert.equal(helper.normalizeBirthDate('25360405'), '1993-04-05');

  const inAreaCand = helper.normalizeHosxpCandidate({
    source: 'person',
    cid: VALID_CID,
    hn: '0009999',
    hosxpPersonId: '555',
    title: 'นาย',
    fname: 'ทดสอบ',
    lname: 'ในเขต',
    birthDate: '1990-05-10',
    house: '99/1',
    moo: '04',
    houseRegistTypeId: '1',
    death: 'N',
  });
  assert.equal(inAreaCand.inArea, true);
  assert.equal(inAreaCand.moo, '4');
  assert.equal(inAreaCand.defaultResidencyType, '1');
  assert.ok(helper.formatTypeAreaLabel('1', 'person').includes('TypeArea 1'));

  const walkinCand = helper.normalizeHosxpCandidate({
    source: 'patient_only',
    cid: WALKIN_CID,
    hn: '0008888',
    title: 'นาง',
    fname: 'วอล์คอิน',
    lname: 'นอกเขต',
    birthDate: '1985-01-01',
    house: '12',
    moo: '9',
  });
  assert.equal(walkinCand.inArea, false);
  assert.equal(walkinCand.defaultResidencyType, '4');
  assert.ok(helper.formatTypeAreaLabel('', 'patient_only').includes('Walk-in'));

  const insertInArea = helper.buildPopulationInsertPayload(inAreaCand, {
    personId: '0009999',
    residencyType: '1',
    moo: '4',
    house: '99/1',
    vhv: 'อสม. ก',
  });
  assert.equal(insertInArea.person_id, '0009999');
  assert.equal(insertInArea.moo, '4');
  assert.equal(insertInArea.residency_type, '1');
  assert.equal(insertInArea.status, 'Active');
  assert.equal(insertInArea.vhv, 'อสม. ก');

  assert.throws(
    () =>
      helper.buildPopulationInsertPayload(inAreaCand, {
        personId: '0009999',
        residencyType: '1',
        moo: '99',
      }),
    /INVALID_MOO_FOR_IN_AREA/
  );

  // 3. LAN Worker tests (person, patient_only, not_found, tableMissing, zero PII logs)
  const worker = require('../scripts/hosxp-lookup-worker.cjs');
  const makeMockDb = (personRows, patientRows, byHnRows = []) => ({
    async query() { return [[]]; },
    async execute(sql) {
      if (sql.includes('FROM person p')) return [personRows];
      if (sql.includes('WHERE hn = ?')) return [byHnRows];
      if (sql.includes('FROM patient')) return [patientRows];
      return [[]];
    },
    async rollback() {},
    async end() {},
  });

  const foundPerson = await worker.lookupPersonInHosxp(
    makeMockDb(
      [{ person_id: 77, cid: VALID_CID, patient_hn: '0007777', pname: 'นาย', fname: 'เอ', lname: 'บี', sex: '1', birthdate: '1991-02-03', house_regist_type_id: 1, person_discharge_id: 9, death: 'N', pttype: '89', house_address: '10', village_moo: '03', village_name: 'บ้านทดสอบ' }],
      []
    ),
    VALID_CID
  );
  assert.equal(foundPerson.found, true);
  assert.equal(foundPerson.candidate.source, 'person');
  assert.equal(foundPerson.candidate.moo, '3');
  assert.equal(foundPerson.candidate.inArea, true);

  const foundWalkin = await worker.lookupPersonInHosxp(
    makeMockDb([], [{ hn: '0008888', cid: WALKIN_CID, pname: 'นาง', fname: 'ซี', lname: 'ดี', sex: '2', birthday: '1988-08-08', addrpart: '5', moopart: '10', type_area: '4', death: 'N', pttype: '89' }]),
    WALKIN_CID
  );
  assert.equal(foundWalkin.found, true);
  assert.equal(foundWalkin.candidate.source, 'patient_only');
  assert.equal(foundWalkin.candidate.inArea, false);

  const notFound = await worker.lookupPersonInHosxp(makeMockDb([], []), VALID_CID);
  assert.deepEqual(notFound, { found: false });

  const logs = [];
  const rpcCalls = [];
  const mockClient = {
    async rpc(name, args) {
      rpcCalls.push({ name, args });
      if (name === 'hosxp_lookup_claim') return { data: { id: 'job-1', query_cid: VALID_CID }, error: null };
      return { data: null, error: null };
    },
  };
  const passRes = await worker.processOneLookupPass({
    client: mockClient,
    dbFactory: async () =>
      makeMockDb(
        [{ person_id: 77, cid: VALID_CID, patient_hn: '0007777', pname: 'นาย', fname: 'เอ', lname: 'บี', sex: '1', birthdate: '1991-02-03', house_regist_type_id: 1, person_discharge_id: 9, death: 'N', house_address: '10', village_moo: '03' }],
        []
      ),
    logger: { log: (m) => logs.push(String(m)), error: (m) => logs.push(String(m)) },
  });
  assert.equal(passRes.processed, true);
  assert.equal(passRes.state, 'found');
  assert.ok(!logs.join('\n').includes(VALID_CID), 'worker logs must never leak CID');
  assert.ok(!logs.join('\n').includes('เอ'), 'worker logs must never leak patient name');

  const missingRes = await worker.processOneLookupPass({
    client: { async rpc() { return { data: null, error: { code: 'PGRST202', message: 'not found' } }; } },
    dbFactory: async () => { throw new Error('must not connect'); },
    logger: { log() {}, error() {} },
  });
  assert.deepEqual(missingRes, { processed: false, tableMissing: true });

  // 4. Babel JSX/JS parse checks
  for (const rel of [
    'lib/hosxp-lookup.mjs',
    'app/api/hosxp-lookup/route.js',
    'components/HosxpLookupModal.jsx',
    'app/screening/page.js',
    'app/dental/page.js',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(rel), { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }

  console.log('PASS: HOSxP on-demand lookup migration & RLS, pure helpers, read-only LAN worker, zero PII logs, and Babel parse checks');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
