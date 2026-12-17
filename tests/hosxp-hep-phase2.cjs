const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const babel = require('next/dist/compiled/babel/core');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const hepCfg = require('../scripts/hosxp-hep-config.cjs');
const preflight = require('../scripts/hosxp-hep-preflight.cjs');
const writer = require('../scripts/hosxp-hep-writer.cjs');
const importer = require('../scripts/hosxp-hep-import.cjs');
const hepAuto = require('../scripts/hosxp-hep-auto.cjs');

const VALID_CID = '1102001306200';

function makeFakeMysql({
  personRow = {
    person_id: 901,
    cid: VALID_CID,
    fname: 'ทดสอบ',
    lname: 'ไวรัส',
    birthdate: '1980-05-10',
    sex: '1',
    death: 'N',
    person_discharge_id: 9,
    patient_hn: '0009001',
  },
  patientRow = {
    hn: '0009001',
    cid: VALID_CID,
    fname: 'ทดสอบ',
    lname: 'ไวรัส',
    birthday: '1980-05-10',
    sex: '1',
    death: 'N',
  },
  existingLabCodes = [],
  existingFeeCodes = [],
  existingPpCodes = [],
  existingLedgerViruses = [],
  inactivePpCodes = [],
  brokenBillcode = null,
  failTable = null,
  collision = false,
  mismatch = false,
} = {}) {
  let saved = {};
  let current = {};
  let savedSerial = 2000;
  let serialCounter = 2000;
  let commits = 0;
  let rollbacks = 0;
  let releaseCount = 0;

  return {
    get state() {
      return saved;
    },
    get commits() {
      return commits;
    },
    get rollbacks() {
      return rollbacks;
    },
    get releaseCount() {
      return releaseCount;
    },
    async beginTransaction() {
      current = structuredClone(saved);
      serialCounter = savedSerial;
    },
    async commit() {
      saved = structuredClone(current);
      savedSerial = serialCounter;
      commits += 1;
    },
    async rollback() {
      current = structuredClone(saved);
      serialCounter = savedSerial;
      rollbacks += 1;
    },
    async end() {},
    async query(sql) {
      if (sql.startsWith('SET NAMES') || sql.startsWith('START TRANSACTION')) {
        return [[]];
      }
      throw new Error('UNHANDLED_QUERY ' + sql);
    },
    async execute(sql, args = []) {
      if (sql.startsWith('SELECT GET_LOCK')) return [[{ ok: 1 }]];
      if (sql.startsWith('SELECT RELEASE_LOCK')) {
        releaseCount += 1;
        return [[{ ok: 1 }]];
      }

      if (sql.startsWith('SELECT * FROM survey_hep_import_ledger WHERE person_id=?')) {
        const list = (current.survey_hep_import_ledger || []).filter((r) => r.person_id === args[0]);
        return [list];
      }
      if (sql.startsWith('SELECT ledger_key,virus_type,vn,lab_result,pp_special_code FROM survey_hep_import_ledger')) {
        const list = (saved.survey_hep_import_ledger || []).filter((r) => r.person_id === args[0]);
        return [list];
      }
      if (sql.startsWith('SELECT DISTINCT virus_type FROM survey_hep_import_ledger WHERE hn=?')) {
        const fromLedger = (current.survey_hep_import_ledger || [])
          .filter((r) => r.hn === args[0])
          .map((r) => ({ virus_type: r.virus_type }));
        const preseeded = existingLedgerViruses.map((v) => ({ virus_type: v }));
        return [[...preseeded, ...fromLedger]];
      }

      if (sql.startsWith('SELECT hn FROM patient WHERE cid=? FOR UPDATE')) return [[]];
      if (sql.startsWith('SELECT person_id FROM person WHERE cid=? FOR UPDATE')) return [[]];

      if (sql.startsWith('SELECT person_id,cid,fname,lname,birthdate')) {
        return [personRow ? [personRow] : []];
      }
      if (sql.startsWith('SELECT hn,cid,fname,lname,birthday')) {
        return [patientRow ? [patientRow] : []];
      }

      if (sql.startsWith('SELECT DISTINCT lo.lab_items_code FROM lab_head')) {
        const fromSaved = [];
        for (const h of current.lab_head || []) {
          if (h.hn === args[0]) {
            for (const lo of current.lab_order || []) {
              if (lo.lab_order_number === h.lab_order_number) {
                fromSaved.push({ lab_items_code: lo.lab_items_code });
              }
            }
          }
        }
        return [[...existingLabCodes.map((c) => ({ lab_items_code: c })), ...fromSaved]];
      }

      if (sql.startsWith('SELECT DISTINCT icode FROM opitemrece')) {
        const fromSaved = (current.opitemrece || [])
          .filter((r) => r.hn === args[0])
          .map((r) => ({ icode: r.icode }));
        return [[...existingFeeCodes.map((c) => ({ icode: c })), ...fromSaved]];
      }

      if (sql.startsWith('SELECT DISTINCT t.pp_special_code FROM pp_special')) {
        const fromSaved = [];
        for (const p of current.pp_special || []) {
          const ov = (current.ovst || []).find((o) => o.vn === p.vn);
          if (ov && ov.hn === args[0]) {
            fromSaved.push({ pp_special_code: p.pp_special_code });
          }
        }
        return [[...existingPpCodes.map((c) => ({ pp_special_code: c })), ...fromSaved]];
      }

      if (sql.startsWith('SELECT pttype,pcode,paidst,isuse FROM pttype')) {
        return [[{ pttype: 'PP', pcode: 'UC', paidst: '02', isuse: 'Y' }]];
      }
      if (sql.startsWith('SELECT pp_special_service_place_type_id FROM pp_special_service_place_type')) {
        return [[{ pp_special_service_place_type_id: args[0] }]];
      }

      if (sql.startsWith('SELECT lab_items_name,lab_items_group,active_status,icode,possible_value FROM lab_items')) {
        const code = Number(args[0]);
        if (code === 10215) {
          return [[{
            lab_items_name: '07HBsAg Rapid test',
            lab_items_group: 1,
            active_status: 'Y',
            icode: '3905559',
            possible_value: 'Negative\r\nPositive',
          }]];
        }
        if (code === 10216) {
          return [[{
            lab_items_name: '07HCV Rapid test',
            lab_items_group: 1,
            active_status: 'Y',
            icode: '3905560',
            possible_value: 'Negative\r\nPositive',
          }]];
        }
        return [[]];
      }
      if (sql.startsWith('SELECT lab_items_group_name FROM lab_items_group')) {
        return [[{ lab_items_group_name: 'HEMATOLOGY' }]];
      }

      if (sql.startsWith('SELECT name,price,income,istatus,paidst,unitcost,billcode,nhso_adp_type_id,nhso_adp_code FROM nondrugitems')) {
        const icode = String(args[0]);
        if (icode === '3905559') {
          return [[{
            name: 'HBV screen',
            price: 50,
            income: '07',
            istatus: 'Y',
            paidst: '02',
            unitcost: 50,
            billcode: brokenBillcode === icode ? '99999' : '36318',
            nhso_adp_type_id: 15,
            nhso_adp_code: '36318',
          }]];
        }
        if (icode === '3905560') {
          return [[{
            name: 'HCV screen',
            price: 50,
            income: '07',
            istatus: 'Y',
            paidst: '02',
            unitcost: 50,
            billcode: brokenBillcode === icode ? '99999' : '351425',
            nhso_adp_type_id: 15,
            nhso_adp_code: '351425',
          }]];
        }
        return [[]];
      }

      if (sql.startsWith('SELECT pp_special_type_id FROM pp_special_type')) {
        const code = String(args[0]);
        if (inactivePpCodes.includes(code)) return [[]];
        const map = { '1B0100': 296, '1B0101': 297, '1B0110': 294, '1B0111': 295 };
        return map[code] ? [[{ pp_special_type_id: map[code] }]] : [[]];
      }

      if (sql.startsWith('SELECT count(*) n FROM ovst WHERE vn=?')) {
        return [[{ n: collision ? 1 : 0 }]];
      }
      if (sql.startsWith('SELECT TIMESTAMPDIFF')) {
        return [[{ y: 46, m: 7, d: 10 }]];
      }
      if (sql.startsWith('SELECT serial_no FROM serial')) {
        serialCounter += 1;
        return [[{ serial_no: serialCounter }]];
      }
      if (sql.startsWith('UPDATE serial SET serial_no=?')) {
        return [{ affectedRows: 1 }];
      }

      if (sql.startsWith('INSERT INTO')) {
        const table = sql.match(/`([^`]+)`/)[1];
        if (table === failTable) throw new Error('INJECTED_FAILURE_' + table);
        const keys = [...sql.slice(sql.indexOf('('), sql.indexOf(')')).matchAll(/`([^`]+)`/g)].map(
          (m) => m[1]
        );
        const row = Object.fromEntries(keys.map((k, i) => [k, args[i]]));
        current[table] = current[table] || [];
        current[table].push(row);
        return [{ affectedRows: 1 }];
      }

      if (sql.startsWith('SELECT vn,hn,vstdate,pttype,doctor,spclty,main_dep FROM ovst WHERE vn=?')) {
        const list = (current.ovst || []).filter((r) => r.vn === args[0]);
        return [list];
      }
      if (sql.includes('(SELECT count(*) FROM opdscreen')) {
        const vn = args[0];
        const screen = (current.opdscreen || []).filter((r) => r.vn === vn && String(r.cc || '').trim()).length;
        const dx = (current.ovstdiag || []).filter((r) => r.vn === vn && r.icd10 === args[2] && r.diagtype === '1').length;
        const seq = (current.ovst_seq || []).filter((r) => r.vn === vn).length;
        const pttype = (current.visit_pttype || []).filter((r) => r.vn === vn && r.pttype === args[5]).length;
        return [[{ screen, dx, seq, pttype }]];
      }
      if (sql.startsWith('SELECT hn,pdx,pttype,income,item_money,uc_money,inc_nondrug FROM vn_stat WHERE vn=?')) {
        const list = (current.vn_stat || []).filter((r) => r.vn === args[0]);
        if (mismatch && list[0]) return [[{ ...list[0], income: 999 }]];
        return [list];
      }
      if (sql.startsWith('SELECT vn,hn,order_date,item_count FROM lab_head WHERE lab_order_number=?')) {
        const list = (current.lab_head || []).filter(
          (r) => Number(r.lab_order_number) === Number(args[0]) && r.vn === args[1]
        );
        return [list];
      }
      if (sql.startsWith('SELECT lab_items_code,lab_order_result FROM lab_order WHERE lab_order_number=?')) {
        const list = (current.lab_order || []).filter(
          (r) => Number(r.lab_order_number) === Number(args[0])
        );
        return [list];
      }
      if (sql.startsWith('SELECT icode,qty,sum_price,pttype FROM opitemrece WHERE vn=?')) {
        const list = (current.opitemrece || []).filter((r) => r.vn === args[0]);
        return [list];
      }
      if (sql.startsWith('SELECT pp_special_code,doctor,dest_hospcode,pp_special_service_place_type_id FROM pp_special WHERE vn=?')) {
        const list = (current.pp_special || []).filter((r) => r.vn === args[0]);
        return [list];
      }

      throw new Error('UNHANDLED_SQL ' + sql);
    },
  };
}

