const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const { resolveConfig } = require('../scripts/hosxp-thai-med-config.cjs');
const { verify } = require('../scripts/hosxp-thai-med-preflight.cjs');
const { writeThaiMedVisit, computeServiceStartTime } = require('../scripts/hosxp-thai-med-writer.cjs');
const { writeEnabled } = require('../scripts/hosxp-thai-med-import.cjs');
const { reconcile } = require('../scripts/hosxp-thai-med-auto.cjs');

function makeValidCid(prefix12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(prefix12[i]) * (13 - i);
  return `${prefix12}${(11 - (sum % 11)) % 10}`;
}

function makeMockDb(initial = {}) {
  const state = {
    serials: {
      ovst_diag_id: 727876,
      ovst_seq_id: 1944189,
      health_med_queue_id: 43785,
      health_med_service_id: 43742,
      health_med_service_operation_id: 109846,
      health_med_service_treatment_id: 100167,
      ...(initial.serials || {}),
    },
    persons: initial.persons || [],
    patients: initial.patients || [],
    pttypes: initial.pttypes || [{ pttype: '82', pcode: 'UC', paidst: '02', isuse: 'Y' }, { pttype: '89', pcode: 'UC', paidst: '02', isuse: 'Y' }],
    providers: [{ health_med_provider_id: 9 }, { health_med_provider_id: 6 }, { health_med_provider_id: 10 }],
    drugs: [
      { icode: '1660112', unitprice: 40, unitcost: 19.5, income: '03', drugusage: '0151' },
      { icode: '1800515', unitprice: 3.75, unitcost: 2.1, income: '03', drugusage: '0247' },
    ],
    ovsts: [],
    ovstSeqs: [],
    visitPttypes: [],
    opdscreens: [],
    ovstdiags: [],
    services: [],
    queues: [],
    treatments: [],
    operations: [],
    opitemreces: [],
    prescNeds: [],
    vnStats: [],
    ledger: [],
    snapshot: null,
  };

  function clone() {
    return JSON.parse(
      JSON.stringify({
        serials: state.serials,
        ovsts: state.ovsts,
        ovstSeqs: state.ovstSeqs,
        visitPttypes: state.visitPttypes,
        opdscreens: state.opdscreens,
        ovstdiags: state.ovstdiags,
        services: state.services,
        queues: state.queues,
        treatments: state.treatments,
        operations: state.operations,
        opitemreces: state.opitemreces,
        prescNeds: state.prescNeds,
        vnStats: state.vnStats,
        ledger: state.ledger,
      })
    );
  }

  function parseInsert(sql, params) {
    const m = sql.match(/INSERT INTO `([^`]+)` \(([^)]+)\) VALUES/i);
    assert.ok(m, `Unexpected INSERT SQL: ${sql}`);
    const table = m[1];
    const cols = m[2].split(',').map((c) => c.trim().replace(/^`|`$/g, ''));
    const row = {};
    cols.forEach((col, i) => { row[col] = params[i]; });
    return { table, row };
  }

  return {
    state,
    async beginTransaction() { state.snapshot = clone(); },
    async commit() { state.snapshot = null; },
    async rollback() { if (state.snapshot) { Object.assign(state, state.snapshot); state.snapshot = null; } },
    async query() { return [[]]; },
    async execute(sql, params = []) {
      const s = String(sql).trim();
      if (/^SELECT GET_LOCK/i.test(s)) return [[{ ok: 1 }]];
      if (/^SELECT RELEASE_LOCK/i.test(s)) return [[{ ok: 1 }]];
      if (/^SELECT \* FROM survey_thai_med_import_ledger WHERE ledger_key=\? FOR UPDATE/i.test(s)) {
        return [state.ledger.filter((r) => r.ledger_key === params[0])];
      }
      if (/^DELETE FROM health_med_service_operation/i.test(s)) {
        state.operations = state.operations.filter((r) => r.health_med_service_id !== params[0]);
        return [{ affectedRows: 1 }];
      }
      if (/^DELETE FROM health_med_service_treatment/i.test(s)) {
        state.treatments = state.treatments.filter((r) => r.health_med_service_id !== params[0]);
        return [{ affectedRows: 1 }];
      }
      if (/^DELETE FROM health_med_service WHERE/i.test(s)) {
        state.services = state.services.filter((r) => r.health_med_service_id !== params[0]);
        return [{ affectedRows: 1 }];
      }
      if (/^DELETE FROM health_med_queue WHERE/i.test(s)) {
        state.queues = state.queues.filter((r) => r.health_med_queue_id !== params[0]);
        return [{ affectedRows: 1 }];
      }
      if (/^SELECT COUNT\(\*\) AS n FROM information_schema\.COLUMNS/i.test(s)) {
        return [[{ n: 1 }]];
      }
      if (/^DELETE FROM ovst_presc_ned WHERE/i.test(s)) {
        state.prescNeds = state.prescNeds.filter((r) => r.vn !== params[0]);
        return [{ affectedRows: 1 }];
      }
      if (/^SELECT serial_no FROM serial WHERE name='ovst_presc_ned_id' FOR UPDATE/i.test(s)) {
        return [[]];
      }
      if (/^SELECT COALESCE\(MAX\(ovst_presc_ned_id\)/i.test(s)) {
        const maxId = state.prescNeds.reduce((m, r) => Math.max(m, Number(r.ovst_presc_ned_id || 0)), 0);
        return [[{ next_id: maxId + 1 }]];
      }
      if (/^DELETE FROM survey_thai_med_import_ledger WHERE/i.test(s)) {
        state.ledger = state.ledger.filter((r) => r.ledger_key !== params[0]);
        return [{ affectedRows: 1 }];
      }
      if (/^SELECT vn FROM ovst WHERE vn=\? LIMIT 1/i.test(s)) {
        return [state.ovsts.filter((r) => r.vn === params[0])];
      }
      if (/^SELECT count\(\*\) n FROM ovst WHERE vn=\?/i.test(s)) {
        return [[{ n: state.ovsts.filter((r) => r.vn === params[0]).length }]];
      }
      if (/^SELECT .* FROM person WHERE cid=\?/i.test(s)) {
        return [state.persons.filter((r) => r.cid === params[0])];
      }
      if (/^SELECT .* FROM patient WHERE cid=\?/i.test(s)) {
        return [state.patients.filter((r) => r.cid === params[0])];
      }
      if (/^SELECT health_med_provider_id FROM health_med_provider/i.test(s)) {
        return [state.providers.filter((r) => Number(r.health_med_provider_id) === Number(params[0]))];
      }
      if (/^SELECT pttype, pcode, paidst, isuse FROM pttype/i.test(s)) {
        return [state.pttypes.filter((r) => r.pttype === params[0])];
      }
      if (/^SELECT icode, unitprice, unitcost, income, drugusage FROM drugitems/i.test(s)) {
        return [state.drugs.filter((r) => r.icode === params[0])];
      }
      if (/TIMESTAMPDIFF\(YEAR/i.test(s)) {
        return [[{ y: 55, m: 3, d: 1 }]];
      }
      if (/^SELECT serial_no FROM serial WHERE name=\? FOR UPDATE/i.test(s)) {
        if (!(params[0] in state.serials)) return [[]];
        return [[{ serial_no: state.serials[params[0]] }]];
      }
      if (/^UPDATE serial SET serial_no=\? WHERE name=\?/i.test(s)) {
        state.serials[params[1]] = Number(params[0]);
        return [{ affectedRows: 1 }];
      }
      if (/^INSERT INTO/i.test(s)) {
        const { table, row } = parseInsert(s, params);
        const bucket = {
          ovst: state.ovsts,
          ovst_seq: state.ovstSeqs,
          visit_pttype: state.visitPttypes,
          opdscreen: state.opdscreens,
          ovstdiag: state.ovstdiags,
          health_med_service: state.services,
          health_med_queue: state.queues,
          health_med_service_treatment: state.treatments,
          health_med_service_operation: state.operations,
          opitemrece: state.opitemreces,
          ovst_presc_ned: state.prescNeds,
          vn_stat: state.vnStats,
          survey_thai_med_import_ledger: state.ledger,
        }[table];
        assert.ok(bucket, `Unhandled table: ${table}`);
        bucket.push(row);
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unhandled SQL in mock DB: ${s}`);
    },
  };
}

