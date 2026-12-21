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
        }]];
      }
      if (s.startsWith('SELECT vn FROM ovst WHERE vn=')) {
        return [liveOvstVns.has(params[0]) ? [{ vn: params[0] }] : []];
      }
      if (s.startsWith('DELETE FROM dental_care WHERE dental_care_id=')) {
        deleted.push({ table: 'dental_care', id: params[0], vn: params[1] });
        return [{}];
      }
      if (s.startsWith('DELETE FROM survey_dental_import_ledger WHERE ledger_key=')) {
        deleted.push({ table: 'survey_dental_import_ledger', ledger_key: params[0] });
        ledgerRows = ledgerRows.filter((r) => r.ledger_key !== params[0]);
        return [{}];
      }
      if (s.startsWith('SELECT vn,main_dep,spclty FROM ovst')) return [[]];
      if (s.startsWith('SELECT TIMESTAMPDIFF')) return [[{ y: 12, m: 0, d: 0 }]];
      if (s.startsWith('SELECT pttype,pcode,paidst')) return [[{ pttype: '89', pcode: 'UC', paidst: '02', isuse: 'Y' }]];
      if (s.startsWith('SELECT count(*) n FROM ovst')) return [[{ n: 0 }]];
      if (s.startsWith('SELECT serial_no FROM serial')) return [[{ serial_no: serials[params[0]] }]];
      if (s.startsWith('UPDATE serial SET serial_no=')) { serials[params[1]] = params[0]; return [{}]; }
      if (s.startsWith('SELECT icd10 FROM ovstdiag')) return [[{ icd10: 'Z012' }]];
      if (s.startsWith('SELECT dental_care_id FROM dental_care')) return [[]];
      if (s.startsWith('SELECT tmcode FROM dtmain')) return [[]];
      if (s.startsWith('SELECT code, icd9cm, icd10 FROM dttm')) return [[{ code: params[0], icd9cm: '2330011', icd10: '' }]];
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
    'pp_special',
    'person_screen_head',
    'person_screen_result',
    'survey_dental_import_ledger',
  ]) {
    assert.ok(tablesWritten.has(t), `expected write to ${t}`);
  }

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
