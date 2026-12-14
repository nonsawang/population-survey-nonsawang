const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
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

function makeFakeMysql({
  personRow = null,
  patientRow = null,
  existingFyCodes = [],
  sameDayVisits = [],
  pttypes = { '89': 'Y', PP: 'Y' },
  inactivePpCodes = [],
  failTable = null,
  collision = false,
  mismatch = false,
  hnLedgerExists = false,
} = {}) {
  let saved = {};
  let current = {};
  let commits = 0;
  let rollbacks = 0;
  let inserts = 0;
  let serialCounter = 1000;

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
    get inserts() {
      return inserts;
    },
    async beginTransaction() {
      current = structuredClone(saved);
    },
    async commit() {
      saved = structuredClone(current);
      commits += 1;
    },
    async rollback() {
      current = structuredClone(saved);
      rollbacks += 1;
    },
    async query(sql) {
      if (sql.startsWith('SET NAMES') || sql.startsWith('START TRANSACTION')) {
        return [[]];
      }
      throw new Error('UNHANDLED_QUERY ' + sql);
    },
    async execute(sql, args = []) {
      if (sql.startsWith('SELECT GET_LOCK')) return [[{ ok: 1 }]];
      if (sql.startsWith('SELECT RELEASE_LOCK')) return [[{ ok: 1 }]];

      if (sql.startsWith('SELECT * FROM survey_screening2570_ledger WHERE job_key=?')) {
        const list = (current.survey_screening2570_ledger || []).filter((r) => r.job_key === args[0]);
        return [list];
      }
      if (sql.startsWith('SELECT job_key,vn,visit_mode,written_codes,skipped_codes FROM survey_screening2570_ledger')) {
        const list = (saved.survey_screening2570_ledger || []).filter((r) => r.job_key === args[0]);
        return [list];
      }
      if (sql.startsWith('SELECT job_key FROM survey_screening2570_ledger WHERE hn=?')) {
        if (hnLedgerExists) return [[{ job_key: '2570:OTHER' }]];
        const list = (current.survey_screening2570_ledger || []).filter(
          (r) => r.hn === args[0] && r.fiscal_year === args[1]
        );
        return [list];
      }

      if (sql.startsWith('SELECT hn FROM patient WHERE cid=? FOR UPDATE')) return [[]];
      if (sql.startsWith('SELECT person_id FROM person WHERE cid=? FOR UPDATE')) return [[]];

      if (sql.startsWith('SELECT person_id,patient_hn,death')) {
        return [personRow === undefined ? [] : personRow ? [personRow] : []];
      }
      if (sql.startsWith('SELECT hn,death,fname,lname')) {
        return [patientRow === undefined ? [] : patientRow ? [patientRow] : []];
      }

      if (sql.startsWith('SELECT DISTINCT t.pp_special_code')) {
        return [existingFyCodes.map((code) => ({ pp_special_code: code }))];
      }
      if (sql.startsWith('SELECT vn,main_dep,spclty FROM ovst WHERE hn=?')) {
        return [sameDayVisits];
      }

      if (sql.startsWith('SELECT pp_special_type_id FROM pp_special_type')) {
        const code = args[0];
        if (inactivePpCodes.includes(code)) return [[]];
        return [[{ pp_special_type_id: 200 + code.length }]];
      }

      if (sql.startsWith('SELECT pttype,pcode,paidst,isuse FROM pttype')) {
        const pt = args[0];
        const isuse = pttypes[pt];
        if (!isuse) return [[]];
        return [[{ pttype: pt, pcode: 'UC', paidst: '02', isuse }]];
      }

      if (sql.startsWith('SELECT count(*) n FROM ovst WHERE vn=?')) {
        return [[{ n: collision ? 1 : 0 }]];
      }

      if (sql.startsWith('SELECT serial_no FROM serial')) {
        serialCounter += 1;
        return [[{ serial_no: serialCounter }]];
      }
      if (sql.startsWith('UPDATE serial SET serial_no=?')) {
        return [{ affectedRows: 1 }];
      }

      if (sql.startsWith('SELECT TIMESTAMPDIFF')) {
        return [[{ y: 50, m: 2, d: 3 }]];
      }

      if (sql.startsWith('SELECT person_dmht_screen_summary_id,last_screen_datetime FROM person_dmht_screen_summary')) {
        const list = (current.person_dmht_screen_summary || []).filter(
          (r) => Number(r.person_id) === Number(args[0]) && Number(r.bdg_year) === Number(args[1])
        );
        return [list];
      }
      if (sql.startsWith('SELECT person_dmht_nhso_screen_id FROM person_dmht_nhso_screen')) {
        const list = (current.person_dmht_nhso_screen || []).filter(
          (r) => Number(r.person_dmht_screen_summary_id) === Number(args[0])
        );
        return [list];
      }
      if (sql.startsWith('SELECT person_dmht_risk_screen_head_id,person_dmht_screen_summary_id FROM person_dmht_risk_screen_head')) {
        const list = (current.person_dmht_risk_screen_head || []).filter(
          (r) =>
            Number(r.person_dmht_risk_screen_head_id) === Number(args[0]) &&
            Number(r.person_dmht_screen_summary_id) === Number(args[1])
        );
        return [list];
      }

      if (sql.startsWith('INSERT INTO')) {
        const table = sql.match(/`([^`]+)`/)[1];
        if (table === failTable) throw new Error('INJECTED_FAILURE_' + table);
        const keys = [...sql.slice(sql.indexOf('('), sql.indexOf(')')).matchAll(/`([^`]+)`/g)].map(
          (m) => m[1]
        );
        const row = Object.fromEntries(keys.map((k, i) => [k, args[i]]));
        (current[table] ??= []).push(row);
        inserts += 1;
        return [{ affectedRows: 1 }];
      }

      if (sql.startsWith('SELECT vn,hn,vstdate FROM ovst WHERE vn=?')) {
        const vn = args[0];
        const attachedMatch = sameDayVisits.find((v) => v.vn === vn);
        if (attachedMatch) {
          return [[{ vn, hn: patientRow.hn, vstdate: '2026-11-15' }]];
        }
        const rows = (current.ovst || []).filter((o) => o.vn === vn);
        return [rows];
      }

      if (sql.includes('FROM opdscreen s') && sql.includes('FROM ovstdiag d')) {
        const vn = args[0];
        const ok =
          (current.opdscreen || []).some((r) => r.vn === vn) &&
          (current.ovstdiag || []).some((r) => r.vn === vn) &&
          (current.vn_stat || []).some((r) => r.vn === vn) &&
          (current.ovst_seq || []).some((r) => r.vn === vn) &&
          (current.visit_pttype || []).some((r) => r.vn === vn);
        return [[{ screen: ok ? 1 : 0, dx: ok ? 1 : 0, stat: ok ? 1 : 0, seq: ok ? 1 : 0, pttype: ok ? 1 : 0 }]];
      }

      if (sql.startsWith('SELECT pp_special_code,doctor,dest_hospcode')) {
        const vn = args[0];
        const rows = (current.pp_special || [])
          .filter((r) => r.vn === vn)
          .map((r) => ({
            ...r,
            doctor: mismatch ? 'WRONG' : r.doctor,
          }));
        return [rows];
      }

      throw new Error('UNHANDLED_SQL: ' + sql);
    },
  };
}

