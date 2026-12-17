const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const { resolveCloseService } = require('../scripts/nhso-close-service-config.cjs');
const hepPreflight = require('../scripts/hosxp-hep-preflight.cjs');
const { writeHepAuth } = require('../scripts/hosxp-hep-auth-writeback.cjs');
const hepClose = require('../scripts/nhso-hep-close.cjs');
const closeServicesConfig = require('../config/nhso-close-services.json');

function cidWithCheck(prefix12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(prefix12[i]) * (13 - i);
  return prefix12 + String((11 - (sum % 11)) % 10);
}

const VALID_PID = cidWithCheck('110200130620');
const VALID_RECORDER = cidWithCheck('145990034410');

function makeCloseFakeDb({
  closeLedgerInstalled = true,
  importRows = [],
  ovstRow = null,
  labRows = [],
  feeRows = [],
  vnStatRow = null,
  authenRows = [{ maininscl: 'UCS' }],
  patientFallbackRows = [],
  visitPttypeRows = [{ auth_code: null }],
  closedCount = 0,
  closeLedgerRows = [],
} = {}) {
  let saved = {
    survey_hep_close_ledger: structuredClone(closeLedgerRows),
    visit_pttype: structuredClone(visitPttypeRows),
  };
  let current = structuredClone(saved);
  let locks = [];

  return {
    get state() {
      return saved;
    },
    get currentState() {
      return current;
    },
    async beginTransaction() {
      current = structuredClone(saved);
    },
    async commit() {
      saved = structuredClone(current);
    },
    async rollback() {
      current = structuredClone(saved);
    },
    async query(sql) {
      if (sql.startsWith('SET NAMES') || sql.startsWith('START TRANSACTION')) return [[]];
      throw new Error('UNHANDLED_QUERY ' + sql);
    },
    async execute(sql, args = []) {
      if (sql.startsWith('SELECT GET_LOCK')) {
        locks.push(args[0]);
        return [[{ ok: 1 }]];
      }
      if (sql.startsWith('SELECT RELEASE_LOCK')) return [[{ ok: 1 }]];

      if (sql.includes("table_name='survey_hep_close_ledger'")) {
        return [closeLedgerInstalled ? [{ table_name: 'survey_hep_close_ledger', engine: 'InnoDB' }] : []];
      }
      if (sql.includes("table_name IN ('visit_pttype','survey_hep_import_ledger','survey_hep_close_ledger')")) {
        return [[
          { ENGINE: 'InnoDB' },
          { ENGINE: 'InnoDB' },
          { ENGINE: 'InnoDB' },
        ]];
      }

      if (sql.startsWith('SELECT vn, person_id FROM survey_hep_import_ledger')) {
        const list = importRows.filter((r) => r.vn === args[0] && r.person_id === args[1]);
        return [list];
      }
      if (sql.startsWith('SELECT vn, person_id, virus_type')) {
        const list = importRows.filter((r) => r.vn === args[0] && r.person_id === args[1]);
        return [list];
      }

      if (sql.startsWith('SELECT o.vn, o.hn, o.vstdate')) {
        if (!ovstRow || ovstRow.vn !== args[0]) return [[]];
        const total = feeRows.reduce((s, f) => s + Number(f.sum_price || 0), 0);
        return [[{
          ...ovstRow,
          rights: visitPttypeRows.length,
          closed: closedCount,
          total,
        }]];
      }

      if (sql.startsWith('SELECT lab_items_code, lab_order_result FROM lab_order')) {
        return [labRows];
      }
      if (sql.startsWith('SELECT icode, qty, unitprice, sum_price FROM opitemrece')) {
        return [feeRows];
      }
      if (sql.startsWith('SELECT paid_money, uc_money, income FROM vn_stat')) {
        return [vnStatRow ? [vnStatRow] : []];
      }
      if (sql.startsWith('SELECT DISTINCT maininscl FROM nhso_authencode')) {
        return [authenRows];
      }
      if (sql.startsWith('SELECT DISTINCT COALESCE')) {
        return [patientFallbackRows];
      }

      if (sql.startsWith('SELECT auth_code FROM visit_pttype WHERE vn=?')) {
        return [current.visit_pttype];
      }
      if (sql.startsWith('UPDATE visit_pttype SET auth_code=?')) {
        let updated = 0;
        for (const r of current.visit_pttype) {
          if (r.auth_code === null || r.auth_code === '') {
            r.auth_code = args[0];
            updated += 1;
          }
        }
        return [{ affectedRows: updated }];
      }

      if (sql.startsWith('SELECT id, transaction_id, request_hash')) {
        const found = current.survey_hep_close_ledger.filter(
          (r) =>
            r.intent_id === args[0] ||
            (r.zone === args[1] && r.hcode === args[2] && r.vn === args[3] && r.service_code === args[4])
        );
        return [found];
      }
      if (sql.startsWith('INSERT INTO survey_hep_close_ledger')) {
        current.survey_hep_close_ledger.push({
          id: args[0],
          intent_id: args[1],
          person_id: args[2],
          zone: args[3],
          hcode: args[4],
          vn: args[5],
          service_code: args[6],
          request_hash: args[7],
          transaction_id: args[8],
          owner_id: args[9],
          state: args[10],
          total_amount: args[11],
          seq: args[12],
          authen_code: args[13],
          created_at: args[14],
          updated_at: args[15],
        });
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith('UPDATE survey_hep_close_ledger SET state=?, seq=?')) {
        let affected = 0;
        for (const r of current.survey_hep_close_ledger) {
          if (r.id === args[4] && r.owner_id === args[5]) {
            r.state = args[0];
            r.seq = args[1];
            r.authen_code = args[2];
            r.updated_at = args[3];
            affected += 1;
          }
        }
        saved = structuredClone(current);
        return [{ affectedRows: affected }];
      }
      if (sql.startsWith("UPDATE survey_hep_close_ledger SET state='written'")) {
        let affected = 0;
        for (const r of current.survey_hep_close_ledger) {
          if (r.id === args[1] && ['confirmed', 'written'].includes(r.state)) {
            r.state = 'written';
            r.updated_at = args[0];
            affected += 1;
          }
        }
        return [{ affectedRows: affected }];
      }
      if (sql.startsWith("SELECT id, intent_id, person_id, zone, hcode, vn, service_code, total_amount, seq, authen_code FROM survey_hep_close_ledger WHERE state='confirmed'")) {
        return [saved.survey_hep_close_ledger.filter((r) => r.state === 'confirmed' && r.authen_code)];
      }

      throw new Error('UNHANDLED_SQL ' + sql);
    },
  };
}

