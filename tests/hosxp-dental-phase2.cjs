const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function makeValidCid(prefix12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(prefix12[i]) * (13 - i);
  return prefix12 + String((11 - (sum % 11)) % 10);
}

const VALID_CID = makeValidCid('145990000012');

(async () => {
  // 1. SQL DDL cleanliness check (no --, no ;, required unique key & InnoDB)
  const ddl = read('scripts/hosxp-dental-ledger.sql');
  assert.ok(!ddl.includes('--'), 'dental ledger SQL must not contain --');
  assert.ok(!ddl.includes(';'), 'dental ledger SQL must not contain ;');
  assert.ok(ddl.includes('UNIQUE KEY survey_dental_hn_date (hn, screen_date)'));
  assert.ok(ddl.includes('ENGINE=InnoDB'));

  // 2. Preflight verify() checks
  const { verify } = require('../scripts/hosxp-dental-preflight.cjs');
  const { resolveConfig } = require('../scripts/hosxp-dental-config.cjs');
  const cfg = resolveConfig();
  const baseCatalog = {
    departments: [{ depcode: '005' }],
    specialties: [{ spclty: '11' }],
    doctors: [{ code: '0013' }],
    diagnoses: [{ code: 'Z012' }],
    pttypes: [{ pttype: '89', isuse: 'Y' }],
    serials: cfg.requiredSerials.map((name) => ({ name })),
    dttms: cfg.coreDttmCodes.map((code) => ({ code })),
    ppSpecialTypes: cfg.oralPpSpecialCodes.map((pp_special_code) => ({ pp_special_code })),
    personScreens: [{ person_screen_id: 10 }, { person_screen_id: 11 }, { person_screen_id: 12 }],
    ledgerInstalled: true,
  };
  const okRes = verify(baseCatalog, cfg);
  assert.equal(okRes.catalogVerified, true);
  assert.equal(okRes.ledgerInstalled, true);
  assert.equal(okRes.readyToWrite, true);
  assert.equal(okRes.issues.length, 0);

  const noLedger = verify({ ...baseCatalog, ledgerInstalled: false }, cfg);
  assert.equal(noLedger.catalogVerified, true);
  assert.equal(noLedger.readyToWrite, false);
  assert.ok(noLedger.issues.includes('LEDGER_NOT_INSTALLED'));

  const badCatalog = verify({ ...baseCatalog, doctors: [] }, cfg);
  assert.equal(badCatalog.catalogVerified, false);
  assert.ok(badCatalog.issues.includes('MISSING_DOCTOR:0013'));

  // 3. Writer Account 1 (person_screen) plan
  const { resolvePersonScreenPlan, writeDentalVisit } = require('../scripts/hosxp-dental-writer.cjs');
  const p3Normal = resolvePersonScreenPlan({ age: 3, summary: { dcaries: 0, pcaries: 0 }, servicePlaceTypeId: 2, schoolTypeId: 1 });
  assert.equal(p3Normal.typeId, 3);
  assert.equal(p3Normal.locationId, 4);
  assert.deepEqual(p3Normal.results, [{ personScreenId: 10, value: '1', normalFlag: 'Y' }]);

  const p3Caries = resolvePersonScreenPlan({ age: 3, summary: { dcaries: 2 }, servicePlaceTypeId: 1 });
  assert.equal(p3Caries.locationId, 1);
  assert.equal(p3Caries.results[0].value, '2');

  const p12CariesTreated = resolvePersonScreenPlan({
    age: 12,
    summary: { pcaries: 1, pfilling: 1 },
    servicePlaceTypeId: 2,
    schoolTypeId: 2,
  });
  assert.equal(p12CariesTreated.typeId, 4);
  assert.equal(p12CariesTreated.results.length, 2);
  assert.equal(p12CariesTreated.results[0].value, '2');
  assert.equal(p12CariesTreated.results[1].value, '1');

  const p12Normal = resolvePersonScreenPlan({ age: 12, summary: { pcaries: 0, dcaries: 0 } });
  assert.equal(p12Normal.results.length, 1);
  assert.equal(p12Normal.results[0].value, '1');

  assert.equal(resolvePersonScreenPlan({ age: 25, summary: {} }), null);

  // 4. Transactional mock-MySQL writeDentalVisit test + idempotent replay + payload change block
  const inserted = [];
  const deleted = [];
  let ledgerRows = [];
  let liveOvstVns = new Set();
  const serials = {
    ovst_diag_id: 10,
    ovst_seq_id: 20,
    dental_care_id: 30,
    dtmain_id: 40,
    pp_special_id: 50,
    person_screen_head_id: 60,
    person_screen_result_id: 70,
  };
  let txState = 'idle';
  const dttmCatalog = {
    '000167': { code: '000167', icd9cm: '', icd10: '', icode: '3003014', opd_price1: 50, item_price: 50, item_income: '13' },
    '000160': { code: '000160', icd9cm: '', icd10: '', icode: '3003007', opd_price1: 50, item_price: 50, item_income: '13' },
    '000051': { code: '000051', icd9cm: '9999', icd10: 'Z298', icode: '3003000', opd_price1: 50, item_price: 50, item_income: '13' },
    '000170': { code: '000170', icd9cm: '', icd10: '', icode: '3003017', opd_price1: 50, item_price: 50, item_income: '13' },
    '000179': { code: '000179', icd9cm: '', icd10: '', icode: '3003026', opd_price1: 100, item_price: 100, item_income: '13' },
  };
  let sameDayVisits = [];
  const mockDb = {
    async beginTransaction() { txState = 'tx'; },
    async commit() { txState = 'committed'; },
    async rollback() { txState = 'rolled_back'; },
    async execute(sql, params = []) {
      const s = sql.trim();
      if (s.startsWith('SELECT GET_LOCK')) return [[{ ok: 1 }]];
      if (s.startsWith('SELECT RELEASE_LOCK')) return [[{ ok: 1 }]];
      if (s.startsWith('SELECT') && s.includes('FROM survey_dental_import_ledger WHERE ledger_key=')) {
        return [ledgerRows.filter((r) => r.ledger_key === params[0])];
      }
      if (s.startsWith('SELECT') && s.includes('FROM survey_dental_import_ledger WHERE hn=')) {
        return [ledgerRows.filter((r) => r.hn === params[0] && r.screen_date === params[1])];
      }
      if (s.startsWith('SELECT hn FROM patient WHERE cid=') && s.includes('FOR UPDATE')) {
        return [[{ hn: '0009999' }]];
      }
      if (s.startsWith('SELECT person_id FROM person WHERE cid=') && s.includes('FOR UPDATE')) {
        return [[{ person_id: 999 }]];
      }
      if (s.startsWith('SELECT person_id,patient_hn')) {
        return [[{
          person_id: 999,
          patient_hn: '0009999',
          death: 'N',
          person_discharge_id: 9,
          fname: 'สมชาย',
          lname: 'ทดสอบ',
          birthdate: '2014-12-21',
          pttype_hospmain: '10708',
          pttype_hospsub: '05080',
          pttype_no: 'T123456',
        }]];
      }
      if (s.startsWith('SELECT hn,death,fname')) {
        return [[{
          hn: '0009999',
          death: 'N',
          fname: 'สมชาย',
          lname: 'ทดสอบ',
          birthday: '2014-12-21',
          pttype: '89',
          sex: '1',
          cid: VALID_CID,
          chwpart: '45',
          amppart: '01',
          tmbpart: '03',
          moopart: '14',
        }]];
      }
      if (s.startsWith('SELECT vn FROM ovst WHERE vn=')) {
        return [liveOvstVns.has(params[0]) ? [{ vn: params[0] }] : []];
      }
      if (s.startsWith('DELETE FROM dental_care WHERE dental_care_id=')) {
        deleted.push({ table: 'dental_care', id: params[0], vn: params[1] });
        return [{}];
      }
      if (s.startsWith('DELETE FROM dt_list WHERE vn=')) {
        deleted.push({ table: 'dt_list', vn: params[0] });
        return [{}];
      }
      if (s.startsWith('DELETE FROM survey_dental_import_ledger WHERE ledger_key=')) {
        deleted.push({ table: 'survey_dental_import_ledger', ledger_key: params[0] });
        ledgerRows = ledgerRows.filter((r) => r.ledger_key !== params[0]);
        return [{}];
      }
      if (s.startsWith('SELECT vn,main_dep,cur_dep,spclty FROM ovst')) return [sameDayVisits];
      if (s.startsWith('SELECT TIMESTAMPDIFF')) return [[{ y: 12, m: 0, d: 0 }]];
      if (s.startsWith('SELECT pttype,pcode,paidst')) return [[{ pttype: '89', pcode: 'UC', paidst: '02', isuse: 'Y' }]];
      if (s.startsWith('SELECT count(*) n FROM ovst')) return [[{ n: 0 }]];
      if (s.startsWith('SELECT serial_no FROM serial')) return [[{ serial_no: serials[params[0]] }]];
      if (s.startsWith('UPDATE serial SET serial_no=')) { serials[params[1]] = params[0]; return [{}]; }
      if (s.startsWith('SELECT icd10 FROM ovstdiag')) return [[{ icd10: 'Z012' }]];
      if (s.startsWith('SELECT dental_care_id FROM dental_care')) return [[]];
      if (s.startsWith('SELECT tmcode FROM dtmain')) return [[]];
      if (s.startsWith('SELECT d.code, d.icd9cm, d.icd10, d.icode')) {
        return [dttmCatalog[params[0]] ? [dttmCatalog[params[0]]] : []];
      }
      if (s.startsWith('SELECT icode, price, income, istatus FROM nondrugitems')) {
        if (params[0] === '3000976') {
          return [[{ icode: '3000976', price: 100, income: '12', istatus: 'Y' }]];
        }
        return [[]];
      }
      if (s.startsWith('SELECT vn FROM dt_list WHERE vn=')) return [[]];
      if (s.startsWith('SELECT pp_special_type_id FROM pp_special WHERE vn=')) return [[]];
      if (s.startsWith('SELECT pp_special_type_id FROM pp_special_type')) return [[{ pp_special_type_id: 95 }]];
      if (s.startsWith('SELECT person_screen_head_id FROM person_screen_head')) return [[]];
      if (s.startsWith('INSERT INTO `')) {
        const m = s.match(/INSERT INTO `([^`]+)` \(([^)]+)\)/);
        const table = m[1];
        const cols = m[2].split(',').map((c) => c.replace(/`/g, '').trim());
        const row = Object.fromEntries(cols.map((c, i) => [c, params[i]]));
        inserted.push({ table, row });
        if (table === 'ovst') liveOvstVns.add(row.vn);
        if (table === 'survey_dental_import_ledger') ledgerRows.push(row);
        return [{}];
      }
      throw new Error('UNEXPECTED_SQL: ' + s);
    },
  };

  const samplePerson = {
    person_id: '0009999',
    cid: VALID_CID,
    fname: 'สมชาย',
    lname: 'ทดสอบ',
    birth_date: '2014-12-21',
  };
  const sampleRecord = {
    screen_date: '2026-12-21',
    dental_care_type_id: 3,
    service_place_type_id: 2,
    school_type_id: 2,
    dtmain_codes: ['000160', '000051'],
    icd10_codes: ['Z012', 'K029'],
    pp_special_codes: ['1B1260'],
    gum_sextants: { '1': 0, '2': 1, '3': 0, '4': 0, '5': 0, '6': 0 },
    summary: { pteeth: 28, pcaries: 1, pfilling: 1, pextract: 0, dteeth: 0, dcaries: 0, dfilling: 0, dextract: 0, gumResult: 1 },
  };

  const r1 = await writeDentalVisit(mockDb, {
    person: samplePerson,
    record: sampleRecord,
    now: () => new Date('2026-12-21T07:30:00Z'),
    cfg,
  });
  assert.equal(r1.status, 'synced');
  assert.equal(r1.replayed, false);
  assert.equal(r1.dtmainCount, 2);
  assert.equal(r1.ppSpecialCount, 1);
  assert.ok(r1.dentalCareId > 0);
  assert.ok(r1.personScreenHeadId > 0);
  assert.equal(txState, 'committed');

  const tablesWritten = new Set(inserted.map((x) => x.table));
  for (const t of [
    'ovst',
    'ovst_seq',
    'opdscreen',
    'ovstdiag',
    'vn_stat',
    'visit_pttype',
    'dental_care',
    'dtmain',
    'opitemrece',
    'dt_list',
    'pp_special',
    'person_screen_head',
    'person_screen_result',
    'survey_dental_import_ledger',
  ]) {
    assert.ok(tablesWritten.has(t), `expected write to ${t}`);
  }

  const sampleDx = inserted.filter((x) => x.table === 'ovstdiag').map((x) => x.row);
  assert.ok(sampleDx.some((d) => d.icd10 === 'K020' && d.diagtype === '4'));
  assert.ok(!sampleDx.some((d) => d.icd10 === 'K029'));
  const sampleVnStat = inserted.find((x) => x.table === 'vn_stat').row;
  assert.equal(sampleVnStat.dx0, 'K020');

  // Exact HN 0006140 (VN 691224135751) reference test:
  // Non-dental same-day visit (spclty '15') must NOT be attached; fluoride 000179 adds K020 diagtype='4';
  // dtmain + opitemrece + OPD fee 3000976 -> vn_stat inc11=250, inc14=100, income=350, uc_money=350.
  const refInsertedStart = inserted.length;
  sameDayVisits = [{ vn: '691224132623', main_dep: '048', cur_dep: '048', spclty: '15' }];
  const refRes = await writeDentalVisit(mockDb, {
    person: samplePerson,
    record: {
      screen_date: '2026-12-24',
      dental_care_type_id: 4,
      service_place_type_id: 2,
      dtmain_codes: ['000167', '000051', '000170', '000179'],
      icd10_codes: ['Z012'],
      pp_special_codes: ['1B1260'],
      gum_sextants: { '1': 9, '2': 9, '3': 9, '4': 9, '5': 9, '6': 9 },
      care_text: 'แนะนำแปรงฟันวันละ 2 ครั้งด้วยยาสีฟันฟลูออไรด์',
      summary: {
        pteeth: 27,
        gumResult: 9,
        needFluoride: 'Y',
        adviceFlags: { advice1: 'N', advice2: 'N', advice3: 'Y', advice4: 'Y', advice5: 'N', advice6: 'N', advice7: 'N', advice8: 'Y' },
      },
    },
    now: () => new Date('2026-12-24T06:57:51Z'),
    cfg,
  });
  sameDayVisits = [];
  assert.equal(refRes.visitMode, 'new_visit');
  assert.notEqual(refRes.hosxpVn, '691224132623');
  assert.equal(refRes.dtmainCount, 4);
  assert.equal(refRes.opitemreceCount, 5);
  assert.equal(refRes.totalFee, 350);

  const refRows = inserted.slice(refInsertedStart);
  const refOvst = refRows.find((x) => x.table === 'ovst').row;
  assert.equal(refOvst.hospmain, '10708');
  assert.equal(refOvst.hospsub, '05080');
  assert.equal(refOvst.pttypeno, 'T123456');
  assert.equal(refOvst.staff, cfg.mapping.staff);

  const refScreen = refRows.find((x) => x.table === 'opdscreen').row;
  assert.equal(refScreen.cc, 'ออกหน่วยตรวจสุขภาพช่องปากในชุมชน');
  assert.equal(refScreen.checkup, 'Y');
  assert.equal(refScreen.advice1, 'N');
  assert.equal(refScreen.advice2, 'N');
  assert.equal(refScreen.advice3, 'Y');
  assert.equal(refScreen.advice4, 'Y');
  assert.equal(refScreen.advice8, 'Y');
  assert.equal(refScreen.advice7_note, 'แนะนำแปรงฟันวันละ 2 ครั้งด้วยยาสีฟันฟลูออไรด์');
  assert.equal(refScreen.found_allergy, 'N');

  const refDx = refRows.filter((x) => x.table === 'ovstdiag').map((x) => x.row);
  assert.ok(refDx.some((d) => d.icd10 === 'K020' && d.diagtype === '4'));

  const refDt = refRows.filter((x) => x.table === 'dtmain').map((x) => x.row);
  const refOpi = refRows.filter((x) => x.table === 'opitemrece').map((x) => x.row);
  const fluorDt = refDt.find((d) => d.tmcode === '000179');
  assert.equal(fluorDt.ttcode, '01');
  assert.equal(fluorDt.icd, 'K020');
  assert.equal(fluorDt.icd9, '9654');
  assert.equal(fluorDt.fee, 100);
  assert.equal(fluorDt.report_update, 'Y');
  assert.ok(refOpi.some((o) => o.hos_guid === fluorDt.opi_guid && o.icode === '3003026' && o.income === '13' && o.item_no === -1));
  assert.ok(refOpi.some((o) => o.icode === '3000976' && o.income === '12' && o.unitprice === 100 && o.item_no === 1));

  const refVnStat = refRows.find((x) => x.table === 'vn_stat').row;
  assert.equal(refVnStat.inc11, 250);
  assert.equal(refVnStat.inc14, 100);
  assert.equal(refVnStat.income, 350);
  assert.equal(refVnStat.uc_money, 350);
  assert.equal(refVnStat.paid_money, 0);
  assert.equal(refVnStat.main_pdx, 'Z01');
  assert.equal(refVnStat.dx0, 'K020');
  assert.equal(refVnStat.aid, '450103');
  assert.equal(refVnStat.moopart, '14');

  // Idempotent replay
  const r2 = await writeDentalVisit(mockDb, {
    person: samplePerson,
    record: sampleRecord,
    now: () => new Date('2026-12-21T07:31:00Z'),
    cfg,
  });
  assert.equal(r2.replayed, true);
  assert.equal(r2.hosxpVn, r1.hosxpVn);

  // Modified payload after ledger write while Visit still exists must fail closed
  await assert.rejects(
    writeDentalVisit(mockDb, {
      person: samplePerson,
      record: { ...sampleRecord, summary: { ...sampleRecord.summary, pcaries: 3 } },
      now: () => new Date('2026-12-21T07:32:00Z'),
      cfg,
    }),
    /REPLAY_PAYLOAD_CHANGED/
  );

  // If the HOSxP Visit was deleted, stale ledger + orphaned dental_care are cleaned up and re-imported cleanly
  liveOvstVns.delete(r1.hosxpVn);
  const r3 = await writeDentalVisit(mockDb, {
    person: samplePerson,
    record: { ...sampleRecord, summary: { ...sampleRecord.summary, pcaries: 3 } },
    now: () => new Date('2026-12-21T07:33:00Z'),
    cfg,
  });
  assert.equal(r3.status, 'synced');
  assert.equal(r3.replayed, false);
  assert.notEqual(r3.hosxpVn, r1.hosxpVn);
  assert.ok(deleted.some((d) => d.table === 'dental_care' && d.vn === r1.hosxpVn));
  assert.ok(deleted.some((d) => d.table === 'dt_list' && d.vn === r1.hosxpVn));
  assert.ok(deleted.some((d) => d.table === 'survey_dental_import_ledger'));

  // 5. Auto reconciler respects held set & limit
  const { reconcile } = require('../scripts/hosxp-dental-auto.cjs');
  const ranIds = [];
  const recRes = await reconcile({
    source: {},
    config: {},
    held: new Set(['p-held']),
    limit: 2,
    fetchCandidatesFn: async () => ({
      candidates: [{ personId: 'p-held' }, { personId: 'p1' }, { personId: 'p2' }, { personId: 'p3' }],
    }),
    runImportFn: async (_cfg, args) => {
      ranIds.push(args[0]);
      return { mode: 'write', importedCount: 1, conflictCount: 0 };
    },
  });
  assert.deepEqual(ranIds, ['--person=p1', '--person=p2']);
  assert.equal(recRes.dental_imported, 2);

  // 6. CSV formula neutralization
  const { buildDentalQueueCsv } = await import('../lib/dental-screening.mjs');
  const csv = buildDentalQueueCsv([
    {
      person_id: '0001',
      name: '=SUM(A1)',
      age: 10,
      moo: '1',
      house: '2/3',
      screen_date: '2026-12-21',
      dental_care_type_id: 3,
      overall_status: 'ปกติ',
      summary: { pteeth: 20, dmftTotal: 0 },
      dtmain_codes: ['000160'],
      icd10_codes: ['Z012'],
      pp_special_codes: [],
      hosxp_sync_status: 'approved',
      hosxp_vn: '',
    },
  ]);
  assert.ok(csv.includes("'=SUM(A1)"), 'CSV must neutralize formula prefix');

  // 7. Charset guard (prevent tis620 mojibake in HOSxP Thai text columns)
  assert.ok(read('scripts/hosxp-dental-import.cjs').includes("SET NAMES utf8mb4"));
  assert.ok(read('scripts/hosxp-dental-preflight.cjs').includes("SET NAMES utf8mb4"));

  // 8. Babel parse checks
  for (const rel of [
    'lib/dental-screening.mjs',
    'app/api/dental-screening/route.js',
    'components/DentalScreeningHosxpQueue.jsx',
    'app/hosxp-review/page.js',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(rel), { filename: rel, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${rel}`
    );
  }

  console.log('PASS: hosxp-dental-phase2 DDL, preflight, Account 1 plan, transactional writer, replay guard, auto reconciler, CSV safety, and Babel parse checks');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
