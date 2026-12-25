const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const { resolveConfig } = require('../scripts/hosxp-new-person-config.cjs');
const { verify } = require('../scripts/hosxp-new-person-preflight.cjs');
const {
  maskCid,
  normalizeHouseNo,
  parseAddressInts,
  formatHn,
  writeNewPerson,
} = require('../scripts/hosxp-new-person-writer.cjs');
const { reconcile } = require('../scripts/hosxp-new-person-auto.cjs');
const { writeEnabled, formatConflictMessage } = require('../scripts/hosxp-new-person-import.cjs');

function makeValidCid(prefix12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(prefix12[i]) * (13 - i);
  const check = (11 - (sum % 11)) % 10;
  return `${prefix12}${check}`;
}

function makeMockDb(initial = {}) {
  const state = {
    serials: {
      'PCU-HN': 27461,
      person_id: 31493,
      house_id: 6298,
      ...(initial.serials || {}),
    },
    villages: initial.villages || [
      { village_id: 1, village_moo: '0', village_name: 'นอกเขตบริการ' },
      { village_id: 15, village_moo: '14', village_name: 'บ้านโนนสว่าง' },
    ],
    houses: (initial.houses || [
      { house_id: 4898, village_id: 1, address: '00' },
      { house_id: 3003, village_id: 15, address: '334' },
    ]).map((h) => ({ ...h })),
    pttypes: initial.pttypes || [
      { pttype: '89', isuse: 'Y' },
      { pttype: '71', isuse: 'Y' },
      { pttype: 'L2', isuse: 'Y' },
      { pttype: 'WA', isuse: 'Y' },
    ],
    patients: (initial.patients || []).map((p) => ({ ...p })),
    ptcardnos: [],
    persons: (initial.persons || []).map((p) => ({ ...p })),
    ledger: [],
    txDepth: 0,
    rolledBack: false,
    committed: false,
    snapshot: null,
  };

  function cloneState() {
    return JSON.parse(
      JSON.stringify({
        serials: state.serials,
        houses: state.houses,
        patients: state.patients,
        ptcardnos: state.ptcardnos,
        persons: state.persons,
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
    cols.forEach((col, i) => {
      row[col] = params[i];
    });
    return { table, row };
  }

  const db = {
    state,
    async beginTransaction() {
      state.txDepth += 1;
      state.snapshot = cloneState();
      state.rolledBack = false;
      state.committed = false;
    },
    async commit() {
      state.txDepth = Math.max(0, state.txDepth - 1);
      state.snapshot = null;
      state.committed = true;
    },
    async rollback() {
      if (state.snapshot) {
        Object.assign(state, state.snapshot);
        state.snapshot = null;
      }
      state.txDepth = Math.max(0, state.txDepth - 1);
      state.rolledBack = true;
    },
    async query() {
      return [[]];
    },
    async execute(sql, params = []) {
      const s = String(sql).trim();
      if (/^SELECT GET_LOCK/i.test(s)) return [[{ ok: 1 }]];
      if (/^SELECT RELEASE_LOCK/i.test(s)) return [[{ ok: 1 }]];

      if (/^SELECT \* FROM survey_person_import_ledger WHERE ledger_key=\? FOR UPDATE/i.test(s)) {
        return [state.ledger.filter((r) => r.ledger_key === params[0])];
      }
      if (/^SELECT ledger_key, hn FROM survey_person_import_ledger WHERE cid=\?/i.test(s)) {
        return [state.ledger.filter((r) => r.cid === params[0])];
      }
      if (/^SELECT hn FROM patient WHERE hn=\? LIMIT 1/i.test(s)) {
        return [state.patients.filter((r) => r.hn === params[0])];
      }
      if (/^SELECT hn, fname, lname FROM patient WHERE cid=\?/i.test(s)) {
        return [state.patients.filter((r) => r.cid === params[0])];
      }
      if (/^SELECT person_id, patient_hn, fname, lname FROM person WHERE cid=\?/i.test(s)) {
        return [state.persons.filter((r) => r.cid === params[0])];
      }
      if (/^SELECT village_id, village_moo FROM village WHERE village_moo=\?/i.test(s)) {
        return [state.villages.filter((r) => String(r.village_moo) === String(params[0]))];
      }
      if (/^SELECT house_id, address FROM house WHERE village_id=\? AND house_id=\?/i.test(s)) {
        return [
          state.houses.filter(
            (r) => Number(r.village_id) === Number(params[0]) && Number(r.house_id) === Number(params[1])
          ),
        ];
      }
      if (/^SELECT house_id, address FROM house WHERE village_id=\?/i.test(s)) {
        return [state.houses.filter((r) => Number(r.village_id) === Number(params[0]))];
      }
      if (/^SELECT pttype, isuse FROM pttype WHERE pttype=\?/i.test(s)) {
        return [state.pttypes.filter((r) => r.pttype === params[0])];
      }
      if (/TIMESTAMPDIFF\(YEAR/i.test(s)) {
        return [[{ y: 7, m: 8, d: 0 }]];
      }
      if (/^SELECT serial_no FROM serial WHERE name=\? FOR UPDATE/i.test(s)) {
        const name = params[0];
        if (!(name in state.serials)) return [[]];
        return [[{ serial_no: state.serials[name] }]];
      }
      if (/^UPDATE serial SET serial_no=\? WHERE name=\?/i.test(s)) {
        state.serials[params[1]] = Number(params[0]);
        return [{ affectedRows: 1 }];
      }
      if (/^SELECT count\(\*\) n FROM patient WHERE hn=\?/i.test(s)) {
        return [[{ n: state.patients.filter((r) => r.hn === params[0]).length }]];
      }
      if (/^SELECT count\(\*\) n FROM person WHERE person_id=\?/i.test(s)) {
        return [[{ n: state.persons.filter((r) => Number(r.person_id) === Number(params[0])).length }]];
      }
      if (/^INSERT INTO/i.test(s)) {
        const { table, row } = parseInsert(s, params);
        if (table === 'house') state.houses.push(row);
        else if (table === 'patient') state.patients.push(row);
        else if (table === 'ptcardno') state.ptcardnos.push(row);
        else if (table === 'person') state.persons.push(row);
        else if (table === 'survey_person_import_ledger') state.ledger.push(row);
        else throw new Error(`Unhandled insert table: ${table}`);
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unhandled SQL in mock DB: ${s}`);
    },
  };

  return db;
}

async function runTests() {
  // 1. DDL cleanliness check
  const ddl = fs.readFileSync(path.join(root, 'scripts/hosxp-new-person-ledger.sql'), 'utf8');
  assert.ok(!ddl.includes('--'), 'DDL must not contain -- comments');
  assert.ok(!ddl.includes(';'), 'DDL must not contain semicolons');
  assert.ok(ddl.includes('CREATE TABLE IF NOT EXISTS survey_person_import_ledger'));
  assert.ok(ddl.includes('UNIQUE KEY survey_person_cid (cid)'));
  assert.ok(ddl.includes('UNIQUE KEY survey_person_hn (hn)'));
  assert.ok(ddl.includes('ENGINE=InnoDB'));

  // 2. Preflight verify() checks
  const cfg = resolveConfig();
  const baseCatalog = {
    serials: [
      { name: 'PCU-HN', serial_no: 27461 },
      { name: 'person_id', serial_no: 31493 },
      { name: 'house_id', serial_no: 6298 },
    ],
    maxPatientHn: 27461,
    maxPersonId: 31493,
    maxHouseId: 6298,
    villages: [
      { village_id: 1, village_moo: '0' },
      { village_id: 15, village_moo: '14' },
    ],
    walkinHouses: [{ house_id: 4898, village_id: 1, address: '00' }],
    pttypes: [
      { pttype: '89', isuse: 'Y' },
      { pttype: 'WA', isuse: 'Y' },
    ],
    ledgerInstalled: true,
  };
  assert.deepEqual(verify(baseCatalog, cfg), {
    ...verify(baseCatalog, cfg),
    catalogVerified: true,
    ledgerInstalled: true,
    readyToWrite: true,
    issues: [],
  });

  const noLedger = verify({ ...baseCatalog, ledgerInstalled: false }, cfg);
  assert.equal(noLedger.catalogVerified, true);
  assert.equal(noLedger.readyToWrite, false);
  assert.deepEqual(noLedger.issues, ['LEDGER_NOT_INSTALLED']);

  const lagCatalog = verify(
    {
      ...baseCatalog,
      serials: [
        { name: 'PCU-HN', serial_no: 1356 },
        { name: 'person_id', serial_no: 31490 },
        { name: 'house_id', serial_no: 6298 },
      ],
    },
    cfg
  );
  assert.equal(lagCatalog.catalogVerified, false);
  assert.ok(lagCatalog.issues.includes('SERIAL_BEHIND_MAX:PCU-HN'));
  assert.ok(lagCatalog.issues.includes('SERIAL_BEHIND_MAX:person_id'));

  const noWalkinHouse = verify({ ...baseCatalog, walkinHouses: [] }, cfg);
  assert.equal(noWalkinHouse.catalogVerified, false);
  assert.ok(noWalkinHouse.issues.includes('MISSING_WALKIN_HOUSE:4898'));

  // 3. Helper unit tests
  assert.equal(normalizeHouseNo('บ้านเลขที่ ๐๓๓๔/๐๒'), '334/2');
  assert.equal(normalizeHouseNo('123-4'), '123/4');
  assert.deepEqual(parseAddressInts('334'), { addressInt: 334, addressInt2: 0 });
  assert.deepEqual(parseAddressInts('123/4'), { addressInt: 123, addressInt2: 4 });
  assert.deepEqual(parseAddressInts('123/4ก'), { addressInt: 123, addressInt2: 4 });
  assert.equal(formatHn(27462), '0027462');
  const testCid = makeValidCid('145990180636');
  assert.equal(maskCid(testCid), `1-xxxx-xxxxx-xx-${testCid[12]}`);

  // 4. Write flag guard
  assert.equal(writeEnabled({}, ['--write', '--confirm-new-person-write']), false);
  assert.equal(writeEnabled({ HOSXP_IMPORT_ENABLED: 'true' }, ['--write']), false);
  assert.equal(
    writeEnabled({ HOSXP_IMPORT_ENABLED: 'true' }, ['--write', '--confirm-new-person-write']),
    true
  );

  // 5A. Existing house (HN 0027461 style)
  {
    const db = makeMockDb();
    const res = await writeNewPerson(db, {
      person: {
        person_id: 'P-case-a',
        cid: testCid,
        title: 'ด.ญ.',
        fname: 'กุลิสรา',
        lname: 'วิศิษฏ์ศิลป์',
        birth_date: '2019-04-25',
        moo: '14',
        house: '334',
        residency_type: '3',
      },
      profile: {
        sex: '2',
        pttype: 'L2',
        hospmain: '11069',
        occupation: '906',
        residencyType: '3',
        allowCreateNewHouse: false,
      },
      now: () => new Date('2026-12-25T04:00:00Z'),
      cfg,
    });
    assert.equal(res.status, 'synced');
    assert.equal(res.hn, '0027462');
    assert.equal(res.hosxpPersonId, 31494);
    assert.equal(res.houseId, 3003);
    assert.equal(res.createdNewHouse, false);
    assert.equal(res.replayed, false);
    assert.equal(db.state.patients.length, 1);
    assert.equal(db.state.patients[0].citizenship, '99');
    assert.equal(db.state.patients[0].nationality, '99');
    assert.equal(db.state.patients[0].hn, '0027462');
    assert.equal(db.state.ptcardnos.length, 1);
    assert.equal(db.state.ptcardnos[0].cardtype, '01');
    assert.equal(db.state.persons.length, 1);
    assert.equal(db.state.persons[0].patient_link, 'Y');
    assert.equal(db.state.persons[0].patient_hn, '0027462');
    assert.equal(db.state.persons[0].house_regist_type_id, 3);
    assert.equal(db.state.persons[0].pttype_hospmain, '11069');
    assert.equal(db.state.ledger.length, 1);
    assert.equal(db.state.ledger[0].created_new_house, 'N');
    assert.equal(db.state.serials['PCU-HN'], 27462);
    assert.equal(db.state.serials.person_id, 31494);
    assert.equal(db.state.serials.house_id, 6298);
  }

  // 5B. Walk-in TypeArea 4
  {
    const db = makeMockDb();
    const walkinCid = makeValidCid('145990180637');
    const res = await writeNewPerson(db, {
      person: {
        person_id: 'P-case-b',
        cid: walkinCid,
        title: 'นาย',
        fname: 'ทดสอบ',
        lname: 'นอกเขต',
        birth_date: '1990-01-15',
        moo: '-',
        house: '-',
        residency_type: '4',
      },
      profile: {
        sex: '1',
        pttype: 'WA',
        residencyType: '4',
      },
      now: () => new Date('2026-12-25T04:00:00Z'),
      cfg,
    });
    assert.equal(res.houseId, 4898);
    assert.equal(res.villageId, 1);
    assert.equal(res.createdNewHouse, false);
    assert.equal(db.state.persons[0].has_house_regist, 'N');
    assert.equal(db.state.patients[0].pttype, 'WA');
  }

  // 5C. Hybrid missing house WITHOUT confirmation -> blocked, zero serials burned
  {
    const db = makeMockDb();
    const cidC = makeValidCid('145990180638');
    await assert.rejects(
      () =>
        writeNewPerson(db, {
          person: {
            person_id: 'P-case-c',
            cid: cidC,
            title: 'นาย',
            fname: 'บ้านใหม่',
            lname: 'ยังไม่ยืนยัน',
            birth_date: '1988-05-10',
            moo: '14',
            house: '999/1',
            residency_type: '1',
          },
          profile: {
            sex: '1',
            pttype: '89',
            residencyType: '1',
            allowCreateNewHouse: false,
          },
          now: () => new Date('2026-12-25T04:00:00Z'),
          cfg,
        }),
      (err) => err.message === 'HOUSE_NOT_FOUND_IN_HOSXP'
    );
    assert.equal(db.state.serials['PCU-HN'], 27461);
    assert.equal(db.state.serials.person_id, 31493);
    assert.equal(db.state.serials.house_id, 6298);
    assert.equal(db.state.patients.length, 0);
    assert.equal(db.state.houses.length, 2);
  }

  // 5D. Hybrid missing house WITH allowCreateNewHouse: true -> creates house with GPS
  {
    const db = makeMockDb();
    const cidD = makeValidCid('145990180639');
    const res = await writeNewPerson(db, {
      person: {
        person_id: 'P-case-d',
        cid: cidD,
        title: 'นาง',
        fname: 'บ้านปลูกใหม่',
        lname: 'ยืนยันแล้ว',
        birth_date: '1985-02-20',
        moo: '14',
        house: '999/2',
        residency_type: '1',
        latitude: 16.0531234,
        longitude: 103.6529876,
      },
      profile: {
        sex: '2',
        pttype: '89',
        residencyType: '1',
        allowCreateNewHouse: true,
      },
      now: () => new Date('2026-12-25T04:00:00Z'),
      cfg,
    });
    assert.equal(res.createdNewHouse, true);
    assert.equal(res.houseId, 6299);
    assert.equal(db.state.houses.length, 3);
    const newHouse = db.state.houses.find((h) => h.house_id === 6299);
    assert.equal(newHouse.village_id, 15);
    assert.equal(newHouse.address, '999/2');
    assert.equal(newHouse.address_int, 999);
    assert.equal(newHouse.address_int_2, 2);
    assert.equal(newHouse.latitude, 16.0531234);
    assert.equal(newHouse.longitude, 103.6529876);
    assert.equal(db.state.ledger[0].created_new_house, 'Y');
    assert.equal(db.state.persons[0].house_id, 6299);
  }

  // 5E. Duplicate CID already in HOSxP -> blocked, zero serials consumed
  {
    const cidE = makeValidCid('145990180640');
    const db = makeMockDb({
      patients: [{ hn: '0012345', cid: cidE, fname: 'เดิม', lname: 'มีอยู่แล้ว' }],
    });
    await assert.rejects(
      () =>
        writeNewPerson(db, {
          person: {
            person_id: 'P-case-e',
            cid: cidE,
            title: 'นาย',
            fname: 'เดิม',
            lname: 'มีอยู่แล้ว',
            birth_date: '1991-03-01',
            moo: '14',
            house: '334',
            residency_type: '3',
          },
          profile: { sex: '1', pttype: '89', residencyType: '3' },
          now: () => new Date('2026-12-25T04:00:00Z'),
          cfg,
        }),
      (err) => err.message === 'ALREADY_EXISTS_IN_HOSXP' && err.detail?.existingHn === '0012345'
    );
    assert.ok(formatConflictMessage('ALREADY_EXISTS_IN_HOSXP', { existingHn: '0012345' }).includes('0012345'));
    assert.equal(db.state.serials['PCU-HN'], 27461);
    assert.equal(db.state.serials.person_id, 31493);
  }

  // 5F. Idempotent replay + REPLAY_PAYLOAD_CHANGED guard
  {
    const db = makeMockDb();
    const cidF = makeValidCid('145990180641');
    const payload = {
      person: {
        person_id: 'P-case-f',
        cid: cidF,
        title: 'นาย',
        fname: 'ทดสอบ',
        lname: 'ซ้ำปลอดภัย',
        birth_date: '1992-07-07',
        moo: '14',
        house: '334',
        residency_type: '3',
      },
      profile: { sex: '1', pttype: '89', residencyType: '3' },
      now: () => new Date('2026-12-25T04:00:00Z'),
      cfg,
    };
    const first = await writeNewPerson(db, payload);
    const replay = await writeNewPerson(db, payload);
    assert.equal(replay.replayed, true);
    assert.equal(replay.hn, first.hn);
    assert.equal(db.state.serials['PCU-HN'], 27462);

    await assert.rejects(
      () =>
        writeNewPerson(db, {
          ...payload,
          person: { ...payload.person, fname: 'แก้ไขชื่อ' },
        }),
      (err) => err.message === 'REPLAY_PAYLOAD_CHANGED'
    );
  }

  // 6. Auto-reconciler tests
  {
    const seen = [];
    const r = await reconcile({
      source: {},
      config: {},
      held: new Set(['P-held']),
      limit: 5,
      fetchCandidatesFn: async () => ({
        candidates: [{ personId: 'P-held' }, { personId: 'P-ok' }, { personId: 'P-bad' }],
      }),
      runImportFn: async (_cfg, args) => {
        seen.push(args);
        if (args[0] === '--person=P-ok') return { mode: 'write', importedCount: 1, conflictCount: 0 };
        return { mode: 'write', importedCount: 0, conflictCount: 1 };
      },
    });
    assert.equal(seen.length, 2);
    assert.deepEqual(seen[0], ['--person=P-ok', '--write', '--confirm-new-person-write']);
    assert.deepEqual(r, { new_person_imported: 1, new_person_conflicts: 1 });

    const blocked = await reconcile({
      source: {},
      config: {},
      fetchCandidatesFn: async () => ({ candidates: [{ personId: 'P-1' }] }),
      runImportFn: async () => ({ mode: 'blocked', reason: 'LEDGER_NOT_INSTALLED' }),
    });
    assert.equal(blocked.new_person_blocked, 'LEDGER_NOT_INSTALLED');
  }

  // 7. Static safety guards & Babel parse checks
  const preflightSrc = fs.readFileSync(path.join(root, 'scripts/hosxp-new-person-preflight.cjs'), 'utf8');
  const importSrc = fs.readFileSync(path.join(root, 'scripts/hosxp-new-person-import.cjs'), 'utf8');
  const autoSrc = fs.readFileSync(path.join(root, 'scripts/hosxp-fit-auto.cjs'), 'utf8');
  assert.ok(preflightSrc.includes("SET NAMES utf8mb4"));
  assert.ok(importSrc.includes("SET NAMES utf8mb4"));
  assert.ok(autoSrc.includes("hosxp-new-person-auto.cjs"));
  assert.ok(importSrc.includes("hosxp_registry_link"));

  // Ensure activity_logs payloads in importer never include raw cid field
  const logFnMatch = importSrc.match(/await logQueueStatus\([\s\S]*?\}\);/g) || [];
  assert.ok(logFnMatch.length >= 2, 'Expected both synced and failed status logs');
  for (const call of logFnMatch) {
    assert.ok(!/\bcid\s*:/.test(call), `Raw cid found in logQueueStatus payload: ${call}`);
  }

  // Parse updated UI & route with Babel
  const babel = require('next/dist/compiled/babel/core');
  for (const rel of ['components/NewPersonHosxpQueue.jsx', 'app/api/hosxp-new-person/route.js']) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    babel.parseSync(src, { filename: rel, presets: [require.resolve('next/babel')] });
  }

  // Confirm preflight script loads cleanly as syntax check
  execFileSync(process.execPath, ['--check', path.join(root, 'scripts/hosxp-new-person-import.cjs')]);
  execFileSync(process.execPath, ['--check', path.join(root, 'scripts/hosxp-new-person-preflight.cjs')]);
  execFileSync(process.execPath, ['--check', path.join(root, 'scripts/hosxp-new-person-auto.cjs')]);

  console.log('PASS: hosxp-new-person-phase2');
}

runTests().catch((err) => {
  console.error('FAIL:', err);
  process.exitCode = 1;
});