async function runTests() {
  // 1. DDL cleanliness
  const ddl = fs.readFileSync(path.join(root, 'scripts/hosxp-thai-med-ledger.sql'), 'utf8');
  assert.ok(!ddl.includes('--'));
  assert.ok(!ddl.includes(';'));
  assert.ok(ddl.includes('CREATE TABLE IF NOT EXISTS survey_thai_med_import_ledger'));
  assert.ok(ddl.includes('UNIQUE KEY survey_thai_med_hn_date_kind (hn, screen_date, service_kind)'));
  assert.ok(ddl.includes('ENGINE=InnoDB'));

  // 2. Preflight verify()
  const cfg = resolveConfig();
  const baseCatalog = {
    departments: [{ depcode: '014' }],
    specialties: [{ spclty: '01' }],
    doctors: [{ code: '0020' }],
    pttypes: [{ pttype: '89', isuse: 'Y' }],
    serials: [
      { name: 'ovst_diag_id', serial_no: 727876 },
      { name: 'ovst_seq_id', serial_no: 1944189 },
      { name: 'health_med_queue_id', serial_no: 43785 },
      { name: 'health_med_service_id', serial_no: 43742 },
      { name: 'health_med_service_operation_id', serial_no: 109846 },
      { name: 'health_med_service_treatment_id', serial_no: 100167 },
    ],
    maxQueueId: 43785,
    maxServiceId: 43742,
    maxOperationId: 109846,
    maxTreatmentId: 100167,
    providers: [{ health_med_provider_id: 6 }, { health_med_provider_id: 9 }, { health_med_provider_id: 10 }],
    nondrugs: [{ icode: '3903052' }, { icode: '3905558' }, { icode: '3000976' }],
    herbalDrugs: [{ icode: '1660112' }],
    ledgerInstalled: true,
  };
  assert.equal(verify(baseCatalog, cfg).readyToWrite, true);
  assert.ok(
    verify({ ...baseCatalog, nondrugs: [{ icode: '3903052' }, { icode: '3000976' }] }, cfg).issues.includes('MISSING_NONDRUG:3905558')
  );
  assert.deepEqual(verify({ ...baseCatalog, ledgerInstalled: false }, cfg).issues, ['LEDGER_NOT_INSTALLED']);
  assert.ok(verify({ ...baseCatalog, maxServiceId: 50000 }, cfg).issues.includes('SERIAL_BEHIND_MAX:health_med_service_id'));
  assert.ok(verify({ ...baseCatalog, doctors: [] }, cfg).issues.includes('MISSING_DOCTOR:0020'));

  // 3. Write gate
  assert.equal(writeEnabled({}, ['--write', '--confirm-thai-med-write']), false);
  assert.equal(writeEnabled({ HOSXP_IMPORT_ENABLED: 'true' }, ['--write', '--confirm-thai-med-write']), true);

  // 4A. Full HN 0020117 + herbal drugs transactional write
  const cid = makeValidCid('145990034410');
  const person = {
    person_id: '0020117',
    cid,
    fname: 'ทดสอบ',
    lname: 'แผนไทย',
    birth_date: '1971-09-01',
  };
  const db = makeMockDb({
    persons: [{ person_id: 20117, patient_hn: '0020117', cid, fname: 'ทดสอบ', lname: 'แผนไทย', birthdate: '1971-09-01', death: 'N', person_discharge_id: 9, pttype_hospmain: '10708', pttype_hospsub: '05080', pttype_no: 'ท82' }],
    patients: [{ hn: '0020117', cid, fname: 'ทดสอบ', lname: 'แผนไทย', birthday: '1971-09-01', death: 'N', pttype: '82', sex: '2' }],
  });
  const record = {
    screenDate: '2026-12-25',
    serviceKind: 'massage',
    inHospcodeService: 'N',
    cc: 'ปวดแขน',
    icd10Primary: 'M6263',
    icd10ThaiMed: 'U7503',
    organId: 33,
    providerId: 9,
    resultId: 3,
    includeOpdFee: false,
    serviceText: 'นวด+ประคบ',
    vitals: { bps: '117', bpd: '72', pulse: '80', temperature: '37', rr: '20', bw: '51', height: '155', waist: '71' },
    operations: [{ itemId: 63, typeId: 2, icode: '3903052', price: 250, minutes: 60 }],
    herbalDrugs: [
      { icode: '1660112', qty: 1 },
      { icode: '1800515', qty: 20, nedReason: 'EC' },
    ],
  };

  assert.equal(computeServiceStartTime('13:00:00', 60), '12:00:00');
  assert.equal(computeServiceStartTime('00:30:00', 60), '00:00:00');

  // 4A. Massage mode writes ONLY operations (subtype 2, strips herbalDrugs, total = 250)
  const res = await writeThaiMedVisit(db, {
    person,
    record,
    now: () => new Date('2026-12-25T06:00:00Z'),
    cfg,
  });
  assert.equal(res.status, 'synced');
  assert.equal(res.serviceKind, 'massage');
  assert.equal(res.operationCount, 1);
  assert.equal(res.drugCount, 0);
  assert.equal(res.totalPrice, 250);
  assert.equal(db.state.ovsts.length, 1);
  assert.equal(db.state.ovsts[0].vsttime, '12:00:00');
  assert.equal(db.state.services[0].service_time, '12:00:00');
  assert.equal(db.state.ovstSeqs.length, 1);
  assert.equal(db.state.visitPttypes.length, 1);
  assert.equal(db.state.visitPttypes[0].pttype, '82');
  assert.equal(db.state.visitPttypes[0].pttype_number, 1);
  assert.equal(db.state.opdscreens.length, 1);
  assert.equal('staff' in db.state.opdscreens[0], false);
  assert.equal(db.state.opdscreens[0].screen_dep, '014');
  assert.equal(db.state.ovstdiags.length, 2);
  assert.equal(db.state.ovstdiags[0].icd10, 'M6263');
  assert.equal(db.state.ovstdiags[1].icd10, 'U7503');
  assert.equal(db.state.services[0].in_hospcode_service, 'N');
  assert.equal(db.state.queues.length, 1);
  assert.equal(db.state.treatments.length, 1);
  assert.equal(db.state.treatments[0].health_med_treatment_subtype_id, 2);
  assert.equal(db.state.operations.length, 1);
  assert.equal(db.state.opitemreces.length, 1); // ONLY 3903052
  assert.equal(db.state.opitemreces.some((o) => o.icode === '3000909'), false);
  assert.equal(db.state.prescNeds.length, 0);
  const opiLinked = db.state.opitemreces.find((o) => o.icode === '3903052');
  assert.equal(opiLinked.hos_guid, db.state.operations[0].opi_guid);
  assert.equal(db.state.vnStats[0].income, 250);
  assert.equal(db.state.vnStats[0].paid_money, 0);
  assert.equal(db.state.vnStats[0].inc11, 250);
  assert.equal(db.state.vnStats[0].inc12, 0);
  assert.equal(db.state.vnStats[0].inc14, 0);
  assert.equal(db.state.ledger.length, 1);

  // 4A-2. Herbal mode on SAME person + SAME day writes a SEPARATE VN (subtype 1, ONLY drugs + ovst_presc_ned)
  const herbalRecord = {
    ...record,
    serviceKind: 'herbal',
    serviceText: 'จ่ายยาสมุนไพร',
  };
  const resHerb = await writeThaiMedVisit(db, {
    person,
    record: herbalRecord,
    now: () => new Date('2026-12-25T06:02:00Z'),
    cfg,
  });
  assert.equal(resHerb.status, 'synced');
  assert.equal(resHerb.serviceKind, 'herbal');
  assert.notEqual(resHerb.hosxpVn, res.hosxpVn);
  assert.equal(resHerb.operationCount, 0);
  assert.equal(resHerb.drugCount, 2);
  assert.equal(resHerb.totalPrice, 115);
  assert.equal(db.state.ledger.length, 2);
  assert.equal(db.state.treatments[1].health_med_treatment_subtype_id, 1);
  const herbRow = db.state.opitemreces.find((o) => o.vn === resHerb.hosxpVn && o.icode === '1660112');
  assert.equal(herbRow.income, '03');
  assert.equal(herbRow.sub_type, '1');
  const opiHerbNed = db.state.opitemreces.find((o) => o.vn === resHerb.hosxpVn && o.icode === '1800515');
  assert.equal(db.state.prescNeds.length, 1);
  assert.equal(db.state.prescNeds[0].icode, '1800515');
  assert.equal(db.state.prescNeds[0].reason_ec, 'Y');
  assert.equal(db.state.prescNeds[0].reason_ea, 'N');
  assert.equal(db.state.prescNeds[0].reason_all, 'EC');
  assert.equal(db.state.prescNeds[0].opi_guid, opiHerbNed.hos_guid);

  // 4B. Temp P-... blocked
  await assert.rejects(
    () => writeThaiMedVisit(db, { person: { ...person, person_id: 'P-temp' }, record, cfg }),
    (err) => err.message === 'TEMP_PERSON_NOT_ALLOWED'
  );

  // 4C. Idempotent replay, REPLAY_PAYLOAD_CHANGED, and deleted-visit recovery
  const replay = await writeThaiMedVisit(db, { person, record, now: () => new Date('2026-12-25T06:00:00Z'), cfg });
  assert.equal(replay.replayed, true);
  assert.equal(replay.hosxpVn, res.hosxpVn);

  await assert.rejects(
    () => writeThaiMedVisit(db, { person, record: { ...record, icd10Primary: 'M545' }, cfg }),
    (err) => err.message === 'REPLAY_PAYLOAD_CHANGED'
  );

  db.state.ovsts = db.state.ovsts.filter((o) => o.vn !== res.hosxpVn);
  const recovered = await writeThaiMedVisit(db, { person, record, now: () => new Date('2026-12-25T06:05:00Z'), cfg });
  assert.equal(recovered.replayed, false);
  assert.notEqual(recovered.hosxpVn, res.hosxpVn);

  // 4D. Direct-billing OFC/LGO (pttype O3) massage+compress writes 3905558 with itemId 63
  const cidOfc = makeValidCid('145990034411');
  const personOfc = {
    person_id: '0020118',
    cid: cidOfc,
    fname: 'ทดสอบ',
    lname: 'เบิกตรง',
    birth_date: '1965-05-01',
  };
  const dbOfc = makeMockDb({
    persons: [{ person_id: 20118, patient_hn: '0020118', cid: cidOfc, fname: 'ทดสอบ', lname: 'เบิกตรง', birthdate: '1965-05-01', death: 'N', person_discharge_id: 9, pttype_hospmain: '10708', pttype_hospsub: '05080', pttype_no: 'O3' }],
    patients: [{ hn: '0020118', cid: cidOfc, fname: 'ทดสอบ', lname: 'เบิกตรง', birthday: '1965-05-01', death: 'N', pttype: 'O3', sex: '1' }],
    pttypes: [{ pttype: 'O3', pcode: 'O3', paidst: '02', isuse: 'Y' }, { pttype: '89', pcode: 'UC', paidst: '02', isuse: 'Y' }],
  });
  const recordOfc = {
    ...record,
    herbalDrugs: [],
    serviceText: 'นวด+ประคบ (เบิกตรง/อปท.)',
    operations: [{ key: '63:3905558', itemId: 63, typeId: 2, icode: '3905558', price: 250, minutes: 60 }],
  };
  const resOfc = await writeThaiMedVisit(dbOfc, {
    person: personOfc,
    record: recordOfc,
    now: () => new Date('2026-12-25T07:00:00Z'),
    cfg,
  });
  assert.equal(resOfc.status, 'synced');
  const opiDirect = dbOfc.state.opitemreces.find((o) => o.icode === '3905558');
  assert.ok(opiDirect, 'opitemrece must contain 3905558');
  assert.equal(opiDirect.income, '11');
  assert.equal(dbOfc.state.operations[0].health_med_operation_item_id, 63);
  assert.equal(dbOfc.state.operations[0].service_icode, '3905558');
  assert.equal(dbOfc.state.operations[0].opi_guid, opiDirect.hos_guid);
  assert.equal(dbOfc.state.vnStats[0].inc11, 250);
  assert.equal(dbOfc.state.visitPttypes[0].pttype, 'O3');

  // 5. Auto-reconciler
  const recRes = await reconcile({
    source: {},
    config: {},
    held: new Set(['P-held']),
    fetchCandidatesFn: async () => ({ candidates: [{ personId: 'P-held' }, { personId: '0020117' }] }),
    runImportFn: async () => ({ mode: 'write', importedCount: 1, conflictCount: 0 }),
  });
  assert.deepEqual(recRes, { thai_med_imported: 1, thai_med_conflicts: 0 });

  // 6. Static safety guards & Babel parse checks
  assert.ok(fs.readFileSync(path.join(root, 'scripts/hosxp-thai-med-preflight.cjs'), 'utf8').includes('SET NAMES utf8mb4'));
  assert.ok(fs.readFileSync(path.join(root, 'scripts/hosxp-thai-med-import.cjs'), 'utf8').includes('SET NAMES utf8mb4'));
  assert.ok(fs.readFileSync(path.join(root, 'scripts/hosxp-fit-auto.cjs'), 'utf8').includes('hosxp-thai-med-auto.cjs'));

  const impSrc = fs.readFileSync(path.join(root, 'scripts/hosxp-thai-med-import.cjs'), 'utf8');
  const logCalls = impSrc.match(/await logSyncStatus\([\s\S]*?\}\);/g) || [];
  assert.ok(logCalls.length >= 2);
  for (const call of logCalls) {
    assert.ok(!/\bcid\s*:/.test(call), `Raw cid found in logSyncStatus: ${call}`);
  }

  for (const rel of ['components/ThaiMedHosxpQueue.jsx', 'app/api/thai-med/route.js', 'app/hosxp-review/page.js']) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    babel.parseSync(src, { filename: rel, presets: [require.resolve('next/babel')] });
  }

  execFileSync(process.execPath, ['--check', path.join(root, 'scripts/hosxp-thai-med-import.cjs')]);
  execFileSync(process.execPath, ['--check', path.join(root, 'scripts/hosxp-thai-med-preflight.cjs')]);
  execFileSync(process.execPath, ['--check', path.join(root, 'scripts/hosxp-thai-med-auto.cjs')]);

  console.log('PASS: hosxp-thai-med-phase2');
}

runTests().catch((err) => {
  console.error('FAIL:', err);
  process.exitCode = 1;
});