function makeGoodCatalog(overrides = {}) {
  return {
    department: [{ department: 'ฝ่ายส่งเสริมสุขภาพ' }],
    specialty: [{ name: 'อื่นๆ' }],
    doctor: [{ name: 'กฤตพล', active: 'Y' }],
    diagnosis: [{ code: 'Z115' }],
    pttype: [{ pttype: 'PP', isuse: 'Y', paidst: '02' }],
    servicePlaces: [
      { pp_special_service_place_type_id: 1 },
      { pp_special_service_place_type_id: 2 },
    ],
    labs: [
      {
        lab_items_code: 10215,
        active_status: 'Y',
        icode: '3905559',
        possible_value: 'Negative\r\nPositive',
        lab_items_group_name: 'HEMATOLOGY',
      },
      {
        lab_items_code: 10216,
        active_status: 'Y',
        icode: '3905560',
        possible_value: 'Negative\r\nPositive',
        lab_items_group_name: 'HEMATOLOGY',
      },
    ],
    fees: [
      {
        icode: '3905559',
        istatus: 'Y',
        price: 50,
        income: '07',
        paidst: '02',
        billcode: '36318',
        nhso_adp_type_id: 15,
        nhso_adp_code: '36318',
      },
      {
        icode: '3905560',
        istatus: 'Y',
        price: 50,
        income: '07',
        paidst: '02',
        billcode: '351425',
        nhso_adp_type_id: 15,
        nhso_adp_code: '351425',
      },
    ],
    ppTypes: [
      { pp_special_code: '1B0100', is_active: 'Y' },
      { pp_special_code: '1B0101', is_active: 'Y' },
      { pp_special_code: '1B0110', is_active: 'Y' },
      { pp_special_code: '1B0111', is_active: 'Y' },
    ],
    serials: [
      { name: 'lab_order_number', serial_no: 500 },
      { name: 'ovst_diag_id', serial_no: 600 },
      { name: 'ovst_seq_id', serial_no: 700 },
      { name: 'pp_special_id', serial_no: 800 },
    ],
    engines: [
      ...preflight.REQUIRED_TABLES.map((t) => ({ table_name: t, engine: 'InnoDB' })),
      { table_name: 'survey_hep_import_ledger', engine: 'InnoDB' },
    ],
    ...overrides,
  };
}

