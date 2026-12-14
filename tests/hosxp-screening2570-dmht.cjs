const assert = require('node:assert/strict');
const cfg = require('../scripts/hosxp-screening2570-config.cjs');
const { buildDmhtPayload } = require('../scripts/hosxp-screening2570-dmht.cjs');
const { writeScreening2570, extractOpdscreenVitals } = require('../scripts/hosxp-screening2570-writer.cjs');

function makeDmhtFakeMysql({
  initialSummaryRows = [],
  initialHeadRows = [],
  initialNhsoRows = [],
  failTable = null,
} = {}) {
  let saved = {
    person_dmht_screen_summary: structuredClone(initialSummaryRows),
    person_dmht_risk_screen_head: structuredClone(initialHeadRows),
    person_dmht_nhso_screen: structuredClone(initialNhsoRows),
  };
  let current = structuredClone(saved);
  let commits = 0;
  let rollbacks = 0;
  let serialCounter = 5000;

  const validCid = '1100700123455';
  const hosxpPerson = {
    person_id: 42,
    patient_hn: '000999',
    death: 'N',
    person_discharge_id: 9,
    fname: 'สมชาย',
    lname: 'ใจดี',
    birthdate: '1974-01-10',
    village_id: 9,
    house_id: 1348,
  };
  const hosxpPatient = {
    hn: '000999',
    death: 'N',
    fname: 'สมชาย',
    lname: 'ใจดี',
    birthday: '1974-01-10',
    pttype: '89',
    sex: '1',
    cid: validCid,
  };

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
    async execute(sql, args = []) {
      if (sql.startsWith('SELECT GET_LOCK')) return [[{ ok: 1 }]];
      if (sql.startsWith('SELECT RELEASE_LOCK')) return [[{ ok: 1 }]];
      if (sql.startsWith('SELECT * FROM survey_screening2570_ledger')) {
        return [(current.survey_screening2570_ledger || []).filter((r) => r.job_key === args[0])];
      }
      if (sql.startsWith('SELECT job_key FROM survey_screening2570_ledger')) return [[]];
      if (sql.startsWith('SELECT hn FROM patient WHERE cid=? FOR UPDATE')) return [[]];
      if (sql.startsWith('SELECT person_id FROM person WHERE cid=? FOR UPDATE')) return [[]];
      if (sql.startsWith('SELECT person_id,patient_hn,death')) return [[hosxpPerson]];
      if (sql.startsWith('SELECT hn,death,fname,lname')) return [[hosxpPatient]];
      if (sql.startsWith('SELECT DISTINCT t.pp_special_code')) return [[]];
      if (sql.startsWith('SELECT vn,main_dep,spclty FROM ovst WHERE hn=?')) return [[]];
      if (sql.startsWith('SELECT pp_special_type_id FROM pp_special_type')) return [[{ pp_special_type_id: 219 }]];
      if (sql.startsWith('SELECT pttype,pcode,paidst,isuse FROM pttype')) {
        return [[{ pttype: args[0], pcode: 'UC', paidst: '02', isuse: 'Y' }]];
      }
      if (sql.startsWith('SELECT count(*) n FROM ovst WHERE vn=?')) return [[{ n: 0 }]];
      if (sql.startsWith('SELECT serial_no FROM serial')) {
        serialCounter += 1;
        return [[{ serial_no: serialCounter }]];
      }
      if (sql.startsWith('UPDATE serial SET serial_no=?')) return [{ affectedRows: 1 }];
      if (sql.startsWith('SELECT TIMESTAMPDIFF')) return [[{ y: 52, m: 10, d: 5 }]];

      if (sql.startsWith('SELECT person_dmht_screen_summary_id,last_screen_datetime FROM person_dmht_screen_summary')) {
        const list = (current.person_dmht_screen_summary || []).filter(
          (r) => Number(r.person_id) === Number(args[0]) && Number(r.bdg_year) === Number(args[1])
        );
        return [list];
      }
      if (sql.startsWith('SELECT person_dmht_risk_screen_head_id FROM person_dmht_risk_screen_head WHERE person_dmht_screen_summary_id=?')) {
        const list = (current.person_dmht_risk_screen_head || []).filter(
          (r) => Number(r.person_dmht_screen_summary_id) === Number(args[0])
        );
        return [list];
      }
      if (sql.startsWith('UPDATE person_dmht_screen_summary')) {
        const summaryId = args[args.length - 1];
        const idx = (current.person_dmht_screen_summary || []).findIndex(
          (r) => Number(r.person_dmht_screen_summary_id) === Number(summaryId)
        );
        if (idx === -1) throw new Error('SUMMARY_ROW_NOT_FOUND');
        current.person_dmht_screen_summary[idx] = {
          ...current.person_dmht_screen_summary[idx],
          person_dm_screen_status_id: args[0],
          person_ht_screen_status_id: args[1],
          person_obesity_screen_status_id: args[2],
          person_stroke_screen_status_id: args[3],
          person_mi_screen_status_id: args[4],
          person_dmht_manage_type_id: args[5],
          dm_screen_score: args[6],
          dm_risk_count: args[7],
          dm_patient: args[8],
          ht_patient: args[9],
          last_screen_datetime: args[10],
          status_active: args[11],
          online_send: args[12],
          online_send_hospcode: args[13],
          person_age_y: args[14],
          fake_seq_id: args[15] ?? current.person_dmht_screen_summary[idx].fake_seq_id,
        };
        return [{ affectedRows: 1 }];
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
        if (table === failTable) throw new Error('INJECTED_DMHT_FAILURE_' + table);
        const keys = [...sql.slice(sql.indexOf('('), sql.indexOf(')')).matchAll(/`([^`]+)`/g)].map(
          (m) => m[1]
        );
        const row = Object.fromEntries(keys.map((k, i) => [k, args[i]]));
        (current[table] ??= []).push(row);
        return [{ affectedRows: 1 }];
      }

      if (sql.startsWith('SELECT vn,hn,vstdate FROM ovst WHERE vn=?')) {
        return [(current.ovst || []).filter((o) => o.vn === args[0])];
      }
      if (sql.includes('FROM opdscreen s') && sql.includes('FROM ovstdiag d')) {
        return [[{ screen: 1, dx: 1, stat: 1, seq: 1, pttype: 1 }]];
      }
      if (sql.startsWith('SELECT pp_special_code,doctor,dest_hospcode')) {
        return [(current.pp_special || []).filter((r) => r.vn === args[0])];
      }

      throw new Error('UNHANDLED_SQL: ' + sql);
    },
  };
}

(async () => {
  // 1. Unit tests for buildDmhtPayload
  assert.deepEqual(
    buildDmhtPayload({
      formData: { s2: { sbp1: '120', dbp1: '80' } },
      ageYears: 34,
      screenDate: '2026-11-15',
      time: '10:05:06',
    }),
    { eligible: false, reason: 'age_under_35' }
  );

  assert.deepEqual(
    buildDmhtPayload({
      formData: { s2: { sbp1: '120', dbp1: '80' } },
      ageYears: 45,
      screenDate: '2026-11-15',
      time: '10:05:06',
      cfg: { ...cfg, mapping: { ...cfg.mapping, writeDmht: false } },
    }),
    { eligible: false, reason: 'disabled' }
  );

  assert.deepEqual(
    buildDmhtPayload({
      formData: { s1: { weightKg: '65', heightCm: '170' } },
      ageYears: 45,
      screenDate: '2026-11-15',
      time: '10:05:06',
    }),
    { eligible: false, reason: 'no_dmht_measurements' }
  );

  const highRiskForm = {
    personalChronic: { dm: false, ht: false, cad: false, copd: false },
    familyChronic: { dm: true, ht: false },
    pastSymptoms: { s2: true, s8: true, s11: true },
    s1: { weightKg: '85', heightCm: '170', waistCm: '95' },
    s2: { sbp1: '148', dbp1: '94', pulse1: '80', sbp2: '142', dbp2: '90', pulse2: '78' },
    s3: { fastingType: 'fasting', dtxMgDl: '132' },
    s8: { status: 'current' },
    s9: { status: 'quit_1y' },
    s10: { frequency: '3_per_week' },
  };
  const { vitals } = extractOpdscreenVitals(highRiskForm, null, { age: 52 });
  const dmhtHigh = buildDmhtPayload({
    formData: highRiskForm,
    vitals,
    ageYears: 52,
    sex: '1',
    screenDate: '2026-11-15',
    time: '10:05:06',
  });
  assert.equal(dmhtHigh.eligible, true);
  assert.equal(dmhtHigh.dmRiskCount, 3);
  assert.equal(dmhtHigh.dmScreenScore, 17);
  assert.equal(dmhtHigh.dmStatusId, 3);
  assert.equal(dmhtHigh.htStatusId, 4);
  assert.equal(dmhtHigh.obesityStatusId, 2);
  assert.equal(dmhtHigh.manageTypeId, 3);
  assert.equal(dmhtHigh.bpReadings.length, 2);
  assert.deepEqual(dmhtHigh.bpReadings[0], { screen_no: 1, bps: 148, bpd: 94 });
  assert.deepEqual(dmhtHigh.bpReadings[1], { screen_no: 2, bps: 142, bpd: 90 });
  assert.deepEqual(dmhtHigh.fgcReading, {
    screen_datetime: '2026-11-15 10:05:06',
    fgc_result: 132,
    food_limit: 'Y',
  });
  assert.equal(dmhtHigh.nhsoFields.family_parent_dm_disease, 'Y');
  assert.equal(dmhtHigh.nhsoFields.history_water_thirst, 'Y');
  assert.equal(dmhtHigh.nhsoFields.history_urine_night, 'Y');
  assert.equal(dmhtHigh.nhsoFields.history_hand_leg_nerve, 'Y');
  assert.equal(dmhtHigh.nhsoFields.present_smoking, 'Y');
  assert.equal(dmhtHigh.nhsoFields.present_non_smoking, 'N');
  assert.equal(dmhtHigh.nhsoFields.present_drinking_once_and_stop, 'Y');
  assert.equal(dmhtHigh.nhsoFields.present_exercise_type_id, 3);

  // Known chronic DM/HT patient
  const chronicPayload = buildDmhtPayload({
    formData: {
      personalChronic: { dm: true, ht: true },
      s1: { weightKg: '65', heightCm: '165', waistCm: '78' },
      s2: { sbp1: '130', dbp1: '82' },
    },
    ageYears: 55,
    sex: '2',
    screenDate: '2026-11-15',
    time: '10:05:06',
  });
  assert.equal(chronicPayload.dmStatusId, 4);
  assert.equal(chronicPayload.htStatusId, 5);
  assert.equal(chronicPayload.manageTypeId, 4);

  // 2. Transactional mock InnoDB tests via writeScreening2570
  const baseCtx = {
    person: {
      person_id: '0001001',
      cid: '1100700123455',
      fname: 'สมชาย',
      lname: 'ใจดี',
      birth_date: '1974-01-10',
    },
    screenDate: '2026-11-15',
    hosxpPpCodes: ['1B509'],
    vitals,
    formData: highRiskForm,
    now: () => new Date('2026-12-14T03:05:06Z'),
  };

  // 2a. Pre-generated blank summary row -> UPDATE summary + INSERT head/nhso/bp(2)/fgc(1)
  const dbBlankSum = makeDmhtFakeMysql({
    initialSummaryRows: [
      {
        person_dmht_screen_summary_id: 777,
        person_id: 42,
        bdg_year: 2570,
        last_screen_datetime: null,
        fake_seq_id: null,
      },
    ],
  });
  const resBlankSum = await writeScreening2570(dbBlankSum, baseCtx);
  assert.equal(dbBlankSum.commits, 1);
  assert.equal(resBlankSum.dmhtStatus, 'written');
  assert.ok(resBlankSum.dmhtHeadId > 5000);
  assert.equal(dbBlankSum.state.person_dmht_screen_summary.length, 1);
  assert.equal(dbBlankSum.state.person_dmht_screen_summary[0].last_screen_datetime, '2026-11-15 10:05:06');
  assert.ok(dbBlankSum.state.person_dmht_screen_summary[0].fake_seq_id > 5000);
  assert.equal(dbBlankSum.state.person_dmht_risk_screen_head.length, 1);
  assert.equal(dbBlankSum.state.person_dmht_risk_screen_head[0].person_dmht_screen_summary_id, 777);
  assert.equal(dbBlankSum.state.person_dmht_nhso_screen.length, 1);
  assert.equal(dbBlankSum.state.person_ht_risk_bp_screen.length, 2);
  assert.equal(dbBlankSum.state.person_dm_fgc_screen.length, 1);

  // 2b. No summary row -> INSERT new summary + children
  const dbNoSum = makeDmhtFakeMysql();
  const resNoSum = await writeScreening2570(dbNoSum, baseCtx);
  assert.equal(dbNoSum.commits, 1);
  assert.equal(resNoSum.dmhtStatus, 'written');
  assert.equal(dbNoSum.state.person_dmht_screen_summary.length, 1);
  assert.equal(dbNoSum.state.person_dmht_screen_summary[0].village_id, 9);
  assert.equal(dbNoSum.state.person_dmht_screen_summary[0].house_id, 1348);
  assert.equal(dbNoSum.state.person_dmht_risk_screen_head.length, 1);
  assert.equal(dbNoSum.state.person_dmht_nhso_screen.length, 1);
  assert.equal(dbNoSum.state.person_ht_risk_bp_screen.length, 2);
  assert.equal(dbNoSum.state.person_dm_fgc_screen.length, 1);

  // 2c. Already screened -> skip DMHT non-destructively, still commit ovst + pp_special
  const existingScreenRow = {
    person_dmht_screen_summary_id: 888,
    person_id: 42,
    bdg_year: 2570,
    last_screen_datetime: '2026-12-08 16:10:19',
  };
  const dbAlreadyScreened = makeDmhtFakeMysql({ initialSummaryRows: [existingScreenRow] });
  const resSkipped = await writeScreening2570(dbAlreadyScreened, baseCtx);
  assert.equal(dbAlreadyScreened.commits, 1);
  assert.equal(resSkipped.dmhtStatus, 'skipped_already_screened');
  assert.equal(resSkipped.dmhtHeadId, null);
  assert.equal(dbAlreadyScreened.state.ovst.length, 1);
  assert.equal(dbAlreadyScreened.state.pp_special.length, 1);
  assert.equal(dbAlreadyScreened.state.person_dmht_risk_screen_head.length, 0);
  assert.equal(
    dbAlreadyScreened.state.person_dmht_screen_summary[0].last_screen_datetime,
    '2026-12-08 16:10:19'
  );

  // 2d. Atomic rollback across ovst, pp_special, and person_dmht_* on DMHT insert failure
  const dbFail = makeDmhtFakeMysql({ failTable: 'person_dmht_nhso_screen' });
  await assert.rejects(() => writeScreening2570(dbFail, baseCtx), /INJECTED_DMHT_FAILURE_person_dmht_nhso_screen/);
  assert.equal(dbFail.commits, 0);
  assert.equal(dbFail.rollbacks, 1);
  assert.equal(dbFail.state.ovst || undefined, undefined);
  assert.equal(dbFail.state.pp_special || undefined, undefined);
  assert.equal(dbFail.state.person_dmht_screen_summary.length, 0);
  assert.equal(dbFail.state.person_dmht_risk_screen_head.length, 0);
  assert.equal(dbFail.state.survey_screening2570_ledger || undefined, undefined);

  console.log(
    'PASS hosxp-screening2570-dmht: eligibility/scores, 5-table PCU inserts & summary update, non-destructive skip, and atomic rollback'
  );
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