function makeFakeSupabase({ intentLogs = [], syncLogs = [], insertedLogs = [] } = {}) {
  return {
    from(table) {
      const filters = {};
      const builder = {
        select() { return builder; },
        eq(col, val) { filters[col] = val; return builder; },
        order() { return builder; },
        limit() { return builder; },
        async insert(rows) {
          insertedLogs.push(...rows);
          return { data: rows, error: null };
        },
        then(resolve) {
          if (table === 'activity_logs') {
            if (filters.action === 'HEP_CLOSE_INTENT') return resolve({ data: intentLogs, error: null });
            if (filters.action === 'HEP_HOSXP_SYNC') return resolve({ data: syncLogs, error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return builder;
    },
  };
}

async function run() {
  // 1. Syntax & Babel checks
  for (const rel of [
    'scripts/hosxp-hep-preflight.cjs',
    'scripts/hosxp-hep-auth-writeback.cjs',
    'scripts/nhso-hep-close.cjs',
    'scripts/hosxp-fit-auto.cjs',
  ]) {
    execFileSync(process.execPath, ['--check', path.join(root, rel)]);
  }
  for (const rel of [
    'lib/close-rights-prices.mjs',
    'lib/hep-screening-hosxp.mjs',
    'lib/hep-screening-server.mjs',
    'app/api/hep-screening/route.js',
    'app/api/close-rights/readiness/route.js',
    'app/api/close-rights/request/route.js',
    'components/CloseRightsReview.jsx',
    'components/HepScreeningHosxpQueue.jsx',
  ]) {
    babel.parseSync(read(rel), {
      filename: rel,
      presets: ['next/babel'],
      sourceType: 'module',
    });
  }

  // Verify FIT readiness query uses existing columns (payload instead of non-existent lab_result column)
  const readinessSrc = read('app/api/close-rights/readiness/route.js');
  assert(
    readinessSrc.includes("select('id,state,payload,prepared_at')"),
    'readiness route must select payload from hosxp_fit_preparations'
  );
  assert(
    !readinessSrc.includes("select('id,state,lab_result,prepared_at')"),
    'readiness route must not select non-existent lab_result column'
  );

  // 2. Service config & price checks
  assert.equal(
    resolveCloseService(closeServicesConfig, {
      hcode: '05080',
      zone: 'production',
      screeningType: 'HEP',
    }),
    'PG0060001'
  );
  const priceMod = await import(pathToFileURL(path.join(root, 'lib/close-rights-prices.mjs')).href);
  assert.equal(priceMod.closeRightsPrice('FOBT').totalSatang, 6000);
  assert.equal(priceMod.closeRightsPrice('HEP').totalSatang, 10000);
  assert.equal(priceMod.hepCloseAmountSatang(1), 5000);
  assert.equal(priceMod.hepCloseAmountSatang(2), 10000);
  assert.equal(priceMod.hepCloseAmountSatang(0), null);

  // 3. SQL DDL clean check
  const closeSql = read('scripts/hosxp-hep-close-ledger.sql');
  assert(!closeSql.includes('--'), 'close ledger SQL must not contain --');
  assert(!closeSql.includes(';'), 'close ledger SQL must not contain ;');
  assert(closeSql.includes('UNIQUE KEY survey_hep_close_visit (zone, hcode, vn, service_code)'));
  assert(closeSql.includes('ENGINE=InnoDB'));

  // 4. Preflight verify() checks closeLedgerInstalled & readyToClose without breaking readyToWrite
  const baseCatalog = {
    department: [{ department: 'ฝ่ายส่งเสริมสุขภาพ' }],
    specialty: [{ name: 'อื่นๆ' }],
    doctor: [{ name: 'กฤตพล', active: 'Y' }],
    diagnosis: [{ code: 'Z115' }],
    pttype: [{ pttype: 'PP', isuse: 'Y', paidst: '02' }],
    servicePlaces: [{ pp_special_service_place_type_id: 1 }, { pp_special_service_place_type_id: 2 }],
    labs: [
      { lab_items_code: 10215, active_status: 'Y', icode: '3905559', possible_value: 'Negative\r\nPositive', lab_items_group_name: 'HEMATOLOGY' },
      { lab_items_code: 10216, active_status: 'Y', icode: '3905560', possible_value: 'Negative\r\nPositive', lab_items_group_name: 'HEMATOLOGY' },
    ],
    fees: [
      { icode: '3905559', istatus: 'Y', price: 50, income: '07', paidst: '02', billcode: '36318', nhso_adp_type_id: 15, nhso_adp_code: '36318' },
      { icode: '3905560', istatus: 'Y', price: 50, income: '07', paidst: '02', billcode: '351425', nhso_adp_type_id: 15, nhso_adp_code: '351425' },
    ],
    ppTypes: [
      { pp_special_code: '1B0100', is_active: 'Y' },
      { pp_special_code: '1B0101', is_active: 'Y' },
      { pp_special_code: '1B0110', is_active: 'Y' },
      { pp_special_code: '1B0111', is_active: 'Y' },
    ],
    serials: hepPreflight.REQUIRED_SERIALS.map((name) => ({ name, serial_no: 100 })),
    engines: [
      ...hepPreflight.REQUIRED_TABLES.map((t) => ({ table_name: t, engine: 'InnoDB' })),
      { table_name: 'survey_hep_import_ledger', engine: 'InnoDB' },
    ],
  };
  const noClose = hepPreflight.verify(baseCatalog);
  assert.equal(noClose.readyToWrite, true);
  assert.equal(noClose.closeLedgerInstalled, false);
  assert.equal(noClose.readyToClose, false);

  const withClose = hepPreflight.verify({
    ...baseCatalog,
    engines: [...baseCatalog.engines, { table_name: 'survey_hep_close_ledger', engine: 'InnoDB' }],
  });
  assert.equal(withClose.closeLedgerInstalled, true);
  assert.equal(withClose.readyToClose, true);

  // 5. writeHepAuth tests
  const today = hepClose.bangkokDate();
  const baseImportRows = [
    { vn: '691217100510', person_id: '0009001', virus_type: 'HBV', lab_order_number: 2001, lab_result: 'Negative', fee_code: '3905559', screen_date: today },
    { vn: '691217100510', person_id: '0009001', virus_type: 'HCV', lab_order_number: 2001, lab_result: 'Positive', fee_code: '3905560', screen_date: today },
  ];
  const sampleClosure = {
    id: 'closure-1',
    state: 'confirmed',
    zone: 'production',
    hcode: '05080',
    visit_number: '691217100510',
    seq: '991122',
    authen_code: 'PP99887766',
  };
  await assert.rejects(() => writeHepAuth(makeCloseFakeDb(), { closure: sampleClosure, personId: '0009001', hcode: '05080' }), /AUTH_WRITEBACK_LIVE_DISABLED/);
  await assert.rejects(() => writeHepAuth(makeCloseFakeDb(), { closure: { ...sampleClosure, state: 'reserved' }, personId: '0009001', hcode: '05080', allowProduction: true }), /CONFIRMED_CLOSURE_REQUIRED/);

  {
    const db = makeCloseFakeDb({
      importRows: baseImportRows,
      closeLedgerRows: [{ id: 'closure-1', intent_id: 'intent-1', person_id: '0009001', zone: 'production', hcode: '05080', vn: '691217100510', service_code: 'PG0060001', state: 'confirmed', total_amount: 100, seq: '991122', authen_code: 'PP99887766' }],
    });
    const w1 = await writeHepAuth(db, { closure: sampleClosure, personId: '0009001', hcode: '05080', allowProduction: true });
    assert.equal(w1.status, 'written');
    assert.equal(w1.replayed, false);
    assert.equal(db.state.visit_pttype[0].auth_code, 'PP99887766');
    assert.equal(db.state.survey_hep_close_ledger[0].state, 'written');

    const w2 = await writeHepAuth(db, { closure: sampleClosure, personId: '0009001', hcode: '05080', allowProduction: true });
    assert.equal(w2.replayed, true);

    await assert.rejects(
      () => writeHepAuth(db, { closure: { ...sampleClosure, authen_code: 'DIFFERENT' }, personId: '0009001', hcode: '05080', allowProduction: true }),
      /EXISTING_AUTH_CODE_CONFLICT/
    );
  }

  // 6. loadHepCloseInput + processHepCloseIntent + reconcile tests
  const baseIntent = {
    intentId: '00000000-0000-4000-8000-000000000123',
    personId: '0009001',
    vn: '691217100510',
    screenDate: today,
    cardCid: VALID_PID,
    actorId: 'actor-1',
    state: 'pending',
  };
  const cfgObj = {
    hcode: '05080',
    token: 'tok-fixture',
    department: { code: '048', name: 'ฝ่ายส่งเสริมสุขภาพ' },
    sourceId: 'HOSxP_PCU_05080',
    recorders: { 'actor-1': VALID_RECORDER },
  };
  const fixedNow = Date.parse(`${today}T10:30:00+07:00`);

  // Dual (100 THB)
  {
    const db = makeCloseFakeDb({
      importRows: baseImportRows,
      ovstRow: { vn: '691217100510', hn: '0009001', vstdate: today, vsttime: '10:05:10', pttype: 'PP', cid: VALID_PID },
      labRows: [
        { lab_items_code: 10215, lab_order_result: 'Negative' },
        { lab_items_code: 10216, lab_order_result: 'Positive' },
      ],
      feeRows: [
        { icode: '3905559', qty: 1, unitprice: 50, sum_price: 50 },
        { icode: '3905560', qty: 1, unitprice: 50, sum_price: 50 },
      ],
      vnStatRow: { paid_money: 0, uc_money: 100, income: 100 },
    });
    const loaded = await hepClose.loadHepCloseInput({ db, intent: baseIntent, config: cfgObj, now: fixedNow });
    assert.equal(loaded.totalAmount, 100);
    assert.equal(loaded.input.claimServiceCode, 'PG0060001');
    assert.equal(loaded.input.privilegeAmount, 100);
  }

  // Single HBV (50 THB) with fallback from patient pttype.hipdata_code='LGO' when authenRows is empty
  {
    const db = makeCloseFakeDb({
      importRows: [baseImportRows[0]],
      ovstRow: { vn: '691217100510', hn: '0009001', vstdate: today, vsttime: '10:05:10', pttype: 'PP', cid: VALID_PID },
      labRows: [{ lab_items_code: 10215, lab_order_result: 'Negative' }],
      feeRows: [{ icode: '3905559', qty: 1, unitprice: 50, sum_price: 50 }],
      vnStatRow: { paid_money: 0, uc_money: 50, income: 50 },
      authenRows: [],
      patientFallbackRows: [{ maininscl: 'LGO' }],
    });
    const loaded = await hepClose.loadHepCloseInput({
      db,
      intent: baseIntent,
      config: cfgObj,
      now: fixedNow,
      allowPatientEntitlementFallback: true,
    });
    assert.equal(loaded.totalAmount, 50);
    assert.equal(loaded.input.mainInsclCode, 'LGO');
  }

  // Validation error gates
  await assert.rejects(
    () =>
      hepClose.loadHepCloseInput({
        db: makeCloseFakeDb({
          importRows: [baseImportRows[0]],
          ovstRow: { vn: '691217100510', hn: '0009001', vstdate: today, vsttime: '10:05:10', pttype: 'PP', cid: VALID_PID },
          labRows: [{ lab_items_code: 10215, lab_order_result: 'Negative' }],
          feeRows: [{ icode: '3905559', qty: 1, unitprice: 50, sum_price: 50 }],
          vnStatRow: { paid_money: 0, uc_money: 60, income: 50 },
        }),
        intent: baseIntent,
        config: cfgObj,
        now: fixedNow,
      }),
    /LIVE_AMOUNT_SPLIT_MISMATCH/
  );
  await assert.rejects(
    () =>
      hepClose.loadHepCloseInput({
        db: makeCloseFakeDb({
          importRows: [baseImportRows[0]],
          ovstRow: { vn: '691217100510', hn: '0009001', vstdate: today, vsttime: '10:05:10', pttype: 'PP', cid: VALID_PID },
          labRows: [{ lab_items_code: 10215, lab_order_result: 'Negative' }],
          feeRows: [{ icode: '3905559', qty: 1, unitprice: 50, sum_price: 50 }],
          vnStatRow: { paid_money: 0, uc_money: 50, income: 50 },
          closedCount: 1,
        }),
        intent: baseIntent,
        config: cfgObj,
        now: fixedNow,
      }),
    /LIVE_VISIT_MISMATCH_OR_ALREADY_CLOSED/
  );
  await assert.rejects(
    () =>
      hepClose.loadHepCloseInput({
        db: makeCloseFakeDb({
          importRows: [baseImportRows[0]],
          ovstRow: { vn: '691217100510', hn: '0009001', vstdate: today, vsttime: '10:05:10', pttype: 'PP', cid: VALID_PID },
          labRows: [{ lab_items_code: 10215, lab_order_result: 'Negative' }],
          feeRows: [{ icode: '3905559', qty: 1, unitprice: 50, sum_price: 50 }],
          vnStatRow: { paid_money: 0, uc_money: 50, income: 50 },
          authenRows: [{ maininscl: 'PP' }],
        }),
        intent: baseIntent,
        config: cfgObj,
        now: fixedNow,
      }),
    /SAME_DAY_ENTITLEMENT_REQUIRED/
  );

  // SendProduction + Ledger single-shot guarantee + outcome_unknown
  {
    let fetchCalls = 0;
    const savedReceipts = [];
    const receipts = { save: async (r) => { savedReceipts.push(r); } };
    const db = makeCloseFakeDb({
      importRows: baseImportRows,
      ovstRow: { vn: '691217100510', hn: '0009001', vstdate: today, vsttime: '10:05:10', pttype: 'PP', cid: VALID_PID },
      labRows: [
        { lab_items_code: 10215, lab_order_result: 'Negative' },
        { lab_items_code: 10216, lab_order_result: 'Positive' },
      ],
      feeRows: [
        { icode: '3905559', qty: 1, unitprice: 50, sum_price: 50 },
        { icode: '3905560', qty: 1, unitprice: 50, sum_price: 50 },
      ],
      vnStatRow: { paid_money: 0, uc_money: 100, income: 100 },
    });
    const res1 = await hepClose.processHepCloseIntent({
      client: {},
      db,
      intent: baseIntent,
      config: { hcode: '05080', token: 'tok', department: { code: '048', name: 'ส่งเสริม' }, sourceId: 'HOSxP' },
      receipts,
      enabled: true,
      now: fixedNow,
      resolveRecorderFn: async () => VALID_RECORDER,
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response(JSON.stringify({ seq: '777888', authenCode: 'PP777888' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    assert.equal(res1.status, 'confirmed');
    assert.equal(fetchCalls, 1);
    assert.equal(savedReceipts.length, 1);
    assert.equal(db.state.survey_hep_close_ledger[0].authen_code, 'PP777888');

    // Second attempt for same visit must NOT hit NHSO again!
    const res2 = await hepClose.processHepCloseIntent({
      client: {},
      db,
      intent: baseIntent,
      config: { hcode: '05080', token: 'tok', department: { code: '048', name: 'ส่งเสริม' }, sourceId: 'HOSxP' },
      receipts,
      enabled: true,
      now: fixedNow,
      resolveRecorderFn: async () => VALID_RECORDER,
      fetchImpl: async () => {
        fetchCalls += 1;
        throw new Error('SHOULD_NOT_CALL_FETCH');
      },
    });
    assert.equal(res2.status, 'already_reserved');
    assert.equal(fetchCalls, 1);
  }

  // Network error -> outcome_unknown, never retried automatically
  {
    const db = makeCloseFakeDb({
      importRows: [baseImportRows[0]],
      ovstRow: { vn: '691217100510', hn: '0009001', vstdate: today, vsttime: '10:05:10', pttype: 'PP', cid: VALID_PID },
      labRows: [{ lab_items_code: 10215, lab_order_result: 'Negative' }],
      feeRows: [{ icode: '3905559', qty: 1, unitprice: 50, sum_price: 50 }],
      vnStatRow: { paid_money: 0, uc_money: 50, income: 50 },
    });
    const res = await hepClose.processHepCloseIntent({
      client: {},
      db,
      intent: baseIntent,
      config: { hcode: '05080', token: 'tok', department: { code: '048', name: 'ส่งเสริม' }, sourceId: 'HOSxP' },
      receipts: { save: async () => {} },
      enabled: true,
      now: fixedNow,
      resolveRecorderFn: async () => VALID_RECORDER,
      fetchImpl: async () => {
        throw new Error('NETWORK_TIMEOUT');
      },
    });
    assert.equal(res.status, 'outcome_unknown');
    assert.equal(db.state.survey_hep_close_ledger[0].state, 'outcome_unknown');
  }

  // Reconcile blocked cleanly if close ledger not installed
  {
    const blocked = await hepClose.reconcile({
      source: makeFakeSupabase(),
      db: makeCloseFakeDb({ closeLedgerInstalled: false }),
      config: { NHSO_HCODE: '05080' },
    });
    assert.equal(blocked.hep_close_blocked, 'CLOSE_LEDGER_NOT_INSTALLED');
  }

  // Reconcile Phase A + Phase B end-to-end
  {
    const logsOut = [];
    const db = makeCloseFakeDb({
      importRows: baseImportRows,
      ovstRow: { vn: '691217100510', hn: '0009001', vstdate: today, vsttime: '10:05:10', pttype: 'PP', cid: VALID_PID },
      labRows: [
        { lab_items_code: 10215, lab_order_result: 'Negative' },
        { lab_items_code: 10216, lab_order_result: 'Positive' },
      ],
      feeRows: [
        { icode: '3905559', qty: 1, unitprice: 50, sum_price: 50 },
        { icode: '3905560', qty: 1, unitprice: 50, sum_price: 50 },
      ],
      vnStatRow: { paid_money: 0, uc_money: 100, income: 100 },
    });
    const source = makeFakeSupabase({
      intentLogs: [{ id: 1, target_id: '0009001', created_at: new Date(fixedNow).toISOString(), details: JSON.stringify(baseIntent) }],
      syncLogs: [{ id: 2, target_id: '0009001', created_at: new Date(fixedNow).toISOString(), details: JSON.stringify({ status: 'synced', hosxpVn: '691217100510', writtenViruses: ['HBV', 'HCV'], totalFee: 100 }) }],
      insertedLogs: logsOut,
    });
    const r = await hepClose.reconcile({
      source,
      db,
      config: { NHSO_HCODE: '05080', NHSO_CLOSE_LIVE_ENABLED: 'true', NHSO_CLOSE_TOKEN: 'tok-live', NHSO_SOURCE_ID: 'HOSxP' },
      receipts: { save: async () => {} },
      now: () => fixedNow,
      resolveRecorderFn: async () => VALID_RECORDER,
      fetchImpl: async () =>
        new Response(JSON.stringify({ seq: '123456', authenCode: 'PP123456' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });
    assert.equal(r.hep_close_sent, 1);
    assert.equal(r.hep_close_written, 1);
    assert.equal(r.hep_close_observed, 0);
    assert.equal(db.state.visit_pttype[0].auth_code, 'PP123456');
    assert.equal(logsOut.length, 2);
    assert.equal(JSON.parse(logsOut[1].details).state, 'written');
    assert.equal(JSON.parse(logsOut[1].details).authenCode, 'PP123456');
  }

  // Reconcile Phase C: observe manual HOSxP GUI close
  {
    const logsOut = [];
    const db = makeCloseFakeDb({
      visitPttypeRows: [{ auth_code: 'PPGUI999' }],
    });
    const source = makeFakeSupabase({
      syncLogs: [{ id: 9, target_id: '0009002', created_at: new Date(fixedNow).toISOString(), details: JSON.stringify({ status: 'synced', hosxpVn: '691217111111', writtenViruses: ['HBV'], totalFee: 50, importedAt: `${today} 11:11:11` }) }],
      insertedLogs: logsOut,
    });
    const r = await hepClose.reconcile({
      source,
      db,
      config: { NHSO_HCODE: '05080', NHSO_CLOSE_LIVE_ENABLED: 'false' },
      now: () => fixedNow,
    });
    assert.equal(r.hep_close_observed, 1);
    const det = JSON.parse(logsOut[0].details);
    assert.equal(det.state, 'manual_hosxp');
    assert.equal(det.authenCode, 'PPGUI999');
  }

  // Reconcile closeLimit bounding test (4 pending intents: closeLimit=2 sends 2; default 10 sends remaining)
  {
    const logsOut = [];
    const multiLogs = [1, 2, 3, 4].map((n) => ({
      id: 100 + n,
      target_id: `000900${n}`,
      created_at: new Date(fixedNow).toISOString(),
      details: JSON.stringify({
        intentId: `00000000-0000-4000-8000-00000000020${n}`,
        personId: `000900${n}`,
        vn: `69121710051${n}`,
        screenDate: today,
        cardCid: VALID_PID,
        actorId: 'actor-1',
        state: 'pending',
      }),
    }));
    let sentCount = 0;
    const db = makeCloseFakeDb({ closeLedgerInstalled: true });
    const origExec = db.execute.bind(db);
    db.execute = async (sql, args = []) => {
      if (sql.startsWith('SELECT vn, person_id') && args[1]) {
        return [[{ vn: args[0], person_id: args[1], virus_type: 'HBV', lab_order_number: 2001, lab_result: 'Negative', fee_code: '3905559', screen_date: today }]];
      }
      if (sql.startsWith('SELECT o.vn, o.hn, o.vstdate')) {
        return [[{ vn: args[0], hn: '0009001', vstdate: today, vsttime: '10:05:10', pttype: 'PP', cid: VALID_PID, rights: 1, closed: 0, total: 50 }]];
      }
      if (sql.startsWith('SELECT lab_items_code')) return [[{ lab_items_code: 10215, lab_order_result: 'Negative' }]];
      if (sql.startsWith('SELECT icode, qty')) return [[{ icode: '3905559', qty: 1, unitprice: 50, sum_price: 50 }]];
      if (sql.startsWith('SELECT paid_money')) return [[{ paid_money: 0, uc_money: 50, income: 50 }]];
      return origExec(sql, args);
    };
    const rBounded = await hepClose.reconcile({
      source: makeFakeSupabase({ intentLogs: multiLogs, insertedLogs: logsOut }),
      db,
      config: { NHSO_HCODE: '05080', NHSO_CLOSE_LIVE_ENABLED: 'true', NHSO_CLOSE_TOKEN: 'tok-live', NHSO_SOURCE_ID: 'HOSxP' },
      closeLimit: 2,
      receipts: { save: async () => {} },
      now: () => fixedNow,
      resolveRecorderFn: async () => VALID_RECORDER,
      fetchImpl: async () => {
        sentCount += 1;
        return new Response(JSON.stringify({ seq: String(900 + sentCount), authenCode: `PP90${sentCount}` }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    assert.equal(rBounded.hep_close_sent, 2);

    sentCount = 0;
    const rDefault10 = await hepClose.reconcile({
      source: makeFakeSupabase({ intentLogs: multiLogs, insertedLogs: [] }),
      db: { ...db, execute: db.execute, beginTransaction: db.beginTransaction, commit: db.commit, rollback: db.rollback },
      config: { NHSO_HCODE: '05080', NHSO_CLOSE_LIVE_ENABLED: 'true', NHSO_CLOSE_TOKEN: 'tok-live', NHSO_SOURCE_ID: 'HOSxP' },
      receipts: { save: async () => {} },
      now: () => fixedNow,
      resolveRecorderFn: async () => VALID_RECORDER,
      fetchImpl: async () => {
        sentCount += 1;
        return new Response(JSON.stringify({ seq: String(950 + sentCount), authenCode: `PP95${sentCount}` }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    assert.equal(rDefault10.hep_close_sent, 2); // remaining 2 of 4 since first 2 already reserved in ledger!
  }

  console.log('PASS: hosxp-hep-phase3');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