function makeFakeSupabase({
  syncLogs = [],
  detailLogs = [],
  s4TableError = null,
  s4TableRows = [],
  s4FallbackLogs = [],
  popRows = [],
  dupCidRows = [],
  batches = [],
  snapshotRows = [],
  insertedLogs = [],
} = {}) {
  return {
    from(table) {
      const filters = {};
      const builder = {
        select() { return builder; },
        eq(col, val) { filters[col] = val; return builder; },
        in(col, vals) { filters[`in:${col}`] = vals; return builder; },
        not() { return builder; },
        order() { return builder; },
        limit() { return builder; },
        async insert(rows) {
          insertedLogs.push(...rows);
          return { data: rows, error: null };
        },
        then(resolve) {
          if (table === 'activity_logs') {
            let rows = [];
            if (filters.action === 'HEP_HOSXP_SYNC') rows = syncLogs;
            else if (filters.action === 'HEP_SCREENING_DETAIL') rows = detailLogs;
            else if (filters.action === 'SCREENING_2570') rows = s4FallbackLogs;
            if (filters.target_id) rows = rows.filter((r) => r.target_id === filters.target_id);
            if (filters['in:target_id']) rows = rows.filter((r) => filters['in:target_id'].includes(r.target_id));
            return resolve({ data: rows, error: null });
          }
          if (table === 'annual_health_screenings_2570') {
            if (s4TableError) return resolve({ data: null, error: s4TableError });
            return resolve({ data: s4TableRows, error: null });
          }
          if (table === 'population') {
            const cids = filters['in:cid'];
            if (cids) {
              return resolve({ data: dupCidRows.length ? dupCidRows : popRows, error: null });
            }
            return resolve({ data: popRows, error: null });
          }
          if (table === 'hosxp_review_batches') return resolve({ data: batches, error: null });
          if (table === 'hosxp_review_snapshot') return resolve({ data: snapshotRows, error: null });
          return resolve({ data: [], error: null });
        },
      };
      return builder;
    },
  };
}