(async () => {
  // 1. Parse & Syntax checks
  for (const file of [
    'lib/health-screening-2570.mjs',
    'lib/screening-2570-hosxp.mjs',
    'app/api/health-screening-2570/hosxp-queue/route.js',
    'components/Screening2570HosxpQueue.jsx',
  ]) {
    assert.doesNotThrow(
      () => babel.parseSync(read(file), { filename: file, presets: [require.resolve('next/babel')] }),
      `Babel parse failed for ${file}`
    );
  }
  for (const cjsFile of [
    'scripts/hosxp-screening2570-config.cjs',
    'scripts/hosxp-screening2570-preflight.cjs',
    'scripts/hosxp-screening2570-dmht.cjs',
    'scripts/hosxp-screening2570-writer.cjs',
    'scripts/hosxp-screening2570-import.cjs',
    'scripts/hosxp-screening2570-auto.cjs',
    'scripts/hosxp-fit-auto.cjs',
  ]) {
    execFileSync(process.execPath, ['--check', path.join(root, cjsFile)], { stdio: 'pipe' });
  }

  // 2. Config & 1B code normalization consistency (ESM == CJS)
  const screenMod = await import(
    pathToFileURL(path.join(root, 'lib/health-screening-2570.mjs')).href
  );
  const hosxpEsm = await import(
    pathToFileURL(path.join(root, 'lib/screening-2570-hosxp.mjs')).href
  );
  const cfgCjs = require('../scripts/hosxp-screening2570-config.cjs');

  assert.equal(hosxpEsm.ALL_SCREENING_2570_HOSXP_PP_CODES.length, 61);
  assert.deepEqual([...hosxpEsm.ALL_SCREENING_2570_HOSXP_PP_CODES], [...cfgCjs.ALL_HOSXP_PP_CODES]);
  assert.ok(cfgCjs.ALL_HOSXP_PP_CODES.includes('1B0030'));
  assert.ok(cfgCjs.ALL_HOSXP_PP_CODES.includes('1B0031'));
  assert.ok(!cfgCjs.ALL_HOSXP_PP_CODES.includes('1B50'));
  assert.ok(cfgCjs.ALL_HOSXP_PP_CODES.includes('1B509'));

  // Breast cancer 1B0030 / 1B0031 evaluation
  assert.equal(screenMod.evaluateBreastCancer({ result: 'normal' }).code, '1B0030');
  assert.equal(screenMod.evaluateBreastCancer({ result: 'abnormal' }).code, '1B0031');
  assert.equal(screenMod.evaluateBreastCancer({ result: '' }).code, null);
  const female36Eval = screenMod.evaluateFullScreening2570(
    { s5: { result: 'normal' }, s8: { status: 'never' }, s9: { status: 'never' } },
    { title: 'นาง', fname: 'หญิง', lname: 'ดี', birthDate: '1990-01-01', age: 36 }
  );
  assert.ok(female36Eval.ppSpecialCodes.includes('1B0030'));
  const female36AbnEval = screenMod.evaluateFullScreening2570(
    { s5: { result: 'abnormal' }, s8: { status: 'never' }, s9: { status: 'never' } },
    { title: 'นาง', fname: 'หญิง', lname: 'ดี', birthDate: '1990-01-01', age: 36 }
  );
  assert.ok(female36AbnEval.ppSpecialCodes.includes('1B0031'));
  const female36EmptyEval = screenMod.evaluateFullScreening2570(
    { s5: { result: '' }, s8: { status: 'never' }, s9: { status: 'never' } },
    { title: 'นาง', fname: 'หญิง', lname: 'ดี', birthDate: '1990-01-01', age: 36 }
  );
  assert.ok(!female36EmptyEval.ppSpecialCodes.includes('1B0030'));
  assert.ok(!female36EmptyEval.ppSpecialCodes.includes('1B0031'));
  const male36Eval = screenMod.evaluateFullScreening2570(
    { s5: { result: 'normal' }, s8: { status: 'never' }, s9: { status: 'never' } },
    { title: 'นาย', fname: 'ชาย', lname: 'ดี', birthDate: '1990-01-01', age: 36 }
  );
  assert.ok(!male36Eval.ppSpecialCodes.includes('1B0030'));

  const normWithSub = cfgCjs.normalizePpCodesForHosxp(['1B50', '1B501', '1B530', ' 1B501 ']);
  assert.deepEqual(normWithSub.hosxpCodes, ['1B501', '1B530']);
  assert.match(normWithSub.mappedNotes[0], /ตัดหัวข้อ 1B50/);
  assert.deepEqual(hosxpEsm.normalizePpCodesForHosxp(['1B50', '1B501', '1B530']), normWithSub);

  const normFallback = cfgCjs.normalizePpCodesForHosxp(['1B50', '1B600']);
  assert.deepEqual(normFallback.hosxpCodes, ['1B509', '1B600']);
  assert.match(normFallback.mappedNotes[0], /1B509/);
  assert.deepEqual(hosxpEsm.normalizePpCodesForHosxp(['1B50', '1B600']), normFallback);

  // 3. Preflight verify() pass/fail matrix
  const preflight = require('../scripts/hosxp-screening2570-preflight.cjs');
  const baseCatalog = {
    department: [{ department: 'ฝ่ายส่งเสริมสุขภาพ' }],
    specialty: [{ name: 'อื่น ๆ' }],
    doctor: [{ name: 'กฤตพล', active: 'Y' }],
    diagnosis: [{ code: 'Z000' }],
    pttype: [{ pttype: 'PP', isuse: 'Y' }],
    servicePlace: [{ pp_special_service_place_type_id: 2 }],
    serials: preflight.REQUIRED_SERIALS.map((name) => ({ name, serial_no: 500 })),
    engines: preflight.REQUIRED_TABLES.map((table_name) => ({ table_name, engine: 'InnoDB' })),
    opdscreenColumns: preflight.REQUIRED_OPDSCREEN_COLUMNS.map((column_name) => ({ column_name })),
    ppSpecialColumns: preflight.REQUIRED_PP_SPECIAL_COLUMNS.map((column_name) => ({ column_name })),
    ppTypes: preflight.ALL_HOSXP_PP_CODES.map((pp_special_code, idx) => ({
      pp_special_type_id: idx + 1,
      pp_special_code,
      is_active: 'Y',
    })),
  };

  const vNoLedger = preflight.verify(baseCatalog);
  assert.equal(vNoLedger.catalogVerified, true);
  assert.equal(vNoLedger.ledgerInstalled, false);
  assert.equal(vNoLedger.readyToWrite, false);
  assert.equal(vNoLedger.ppCodesSummary.active, 61);

  const vReady = preflight.verify({
    ...baseCatalog,
    engines: [...baseCatalog.engines, { table_name: 'survey_screening2570_ledger', engine: 'InnoDB' }],
  });
  assert.equal(vReady.catalogVerified, true);
  assert.equal(vReady.ledgerInstalled, true);
  assert.equal(vReady.readyToWrite, true);

  const vMissingPp = preflight.verify({
    ...baseCatalog,
    ppTypes: baseCatalog.ppTypes.filter((r) => r.pp_special_code !== '1B1260'),
  });
  assert.equal(vMissingPp.catalogVerified, false);
  assert.deepEqual(vMissingPp.ppCodesSummary.missing, ['1B1260']);

  const vDupePp = preflight.verify({
    ...baseCatalog,
    ppTypes: [...baseCatalog.ppTypes, { pp_special_type_id: 999, pp_special_code: '1B52', is_active: 'Y' }],
  });
  assert.equal(vDupePp.catalogVerified, false);
  assert.deepEqual(vDupePp.ppCodesSummary.duplicate, ['1B52']);

  const vBadEngine = preflight.verify({
    ...baseCatalog,
    engines: baseCatalog.engines.map((r) =>
      r.table_name === 'pp_special' ? { ...r, engine: 'MyISAM' } : r
    ),
  });
  assert.equal(vBadEngine.catalogVerified, false);
  assert.ok(vBadEngine.issues.includes('TRANSACTION_ENGINE_pp_special'));

  const vMissingCol = preflight.verify({
    ...baseCatalog,
    opdscreenColumns: baseCatalog.opdscreenColumns.filter((c) => c.column_name !== 'waist'),
  });
  assert.equal(vMissingCol.catalogVerified, false);
  assert.ok(vMissingCol.issues.includes('COLUMN_opdscreen_waist'));

  const vMissingSerial = preflight.verify({
    ...baseCatalog,
    serials: baseCatalog.serials.filter((s) => s.name !== 'pp_special_id'),
  });
  assert.equal(vMissingSerial.catalogVerified, false);
  assert.ok(vMissingSerial.issues.includes('SERIAL_pp_special_id'));

  // 4. Writer & vitals tests
  const writer = require('../scripts/hosxp-screening2570-writer.cjs');
  const validCid = '1100700123455';
  assert.equal(writer.validCid(validCid), true);
  assert.equal(writer.validCid('1100700123451'), false);

  const vitalsRes = writer.extractOpdscreenVitals(
    {
      s1: { weightKg: '65', heightCm: '170', waistCm: '84' },
      s2: { sbp1: '145', dbp1: '92', pulse1: '78', sbp2: '132', dbp2: '82', pulse2: '74' },
      s3: { fastingType: 'fasting', dtxMgDl: '98' },
      s8: { status: 'never' },
      s9: { status: 'never' },
    },
    null,
    { age: 50, writeFbs: false }
  );
  assert.deepEqual(vitalsRes.outlierIssues, []);
  assert.deepEqual(vitalsRes.vitals, {
    bw: 65,
    height: 170,
    bmi: 22.5,
    waist: 84,
    bps: 132,
    bpd: 82,
    pulse: 74,
    smoking_type_id: 1,
    drinking_type_id: 1,
  });

  assert.deepEqual(
    writer.extractOpdscreenVitals({ s8: { status: 'current' }, s9: { status: 'current' } }).vitals,
    { smoking_type_id: 2, drinking_type_id: 2 }
  );
  assert.deepEqual(
    writer.extractOpdscreenVitals({ s8: { status: 'quit' }, s9: { status: 'quit_1y' } }).vitals,
    { smoking_type_id: 3, drinking_type_id: 3 }
  );
  assert.deepEqual(writer.extractOpdscreenVitals({ s8: { status: '' }, s9: {} }).vitals, {});

  const vitalsWithFbs = writer.extractOpdscreenVitals(
    { s3: { fastingType: 'fasting', dtxMgDl: '98' } },
    null,
    { age: 50, writeFbs: true }
  );
  assert.equal(vitalsWithFbs.vitals.fbs, 98);

  const outlierRes = writer.extractOpdscreenVitals(
    { s1: { weightKg: '5' }, s2: { sbp1: '999', dbp1: '80', pulse1: '300' }, s3: { dtxMgDl: '15' } },
    null,
    { age: 50 }
  );
  assert.deepEqual(outlierRes.outlierIssues, ['WEIGHT', 'SBP', 'PULSE', 'DTX']);

  const personFixture = {
    person_id: '0001001',
    cid: validCid,
    fname: 'สมชาย',
    lname: 'ใจดี',
    birth_date: '1975-01-10',
  };
  const hosxpPerson = {
    person_id: 42,
    patient_hn: '000999',
    death: 'N',
    person_discharge_id: 9,
    fname: 'สมชาย',
    lname: 'ใจดี',
    birthdate: '1975-01-10',
  };
  const hosxpPatient = {
    hn: '000999',
    death: 'N',
    fname: 'สมชาย',
    lname: 'ใจดี',
    birthday: '1975-01-10',
    pttype: '89',
    sex: '1',
    cid: validCid,
  };

  // 4a. Full new_visit commit
  const dbGood = makeFakeMysql({ personRow: hosxpPerson, patientRow: hosxpPatient });
  const writeCtx = {
    person: personFixture,
    screenDate: '2026-11-15',
    hosxpPpCodes: ['1B52', '1B600', '1B0210'],
    vitals: vitalsRes.vitals,
    snapshot: { cid: validCid, hosxp_person_id: 42 },
    now: () => new Date('2026-12-14T03:05:06Z'),
  };
  const ledger1 = await writer.writeScreening2570(dbGood, writeCtx);
  assert.equal(dbGood.commits, 1);
  assert.equal(ledger1.vn, '691115100506');
  assert.equal(ledger1.visit_mode, 'new_visit');
  assert.deepEqual(ledger1.writtenCodes, ['1B52', '1B600', '1B0210']);
  assert.equal(dbGood.state.ovst[0].pttype, '89');
  assert.equal(dbGood.state.ovstdiag[0].icd10, 'Z000');
  assert.equal(dbGood.state.vn_stat[0].income, 0);
  assert.equal(dbGood.state.opdscreen[0].bw, 65);
  assert.equal(dbGood.state.opdscreen[0].bps, 132);
  assert.equal(dbGood.state.opdscreen[0].pe, cfgCjs.mapping.chiefComplaint);
  assert.equal(dbGood.state.opdscreen[0].smoking_type_id, 1);
  assert.equal(dbGood.state.opdscreen[0].drinking_type_id, 1);
  assert.equal(dbGood.state.pp_special.length, 3);
  assert.equal(dbGood.state.pp_special[0].pp_special_service_place_type_id, 2);
  assert.equal(dbGood.state.pp_special[0].dest_hospcode, '05080');

  // 4b. Idempotent replay & drift protection
  const insertsBeforeReplay = dbGood.inserts;
  const replay = await writer.writeScreening2570(dbGood, {
    ...writeCtx,
    revalidate: async () => {
      throw new Error('must not call revalidate on ledger replay');
    },
  });
  assert.equal(replay.replayed, true);
  assert.equal(replay.vn, ledger1.vn);
  assert.equal(dbGood.inserts, insertsBeforeReplay);

  await assert.rejects(
    () =>
      writer.writeScreening2570(dbGood, {
        ...writeCtx,
        hosxpPpCodes: ['1B52'],
      }),
    /REPLAY_PAYLOAD_CHANGED/
  );

  // 4c. pttype fallback to 'PP' when patient pttype is inactive/unknown
  const dbFallback = makeFakeMysql({
    personRow: hosxpPerson,
    patientRow: { ...hosxpPatient, pttype: 'XX' },
  });
  await writer.writeScreening2570(dbFallback, writeCtx);
  assert.equal(dbFallback.state.ovst[0].pttype, 'PP');

  // 4d. Partial skip vs full duplicate vs strict fail
  const dbPartial = makeFakeMysql({
    personRow: hosxpPerson,
    patientRow: hosxpPatient,
    existingFyCodes: ['1B52'],
  });
  const resPartial = await writer.writeScreening2570(dbPartial, writeCtx);
  assert.deepEqual(resPartial.skippedCodes, ['1B52']);
  assert.deepEqual(resPartial.writtenCodes, ['1B600', '1B0210']);
  assert.equal(dbPartial.state.pp_special.length, 2);

  const dbAllDup = makeFakeMysql({
    personRow: hosxpPerson,
    patientRow: hosxpPatient,
    existingFyCodes: ['1B52', '1B600', '1B0210'],
  });
  await assert.rejects(() => writer.writeScreening2570(dbAllDup, writeCtx), /ALL_PP_CODES_ALREADY_EXIST/);

  const strictCfg = { ...cfgCjs, mapping: { ...cfgCjs.mapping, duplicatePpPolicy: 'strict_fail' } };
  await assert.rejects(
    () =>
      writer.writeScreening2570(
        makeFakeMysql({ personRow: hosxpPerson, patientRow: hosxpPatient, existingFyCodes: ['1B52'] }),
        { ...writeCtx, cfg: strictCfg }
      ),
    /EXISTING_PP_REQUIRES_REVIEW/
  );

  // 4e. attach_existing_vn vs MULTIPLE_SAME_DAY_VISITS_REVIEW
  const attachCfg = { ...cfgCjs, mapping: { ...cfgCjs.mapping, existingVisitPolicy: 'attach_existing_vn' } };
  const dbAttach = makeFakeMysql({
    personRow: hosxpPerson,
    patientRow: hosxpPatient,
    sameDayVisits: [{ vn: '691115080001', main_dep: '001', spclty: '01' }],
  });
  const resAttach = await writer.writeScreening2570(dbAttach, { ...writeCtx, cfg: attachCfg });
  assert.equal(resAttach.vn, '691115080001');
  assert.equal(resAttach.visit_mode, 'attached');
  assert.equal(dbAttach.state.ovst || undefined, undefined);
  assert.equal(dbAttach.state.opdscreen || undefined, undefined);
  assert.equal(dbAttach.state.pp_special.length, 3);

  await assert.rejects(
    () =>
      writer.writeScreening2570(
        makeFakeMysql({
          personRow: hosxpPerson,
          patientRow: hosxpPatient,
          sameDayVisits: [
            { vn: '1', main_dep: '001', spclty: '01' },
            { vn: '2', main_dep: '002', spclty: '01' },
          ],
        }),
        { ...writeCtx, cfg: attachCfg }
      ),
    /MULTIPLE_SAME_DAY_VISITS_REVIEW/
  );

  // 4f. Rollback matrix on failures
  const rollbackCases = [
    [{ failTable: 'pp_special' }, {}],
    [{ failTable: 'opdscreen' }, {}],
    [{ collision: true }, {}, /VN_COLLISION_RETRY/],
    [{ personRow: { ...hosxpPerson, death: 'Y' }, patientRow: hosxpPatient }, {}, /DECEASED_REQUIRES_REVIEW/],
    [{ personRow: { ...hosxpPerson, fname: 'ชื่ออื่น' }, patientRow: hosxpPatient }, {}, /IDENTITY_REQUIRES_REVIEW/],
    [
      { personRow: hosxpPerson, patientRow: hosxpPatient, sameDayVisits: [{ vn: '1', main_dep: '048', spclty: '15' }] },
      {},
      /EXISTING_DEP_VISIT_REQUIRES_REVIEW/,
    ],
    [{ personRow: hosxpPerson, patientRow: hosxpPatient, inactivePpCodes: ['1B52'] }, {}, /PP_MAPPING_CHANGED/],
    [{ personRow: hosxpPerson, patientRow: hosxpPatient, mismatch: true }, {}, /READBACK_MISMATCH/],
    [{ personRow: hosxpPerson, patientRow: hosxpPatient }, { outlierIssues: ['SBP'] }, /OUTLIER_VALUES_REQUIRE_REVIEW/],
  ];
  for (const [dbOpts, ctxOverrides, expectedRe] of rollbackCases) {
    const broken = makeFakeMysql({ personRow: hosxpPerson, patientRow: hosxpPatient, ...dbOpts });
    await assert.rejects(() => writer.writeScreening2570(broken, { ...writeCtx, ...ctxOverrides }), expectedRe);
    assert.equal(broken.commits, 0);
    assert.deepEqual(broken.state, {});
    assert.equal(broken.rollbacks, 1);
  }

  let revalCalls = 0;
  const dbStale = makeFakeMysql({ personRow: hosxpPerson, patientRow: hosxpPatient });
  await assert.rejects(
    () =>
      writer.writeScreening2570(dbStale, {
        ...writeCtx,
        revalidate: async () => {
          revalCalls += 1;
          if (revalCalls === 2) throw new Error('SOURCE_CHANGED');
        },
      }),
    /SOURCE_CHANGED/
  );
  assert.equal(dbStale.commits, 0);
  assert.deepEqual(dbStale.state, {});

  // 5. Runner (hosxp-screening2570-import.cjs) tests
  const runner = require('../scripts/hosxp-screening2570-import.cjs');
  assert.equal(
    runner.writeEnabled(
      { HOSXP_IMPORT_ENABLED: 'true' },
      ['--person=0001001', '--write', '--confirm-screening2570-write']
    ),
    true
  );
  assert.equal(
    runner.writeEnabled({ HOSXP_IMPORT_ENABLED: 'false' }, ['--write', '--confirm-screening2570-write']),
    false
  );
  assert.equal(runner.writeEnabled({ HOSXP_IMPORT_ENABLED: 'true' }, ['--write']), false);

  const testConfig = {
    SUPABASE_URL: 'https://fixture.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_012345678901234567890',
    HOSXP_IMPORT_ENABLED: 'true',
  };

  await assert.rejects(
    () => runner.runImport(testConfig, []),
    /TARGET_SELECTION_REQUIRED/
  );
  await assert.rejects(
    () => runner.runImport(testConfig, ['--person=0001001', '--write']),
    /WRITE_NOT_ENABLED/
  );

  // Blocked if ledger not installed on --write
  const blockedRes = await runner.runImport(
    testConfig,
    ['--all-approved', '--write', '--confirm-screening2570-write'],
    {
      inspectCatalog: async () => ({
        catalogVerified: true,
        ledgerInstalled: false,
        mappingVersion: cfgCjs.mappingVersion,
      }),
    }
  );
  assert.equal(blockedRes.mode, 'blocked');
  assert.equal(blockedRes.reason, 'LEDGER_TABLE_NOT_INSTALLED');

  // Mock Supabase query builder for runner dry-run & write
  const approvedAt = '2026-12-01T08:00:00Z';
  const ackedRows = [];
  function makeMockSupabase({ editedAfter = false, tableMissingFallback = false } = {}) {
    const syncRows = [
      {
        id: 1,
        action: 'SCREENING_2570_HOSXP_SYNC',
        target_id: '0001001',
        username: 'staff01',
        created_at: approvedAt,
        details: JSON.stringify({
          fiscalYear: 2570,
          status: 'approved_for_lan',
          approvedAt,
          approvedBy: 'จนท.สมหญิง',
        }),
      },
      {
        id: 2,
        action: 'SCREENING_2570_HOSXP_SYNC',
        target_id: '0002002',
        username: 'staff01',
        created_at: approvedAt,
        details: JSON.stringify({
          fiscalYear: 2570,
          status: 'approved_for_lan',
          approvedAt,
          approvedBy: 'จนท.สมหญิง',
        }),
      },
    ];
    const tableRows = [
      {
        person_id: '0001001',
        fiscal_year: 2570,
        screen_date: '2026-11-15',
        form_data: { s1: { weightKg: '65', heightCm: '170' }, s2: { sbp1: '120', dbp1: '80' } },
        pp_special_codes: ['1B50', '1B600'],
        bmi: 22.5,
        updated_at: '2026-11-15T08:00:00Z',
      },
      {
        person_id: '0002002',
        fiscal_year: 2570,
        screen_date: '2026-11-16',
        form_data: { s1: { weightKg: '60', heightCm: '165' } },
        pp_special_codes: ['1B52'],
        bmi: 22.0,
        updated_at: editedAfter ? '2026-12-05T09:00:00Z' : '2026-11-16T08:00:00Z',
      },
    ];
    const popRows = [
      { person_id: '0001001', cid: validCid, title: 'นาย', fname: 'สมชาย', lname: 'ใจดี', birth_date: '1975-01-10' },
      { person_id: '0002002', cid: '1100700123451', title: 'นาง', fname: 'ลอง', lname: 'ผิดเลข', birth_date: '1970-01-01' },
    ];

    function makeQuery(table) {
      const filters = [];
      let actionFilter = null;
      const q = {
        select() { return q; },
        eq(col, val) {
          filters.push((r) => String(r[col] ?? '') === String(val));
          if (col === 'action') actionFilter = val;
          return q;
        },
        in(col, vals) {
          filters.push((r) => vals.map(String).includes(String(r[col] ?? '')));
          return q;
        },
        not() { return q; },
        order() { return q; },
        limit() { return q; },
        then(resolve, reject) {
          if (table === 'annual_health_screenings_2570' && tableMissingFallback) {
            return Promise.resolve({
              data: null,
              error: { code: 'PGRST205', message: 'Could not find the table in schema cache' },
            }).then(resolve, reject);
          }
          let rows = [];
          if (table === 'activity_logs') {
            if (actionFilter === 'SCREENING_2570_HOSXP_SYNC') rows = [...syncRows];
            else if (actionFilter === 'SCREENING_2570') {
              rows = tableRows.map((r, i) => ({
                id: 500 + i,
                action: 'SCREENING_2570',
                target_id: r.person_id,
                created_at: r.updated_at,
                details: JSON.stringify({
                  fiscalYear: r.fiscal_year,
                  screenDate: r.screen_date,
                  formData: r.form_data,
                  ppSpecialCodes: r.pp_special_codes,
                  bmi: r.bmi,
                  updatedAt: r.updated_at,
                }),
              }));
            }
          } else if (table === 'annual_health_screenings_2570') {
            rows = [...tableRows];
          } else if (table === 'population') {
            rows = [...popRows];
          } else if (table === 'hosxp_review_batches') {
            rows = [];
          } else if (table === 'hosxp_review_snapshot') {
            rows = [];
          }
          for (const f of filters) rows = rows.filter(f);
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        },
      };
      return {
        ...q,
        insert(payload) {
          ackedRows.push(...payload);
          return Promise.resolve({ error: null });
        },
      };
    }
    return { from: (t) => makeQuery(t) };
  }

  // Dry run
  const dryDb = makeFakeMysql({ personRow: hosxpPerson, patientRow: hosxpPatient });
  const dryReport = await runner.runImport(testConfig, ['--person=0001001'], {
    inspectCatalog: async () => ({ catalogVerified: true, ledgerInstalled: true, mappingVersion: cfgCjs.mappingVersion }),
    source: makeMockSupabase(),
    db: dryDb,
  });
  assert.equal(dryReport.mode, 'dry_run');
  assert.equal(dryReport.results[0].status, 'READY_TO_IMPORT');
  assert.deepEqual(dryReport.results[0].codesToInsert, ['1B509', '1B600']);
  assert.equal(dryDb.commits, 0);

  // Dry run fallback when annual_health_screenings_2570 table is not installed (PGRST205)
  const fallbackDryReport = await runner.runImport(testConfig, ['--person=0001001'], {
    inspectCatalog: async () => ({ catalogVerified: true, ledgerInstalled: true, mappingVersion: cfgCjs.mappingVersion }),
    source: makeMockSupabase({ tableMissingFallback: true }),
    db: dryDb,
  });
  assert.equal(fallbackDryReport.mode, 'dry_run');
  assert.equal(fallbackDryReport.results[0].status, 'READY_TO_IMPORT');
  assert.deepEqual(fallbackDryReport.results[0].codesToInsert, ['1B509', '1B600']);

  // Live mock --write across 2 candidates: 0001001 -> synced (lan_auto), 0002002 -> lan_conflict (edited after approval)
  const writeDb = makeFakeMysql({ personRow: hosxpPerson, patientRow: hosxpPatient });
  const writeReport = await runner.runImport(
    testConfig,
    ['--all-approved', '--limit=5', '--write', '--confirm-screening2570-write'],
    {
      inspectCatalog: async () => ({ catalogVerified: true, ledgerInstalled: true, mappingVersion: cfgCjs.mappingVersion }),
      source: makeMockSupabase({ editedAfter: true }),
      db: writeDb,
    }
  );
  assert.equal(writeReport.mode, 'write');
  assert.equal(writeReport.importedCount, 1);
  assert.equal(writeReport.conflictCount, 1);
  assert.equal(ackedRows.length, 2);
  const ackSynced = JSON.parse(ackedRows.find((r) => r.target_id === '0001001').details);
  const ackConflict = JSON.parse(ackedRows.find((r) => r.target_id === '0002002').details);
  assert.equal(ackSynced.status, 'synced');
  assert.equal(ackSynced.source, 'lan_auto');
  assert.deepEqual(ackSynced.writtenCodes, ['1B509', '1B600']);
  assert.equal(ackSynced.dmhtStatus, 'written');
  assert.ok(ackSynced.dmhtHeadId > 0);
  assert.equal(ackConflict.status, 'lan_conflict');
  assert.equal(ackConflict.errorCode, 'SOURCE_EDITED_AFTER_APPROVAL');

  // 6. Web API Phase 2 stateful lifecycle tests (approve_for_lan, CID check, edit invalidation, conflict, cancel)
  let reqBody = {};
  const mockSyncLogs = [];
  const mockTableRows = [
    {
      person_id: '0001001',
      fiscal_year: 2570,
      screen_date: '2026-11-20',
      form_data: { s1: { weightKg: '60', heightCm: '165' } },
      pp_special_codes: ['1B50', '1B600'],
      overall_status: 'ปกติ',
      risk_count: 0,
      bmi: 22.0,
      recorded_by: 'อสม.ก',
      recorded_role: 'vhv',
      updated_at: '2026-11-20T09:00:00Z',
    },
    {
      person_id: '0002002',
      fiscal_year: 2570,
      screen_date: '2026-11-19',
      form_data: { s1: { weightKg: '62', heightCm: '168' } },
      pp_special_codes: ['1B52'],
      overall_status: 'ปกติ',
      risk_count: 0,
      bmi: 22.0,
      recorded_by: 'อสม.ข',
      recorded_role: 'vhv',
      updated_at: '2026-11-19T09:00:00Z',
    },
    {
      person_id: 'P-1790099',
      fiscal_year: 2570,
      screen_date: '2026-11-18',
      form_data: { s1: { weightKg: '55', heightCm: '160' } },
      pp_special_codes: ['1B52'],
      overall_status: 'ปกติ',
      risk_count: 0,
      bmi: 21.5,
      recorded_by: 'อสม.ก',
      recorded_role: 'vhv',
      updated_at: '2026-11-18T09:00:00Z',
    },
  ];
  const mockPopulation = [
    { person_id: '0001001', cid: validCid, title: 'นาง', fname: 'มาลี', lname: 'ดีใจ', birth_date: '1975-02-01', moo: '1', house: '10', vhv: 'อสม.ก', chronic: 'ปกติ', residency_type: '1' },
    { person_id: '0002002', cid: '1100700123451', title: 'นาย', fname: 'บัตรผิด', lname: 'ตรวจ', birth_date: '1976-01-01', moo: '1', house: '11', vhv: 'อสม.ก', chronic: 'ปกติ', residency_type: '1' },
    { person_id: 'P-1790099', cid: '-', title: 'น.ส.', fname: 'ชั่วคราว', lname: 'รอขึ้น', birth_date: '1990-01-01', moo: '1', house: '99', vhv: 'อสม.ก', chronic: 'ปกติ', residency_type: '3' },
  ];

  const routeSrc = stripModuleSyntax(read('app/api/health-screening-2570/hosxp-queue/route.js'));
  const ctx = vm.createContext({
    Response,
    URL,
    URLSearchParams,
    AbortSignal,
    ...screenMod,
    ...hosxpEsm,
    authResponse: (b, s = 200) => Response.json(b, { status: s }),
    currentUser: async () => ({
      userId: 'staff-1',
      username: 'staff01',
      displayName: 'จนท.สมหญิง',
      role: 'staff',
      moo: null,
    }),
    databaseConfig: () => ({ url: 'https://fixture.supabase.co', key: 'service-key' }),
    sameOrigin: () => true,
    readBody: async () => reqBody,
    isReadOnly: () => false,
    readOnlyResponse: () => Response.json({ ok: false }, { status: 403 }),
    fetch: async (input, opts = {}) => {
      const url = new URL(String(input));
      const method = opts.method || 'GET';
      const restPath = url.pathname.split('/rest/v1/')[1] || '';

      if (restPath === 'annual_health_screenings_2570' && method === 'GET') {
        const offset = Number(url.searchParams.get('offset') || 0);
        return Response.json(offset === 0 ? mockTableRows : []);
      }
      if (restPath === 'activity_logs' && method === 'GET') {
        const offset = Number(url.searchParams.get('offset') || 0);
        if (offset > 0) return Response.json([]);
        if (url.searchParams.get('action') === 'eq.SCREENING_2570_HOSXP_SYNC') {
          return Response.json([...mockSyncLogs].reverse());
        }
        return Response.json([]);
      }
      if (restPath === 'activity_logs' && method === 'POST') {
        const body = JSON.parse(opts.body);
        const rows = Array.isArray(body) ? body : [body];
        for (const r of rows) {
          mockSyncLogs.push({ id: mockSyncLogs.length + 1, created_at: new Date().toISOString(), ...r });
        }
        return Response.json(rows, { status: 201 });
      }
      if (restPath === 'population' && method === 'GET') {
        const inParam = url.searchParams.get('person_id') || '';
        const ids = inParam.slice(4, -1).split(',').map((s) => s.replace(/^"|"$/g, ''));
        return Response.json(mockPopulation.filter((p) => ids.includes(p.person_id)));
      }
      throw new Error(`Unexpected fetch: ${method} ${url.pathname}`);
    },
  });
  vm.runInContext(routeSrc, ctx);

  // Rejects P-... and invalid CID
  reqBody = { action: 'approve_for_lan', personIds: ['P-1790099'] };
  assert.equal((await ctx.POST({})).status, 400);
  reqBody = { action: 'approve_for_lan', personIds: ['0002002'] };
  assert.equal((await ctx.POST({})).status, 400);

  // Accepts valid CID 1100700123455
  reqBody = { action: 'approve_for_lan', personIds: ['0001001'] };
  let res = await ctx.POST({});
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'approved_for_lan');

  res = await ctx.GET({ url: 'https://localhost/api/health-screening-2570/hosxp-queue?status=approved_for_lan' });
  let qData = await res.json();
  assert.equal(qData.summary.approvedForLan, 1);
  assert.equal(qData.items.length, 1);
  assert.deepEqual(qData.items[0].hosxpPpCodes, ['1B509', '1B600']);

  // Edit after approval reverts status to ready
  const origUpdated = mockTableRows[0].updated_at;
  mockTableRows[0].updated_at = new Date(Date.now() + 60000).toISOString();
  res = await ctx.GET({ url: 'https://localhost/api/health-screening-2570/hosxp-queue?status=approved_for_lan' });
  qData = await res.json();
  assert.equal(qData.summary.approvedForLan, 0);
  assert.equal(qData.items.length, 0);
  mockTableRows[0].updated_at = origUpdated;

  // cancel_lan_approval reverts back to pending/ready
  reqBody = { action: 'cancel_lan_approval', personIds: ['0001001'] };
  assert.equal((await ctx.POST({})).status, 200);

  // LAN conflict log display
  mockSyncLogs.push({
    id: 901,
    target_id: '0001001',
    username: 'lan-hosxp-2570',
    created_at: new Date().toISOString(),
    details: JSON.stringify({
      fiscalYear: 2570,
      status: 'lan_conflict',
      source: 'lan_auto',
      conflictAt: new Date().toISOString(),
      errorCode: 'PATIENT_NOT_FOUND',
      errorMessage: runner.CONFLICT_LABELS_TH.PATIENT_NOT_FOUND,
    }),
  });
  res = await ctx.GET({ url: 'https://localhost/api/health-screening-2570/hosxp-queue?status=lan_conflict' });
  qData = await res.json();
  assert.equal(qData.summary.lanConflict, 1);
  assert.equal(qData.items[0].syncInfo.errorCode, 'PATIENT_NOT_FOUND');

  // LAN auto-sync log display
  mockSyncLogs.push({
    id: 902,
    target_id: '0001001',
    username: 'lan-hosxp-2570',
    created_at: '2026-11-25T10:00:00Z',
    details: JSON.stringify({
      fiscalYear: 2570,
      status: 'synced',
      source: 'lan_auto',
      syncedAt: '2026-11-25T10:00:00Z',
      syncedBy: 'LAN Auto-Import',
      hosxpVn: '691120170000',
      writtenCodes: ['1B509', '1B600'],
      skippedCodes: ['1B52'],
    }),
  });
  res = await ctx.GET({ url: 'https://localhost/api/health-screening-2570/hosxp-queue?status=synced' });
  qData = await res.json();
  assert.equal(qData.summary.synced, 1);
  assert.equal(qData.items[0].syncInfo.source, 'lan_auto');
  assert.deepEqual(qData.items[0].syncInfo.writtenCodes, ['1B509', '1B600']);
  assert.deepEqual(qData.items[0].syncInfo.skippedCodes, ['1B52']);

  // 7. LAN Auto reconcile() tests (scripts/hosxp-screening2570-auto.cjs)
  const auto2570 = require('../scripts/hosxp-screening2570-auto.cjs');

  // 7a. Empty queue skips runImport without opening DB
  let importCalls = [];
  const emptyAuto = await auto2570.reconcile({
    source: {},
    config: testConfig,
    fetchCandidatesFn: async () => ({ candidates: [] }),
    runImportFn: async () => {
      importCalls.push('should-not-run');
      return {};
    },
  });
  assert.deepEqual(emptyAuto, { s2570_imported: 0, s2570_conflicts: 0 });
  assert.equal(importCalls.length, 0);

  // 7b. Skips held personId, aggregates imported + conflicts, enforces write flags
  const autoCalls = [];
  const mixedAuto = await auto2570.reconcile({
    source: {},
    config: { ...testConfig, HOSXP_IMPORT_ENABLED: 'false' },
    held: new Set(['P-HELD']),
    limit: 5,
    fetchCandidatesFn: async () => ({
      candidates: [{ personId: 'P-HELD' }, { personId: '0001001' }, { personId: '0002002' }],
    }),
    runImportFn: async (cfgArg, argsArg) => {
      autoCalls.push({ enabled: cfgArg.HOSXP_IMPORT_ENABLED, args: argsArg });
      if (argsArg.includes('--person=0001001')) return { mode: 'write', importedCount: 1, conflictCount: 0 };
      return { mode: 'write', importedCount: 0, conflictCount: 1 };
    },
  });
  assert.deepEqual(mixedAuto, { s2570_imported: 1, s2570_conflicts: 1 });
  assert.equal(autoCalls.length, 2);
  assert.equal(autoCalls[0].enabled, 'true');
  assert.deepEqual(autoCalls[0].args, ['--person=0001001', '--write', '--confirm-screening2570-write']);
  assert.deepEqual(autoCalls[1].args, ['--person=0002002', '--write', '--confirm-screening2570-write']);

  // 7c. Stops cleanly on blocked ledger/schema
  const blockedAuto = await auto2570.reconcile({
    source: {},
    config: testConfig,
    fetchCandidatesFn: async () => ({ candidates: [{ personId: '0001001' }, { personId: '0002002' }] }),
    runImportFn: async () => ({ mode: 'blocked', reason: 'LEDGER_TABLE_NOT_INSTALLED' }),
  });
  assert.deepEqual(blockedAuto, {
    s2570_imported: 0,
    s2570_conflicts: 0,
    s2570_blocked: 'LEDGER_TABLE_NOT_INSTALLED',
  });

  // 7d. Isolates unexpected error per candidate and continues remaining items
  const errAuto = await auto2570.reconcile({
    source: {},
    config: testConfig,
    fetchCandidatesFn: async () => ({ candidates: [{ personId: '0001001' }, { personId: '0002002' }] }),
    runImportFn: async (_c, argsArg) => {
      if (argsArg.includes('--person=0001001')) throw new Error('TRANSIENT_NETWORK');
      return { mode: 'write', importedCount: 1, conflictCount: 0 };
    },
  });
  assert.deepEqual(errAuto, { s2570_imported: 1, s2570_conflicts: 0, s2570_errors: 1 });

  console.log(
    'PASS hosxp-screening2570-phase2: syntax, 61-code alignment, 1B50 norm, preflight verify, transactional writer + rollback + replay, runner, auto-sync reconcile, and web approval queue'
  );
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