async function run() {
  // 1. Syntax check new/updated files
  for (const rel of [
    'scripts/hosxp-hep-config.cjs',
    'scripts/hosxp-hep-preflight.cjs',
    'scripts/hosxp-hep-writer.cjs',
    'scripts/hosxp-hep-import.cjs',
    'scripts/hosxp-hep-auto.cjs',
    'scripts/hosxp-fit-auto.cjs',
  ]) {
    execFileSync(process.execPath, ['--check', path.join(root, rel)]);
  }
  babel.parseSync(read('components/HepScreeningHosxpQueue.jsx'), {
    filename: 'HepScreeningHosxpQueue.jsx',
    presets: ['next/babel'],
    sourceType: 'module',
  });

  // Ledger SQL must be comment-free & semicolon-free for HOSxP SQL Query Exec
  const ledgerSql = read('scripts/hosxp-hep-ledger.sql');
  assert(!ledgerSql.includes('--'), 'ledger sql must not contain -- comments');
  assert(!ledgerSql.includes(';'), 'ledger sql must not contain ;');
  assert(ledgerSql.includes('survey_hep_import_ledger') && ledgerSql.includes('ENGINE=InnoDB'));

  // 2. Config & polarity verification
  assert.equal(hepCfg.normalizeVirusResult('ลบ'), 'negative');
  assert.equal(hepCfg.normalizeVirusResult('บวก'), 'positive');
  const dual = hepCfg.buildRequestedViruses({ hbvResult: 'positive', hcvResult: 'negative' });
  assert.equal(dual.length, 2);
  assert.deepEqual(
    dual.map((v) => ({ virus: v.virus, labResult: v.labResult, ppCode: v.ppCode, price: v.price })),
    [
      { virus: 'HBV', labResult: 'Positive', ppCode: '1B0100', price: 50 },
      { virus: 'HCV', labResult: 'Negative', ppCode: '1B0111', price: 50 },
    ]
  );

  // 3. Preflight verify()
  const okPre = preflight.verify(makeGoodCatalog());
  assert.equal(okPre.catalogVerified, true);
  assert.equal(okPre.ledgerInstalled, true);
  assert.equal(okPre.readyToWrite, true);
  assert.deepEqual(okPre.issues, []);

  const missingLedger = preflight.verify(
    makeGoodCatalog({
      engines: preflight.REQUIRED_TABLES.map((t) => ({ table_name: t, engine: 'InnoDB' })),
    })
  );
  assert.equal(missingLedger.catalogVerified, true);
  assert.equal(missingLedger.ledgerInstalled, false);
  assert.equal(missingLedger.readyToWrite, false);

  const badFee = preflight.verify(
    makeGoodCatalog({
      fees: [
        {
          icode: '3905559',
          istatus: 'Y',
          price: 50,
          income: '07',
          paidst: '02',
          billcode: 'WRONG',
          nhso_adp_type_id: 15,
          nhso_adp_code: '36318',
        },
      ],
    })
  );
  assert.equal(badFee.catalogVerified, false);
  assert(badFee.issues.includes('FEE_ITEM_BILLING_HBV_3905559'));
  assert(badFee.issues.includes('FEE_ITEM_HCV_3905560'));

  // 4. Writer tests (Mock InnoDB)
  const samplePerson = {
    person_id: '0009001',
    cid: VALID_CID,
    fname: 'ทดสอบ',
    lname: 'ไวรัส',
    birth_date: '1980-05-10',
  };
  const fixedNow = () => new Date('2026-12-17T03:05:10Z'); // 10:05:10 BKK

  // 4a. Dual HBV Positive + HCV Negative (100 baht)
  {
    const db = makeFakeMysql();
    const res = await writer.writeHepVisit(db, {
      person: samplePerson,
      screenDate: '2026-12-15',
      hbvResult: 'positive',
      hcvResult: 'negative',
      servicePlaceTypeId: 2,
      now: fixedNow,
    });
    assert.equal(res.replayed, false);
    assert.deepEqual(res.writtenViruses, ['HBV', 'HCV']);
    assert.deepEqual(res.ppCodes, ['1B0100', '1B0111']);
    assert.equal(res.totalFee, 100);
    assert.equal(db.commits, 1);
    assert.equal(db.state.lab_head.length, 1);
    assert.equal(db.state.lab_head[0].item_count, 2);
    assert.equal(db.state.lab_order.length, 2);
    assert.equal(db.state.opitemrece.length, 2);
    assert.equal(db.state.pp_special.length, 2);
    assert.equal(db.state.vn_stat[0].income, 100);
    assert.equal(db.state.vn_stat[0].pdx, 'Z115');
    assert.equal(db.state.survey_hep_import_ledger.length, 2);

    // Idempotent replay with exact payload
    const replay = await writer.writeHepVisit(db, {
      person: samplePerson,
      screenDate: '2026-12-15',
      hbvResult: 'positive',
      hcvResult: 'negative',
      servicePlaceTypeId: 2,
      now: fixedNow,
    });
    assert.equal(replay.replayed, true);
    assert.equal(db.state.ovst.length, 1);
    assert.equal(db.state.survey_hep_import_ledger.length, 2);

    // Replay with changed result must fail REPLAY_PAYLOAD_CHANGED
    await assert.rejects(
      () =>
        writer.writeHepVisit(db, {
          person: samplePerson,
          screenDate: '2026-12-15',
          hbvResult: 'negative',
          hcvResult: 'negative',
          servicePlaceTypeId: 2,
          now: fixedNow,
        }),
      /REPLAY_PAYLOAD_CHANGED/
    );
  }

  // 4b. Single HBV (50 baht) then later append HCV (50 baht, skips HBV)
  {
    const db = makeFakeMysql();
    const r1 = await writer.writeHepVisit(db, {
      person: samplePerson,
      screenDate: '2026-12-15',
      hbvResult: 'negative',
      hcvResult: '',
      servicePlaceTypeId: 1,
      now: () => new Date('2026-12-17T03:05:10Z'),
    });
    assert.deepEqual(r1.writtenViruses, ['HBV']);
    assert.deepEqual(r1.ppCodes, ['1B0101']);
    assert.equal(r1.totalFee, 50);

    const r2 = await writer.writeHepVisit(db, {
      person: samplePerson,
      screenDate: '2026-12-15',
      hbvResult: 'negative',
      hcvResult: 'positive',
      servicePlaceTypeId: 1,
      now: () => new Date('2026-12-17T03:05:20Z'),
    });
    assert.deepEqual(r2.writtenViruses, ['HCV']);
    assert.deepEqual(r2.skippedViruses, ['HBV']);
    assert.deepEqual(r2.ppCodes, ['1B0110']);
    assert.equal(r2.totalFee, 50);
    assert.equal(db.state.survey_hep_import_ledger.length, 2);
  }

  // 4c. Partial lifetime skip when HBV exists in old HOSxP pp_special or lab_order
  {
    const db = makeFakeMysql({ existingPpCodes: ['1B0101'] });
    const res = await writer.writeHepVisit(db, {
      person: samplePerson,
      screenDate: '2026-12-16',
      hbvResult: 'negative',
      hcvResult: 'negative',
      now: fixedNow,
    });
    assert.deepEqual(res.writtenViruses, ['HCV']);
    assert.deepEqual(res.skippedViruses, ['HBV']);
    assert.deepEqual(res.ppCodes, ['1B0111']);
    assert.equal(res.totalFee, 50);
    assert.equal(db.state.vn_stat[0].income, 50);
  }

  // 4d. ALL_HEP_ALREADY_EXIST when both viruses already exist lifetime
  {
    const db = makeFakeMysql({ existingLabCodes: [10215, 10216] });
    await assert.rejects(
      () =>
        writer.writeHepVisit(db, {
          person: samplePerson,
          screenDate: '2026-12-16',
          hbvResult: 'negative',
          hcvResult: 'positive',
          now: fixedNow,
        }),
      /ALL_HEP_ALREADY_EXIST/
    );
  }

  // 4e. Atomic rollback on failTable
  {
    const db = makeFakeMysql({ failTable: 'pp_special' });
    await assert.rejects(
      () =>
        writer.writeHepVisit(db, {
          person: samplePerson,
          screenDate: '2026-12-15',
          hbvResult: 'negative',
          hcvResult: 'negative',
          now: fixedNow,
        }),
      /INJECTED_FAILURE_pp_special/
    );
    assert.equal(db.commits, 0);
    assert.equal(db.rollbacks, 1);
    assert.equal(db.releaseCount, 1);
    assert.equal(db.state.ovst, undefined);
    assert.equal(db.state.survey_hep_import_ledger, undefined);
  }

  // 4f. Safety gates
  await assert.rejects(
    () =>
      writer.writeHepVisit(makeFakeMysql(), {
        person: { ...samplePerson, person_id: 'P-123' },
        screenDate: '2026-12-15',
        hbvResult: 'negative',
        now: fixedNow,
      }),
    /TEMP_PERSON_NOT_ALLOWED/
  );
  await assert.rejects(
    () =>
      writer.writeHepVisit(makeFakeMysql(), {
        person: { ...samplePerson, cid: '1234567890123' },
        screenDate: '2026-12-15',
        hbvResult: 'negative',
        now: fixedNow,
      }),
    /INVALID_CID/
  );
  await assert.rejects(
    () =>
      writer.writeHepVisit(
        makeFakeMysql({
          patientRow: {
            hn: '0009001',
            cid: VALID_CID,
            fname: 'ทดสอบ',
            lname: 'ไวรัส',
            birthday: '1980-05-10',
            sex: '1',
            death: 'Y',
          },
        }),
        {
          person: samplePerson,
          screenDate: '2026-12-15',
          hbvResult: 'negative',
          now: fixedNow,
        }
      ),
    /DECEASED_REQUIRES_REVIEW/
  );
  await assert.rejects(
    () =>
      writer.writeHepVisit(makeFakeMysql(), {
        person: { ...samplePerson, fname: 'คนละชื่อ' },
        screenDate: '2026-12-15',
        hbvResult: 'negative',
        now: fixedNow,
      }),
    /IDENTITY_REQUIRES_REVIEW/
  );
  await assert.rejects(
    () =>
      writer.writeHepVisit(makeFakeMysql({ collision: true }), {
        person: samplePerson,
        screenDate: '2026-12-15',
        hbvResult: 'negative',
        now: fixedNow,
      }),
    /VN_COLLISION_RETRY/
  );
  await assert.rejects(
    () =>
      writer.writeHepVisit(makeFakeMysql({ inactivePpCodes: ['1B0101'] }), {
        person: samplePerson,
        screenDate: '2026-12-15',
        hbvResult: 'negative',
        now: fixedNow,
      }),
    /PP_MAPPING_CHANGED/
  );
  await assert.rejects(
    () =>
      writer.writeHepVisit(makeFakeMysql({ brokenBillcode: '3905559' }), {
        person: samplePerson,
        screenDate: '2026-12-15',
        hbvResult: 'negative',
        now: fixedNow,
      }),
    /HEP_BILLING_MAPPING_CHANGED/
  );
  await assert.rejects(
    () =>
      writer.writeHepVisit(makeFakeMysql({ mismatch: true }), {
        person: samplePerson,
        screenDate: '2026-12-15',
        hbvResult: 'negative',
        now: fixedNow,
      }),
    /READBACK_MISMATCH/
  );

  // 5. CLI Importer tests (writeEnabled, blocked, PGRST205 fallback, dry-run, write, lan_conflict)
  assert.equal(importer.writeEnabled({ HOSXP_IMPORT_ENABLED: 'true' }, ['--write']), false);
  assert.equal(
    importer.writeEnabled(
      { HOSXP_IMPORT_ENABLED: 'true' },
      ['--write', '--confirm-hep-write']
    ),
    true
  );

  const validConfig = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test_key_00000000000000',
    HOSXP_IMPORT_ENABLED: 'true',
  };

  // Blocked if ledger not installed
  const blockedRes = await importer.runImport(
    validConfig,
    ['--all-approved', '--write', '--confirm-hep-write'],
    {
      inspectCatalog: async () => ({
        catalogVerified: true,
        ledgerInstalled: false,
        mappingVersion: hepCfg.mappingVersion,
      }),
    }
  );
  assert.equal(blockedRes.mode, 'blocked');
  assert.equal(blockedRes.reason, 'LEDGER_TABLE_NOT_INSTALLED');

  // PGRST205 fallback from SCREENING_2570 + dry-run + write + acknowledge
  const insertedLogs = [];
  const sourcePgrst = makeFakeSupabase({
    syncLogs: [
      {
        id: 1,
        target_id: '0009001',
        username: 'staff1',
        created_at: '2026-12-17T01:00:00Z',
        details: JSON.stringify({ status: 'approved_for_lan', approvedBy: 'staff1' }),
      },
    ],
    s4TableError: { code: 'PGRST205', message: 'table missing' },
    s4FallbackLogs: [
      {
        id: 2,
        target_id: '0009001',
        username: 'staff1',
        created_at: '2026-12-15T01:00:00Z',
        details: JSON.stringify({
          fiscalYear: 2570,
          screenDate: '2026-12-15',
          formData: { s4: { hbvResult: 'negative', hbcResult: 'positive' } },
        }),
      },
    ],
    popRows: [samplePerson],
    insertedLogs,
  });

  const dryRes = await importer.runImport(validConfig, ['--person=0009001'], {
    inspectCatalog: async () => okPre,
    source: sourcePgrst,
    db: makeFakeMysql(),
  });
  assert.equal(dryRes.mode, 'dry_run');
  assert.equal(dryRes.results[0].status, 'READY_TO_IMPORT');
  assert.deepEqual(dryRes.results[0].ppCodes, ['1B0101', '1B0110']);
  assert.equal(dryRes.results[0].estimatedPrice, 100);

  const dbWrite = makeFakeMysql();
  const writeRes = await importer.runImport(
    validConfig,
    ['--person=0009001', '--write', '--confirm-hep-write'],
    {
      inspectCatalog: async () => okPre,
      source: sourcePgrst,
      db: dbWrite,
    }
  );
  assert.equal(writeRes.mode, 'write');
  assert.equal(writeRes.importedCount, 1);
  assert.equal(writeRes.results[0].status, 'synced');
  assert.equal(insertedLogs.length, 1);
  const ack = JSON.parse(insertedLogs[0].details);
  assert.equal(ack.status, 'synced');
  assert.equal(ack.source, 'lan_auto');
  assert.equal(ack.totalFee, 100);

  // Conflict acknowledgement (ALL_HEP_ALREADY_EXIST)
  const conflictLogs = [];
  const sourceConflict = makeFakeSupabase({
    syncLogs: [
      {
        id: 1,
        target_id: '0009001',
        username: 'staff1',
        created_at: '2026-12-17T01:00:00Z',
        details: JSON.stringify({ status: 'approved_for_lan' }),
      },
    ],
    detailLogs: [
      {
        id: 3,
        target_id: '0009001',
        username: 'staff1',
        created_at: '2026-12-15T01:00:00Z',
        details: JSON.stringify({
          hbvResult: 'negative',
          hcvResult: 'negative',
          screenDate: '2026-12-15',
          servicePlaceTypeId: 2,
        }),
      },
    ],
    popRows: [samplePerson],
    insertedLogs: conflictLogs,
  });
  const conflictRes = await importer.runImport(
    validConfig,
    ['--person=0009001', '--write', '--confirm-hep-write'],
    {
      inspectCatalog: async () => okPre,
      source: sourceConflict,
      db: makeFakeMysql({ existingLabCodes: [10215, 10216] }),
    }
  );
  assert.equal(conflictRes.conflictCount, 1);
  assert.equal(conflictRes.results[0].errorCode, 'ALL_HEP_ALREADY_EXIST');
  assert.equal(JSON.parse(conflictLogs[0].details).status, 'lan_conflict');

  // 6. Auto-sync reconcile tests
  let autoCalls = 0;
  const zeroAuto = await hepAuto.reconcile({
    source: {},
    config: validConfig,
    fetchCandidatesFn: async () => ({ candidates: [] }),
    runImportFn: async () => {
      autoCalls += 1;
      return {};
    },
  });
  assert.equal(autoCalls, 0);
  assert.deepEqual(zeroAuto, { hep_imported: 0, hep_conflicts: 0 });

  const calledPids = [];
  const mixedAuto = await hepAuto.reconcile({
    source: {},
    config: validConfig,
    held: new Set(['P-HELD']),
    fetchCandidatesFn: async () => ({
      candidates: [{ personId: 'P-HELD' }, { personId: '0009001' }, { personId: '0009002' }],
    }),
    runImportFn: async (_cfg, args) => {
      calledPids.push(args[0]);
      if (args[0] === '--person=0009001') return { mode: 'write', importedCount: 1, conflictCount: 0 };
      return { mode: 'write', importedCount: 0, conflictCount: 1 };
    },
  });
  assert.deepEqual(calledPids, ['--person=0009001', '--person=0009002']);
  assert.deepEqual(mixedAuto, { hep_imported: 1, hep_conflicts: 1 });

  const blockedAuto = await hepAuto.reconcile({
    source: {},
    config: validConfig,
    fetchCandidatesFn: async () => ({ candidates: [{ personId: '0009001' }] }),
    runImportFn: async () => ({ mode: 'blocked', reason: 'LEDGER_TABLE_NOT_INSTALLED' }),
  });
  assert.equal(blockedAuto.hep_blocked, 'LEDGER_TABLE_NOT_INSTALLED');

  console.log('PASS: hosxp-hep-phase2');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
