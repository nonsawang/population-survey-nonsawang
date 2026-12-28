const { randomUUID, createHash } = require('node:crypto');
const { retryDeadlock } = require('./hosxp-deadlock-retry.cjs');
const defaultCfg = require('./hosxp-screening2570-config.cjs');
const { checkTempPersonLink, verifyLinkedIdentityMatch } = require('./hosxp-identity-link-helper.cjs');
const { buildDmhtPayload, writeDmhtInTransaction } = require('./hosxp-screening2570-dmht.cjs');

const POLICY = 'screening2570-visit-20261214';

const guid = () => '{' + randomUUID().toUpperCase() + '}';

function fail(code, detail) {
  const err = new Error(code);
  if (detail) err.detail = detail;
  throw err;
}

function jobKeyFor(fiscalYear, personId) {
  return `${fiscalYear}:${String(personId || '').trim()}`;
}

function stamp(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((x) => [x.type, x.value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}:${parts.second}`,
  };
}

function vnFor(date, time) {
  return (
    String(Number(date.slice(0, 4)) + 543).slice(-2) +
    date.slice(5, 7) +
    date.slice(8, 10) +
    time.replaceAll(':', '')
  );
}

function validCid(value) {
  const clean = String(value || '').replace(/\D/g, '');
  if (!/^\d{13}$/.test(clean) || String(value || '').trim() !== clean) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(clean[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(clean[12]);
}

const normalized = (v) => String(v || '').trim().replace(/\s+/g, ' ');

function numOrNull(val) {
  if (val === '' || val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

const SMOKING_TYPE_MAP = Object.freeze({
  never: 1,
  current: 2,
  quit: 3,
});

const DRINKING_TYPE_MAP = Object.freeze({
  never: 1,
  current: 2,
  quit_1y: 3,
});

function extractOpdscreenVitals(formData = {}, recordBmi = null, opts = {}) {
  const ageNum = Number.isFinite(Number(opts.age)) ? Number(opts.age) : 40;
  const writeFbs = Boolean(opts.writeFbs);
  const s1 = formData?.s1 || {};
  const s2 = formData?.s2 || {};
  const s3 = formData?.s3 || {};

  const bw = numOrNull(s1.weightKg);
  const height = numOrNull(s1.heightCm);
  const waist = numOrNull(s1.waistCm);

  const sbp1 = numOrNull(s2.sbp1);
  const dbp1 = numOrNull(s2.dbp1);
  const pulse1 = numOrNull(s2.pulse1);
  const sbp2 = numOrNull(s2.sbp2);
  const dbp2 = numOrNull(s2.dbp2);
  const pulse2 = numOrNull(s2.pulse2);

  const dtx = numOrNull(s3.dtxMgDl);
  const fastingType = s3.fastingType === 'postprandial' ? 'postprandial' : 'fasting';

  const outlierIssues = [];
  if (bw !== null) {
    const bad = ageNum >= 15 ? bw < 20 || bw > 250 : bw < 2 || bw > 150;
    if (bad) outlierIssues.push('WEIGHT');
  }
  if (height !== null && (height < 45 || height > 230)) {
    outlierIssues.push('HEIGHT');
  }
  if (waist !== null && (waist < 30 || waist > 180)) {
    outlierIssues.push('WAIST');
  }
  if (
    (sbp1 !== null && (sbp1 < 60 || sbp1 > 260)) ||
    (sbp2 !== null && (sbp2 < 60 || sbp2 > 260))
  ) {
    outlierIssues.push('SBP');
  }
  if (
    (dbp1 !== null && (dbp1 < 30 || dbp1 > 160 || (sbp1 !== null && dbp1 >= sbp1))) ||
    (dbp2 !== null && (dbp2 < 30 || dbp2 > 160 || (sbp2 !== null && dbp2 >= sbp2)))
  ) {
    outlierIssues.push('DBP');
  }
  if (
    (pulse1 !== null && (pulse1 < 30 || pulse1 > 220)) ||
    (pulse2 !== null && (pulse2 < 30 || pulse2 > 220))
  ) {
    outlierIssues.push('PULSE');
  }
  if (dtx !== null && (dtx < 30 || dtx > 600)) {
    outlierIssues.push('DTX');
  }

  const useBp2 = sbp2 !== null && sbp2 > 0 && dbp2 !== null && dbp2 > 0;
  const bps = useBp2 ? sbp2 : sbp1;
  const bpd = useBp2 ? dbp2 : dbp1;
  const pulse = useBp2 && pulse2 !== null && pulse2 > 0 ? pulse2 : pulse1;

  const bmiRaw = numOrNull(recordBmi);
  const bmi =
    bmiRaw !== null && bmiRaw > 0
      ? Math.round(bmiRaw * 10) / 10
      : bw !== null && height !== null && height > 40
      ? Math.round((bw / (height / 100) ** 2) * 10) / 10
      : null;

  const vitals = {};
  if (bw !== null && bw > 0) vitals.bw = bw;
  if (height !== null && height > 0) vitals.height = height;
  if (bmi !== null && bmi > 0) vitals.bmi = bmi;
  if (waist !== null && waist > 0) vitals.waist = waist;
  if (bps !== null && bps > 0) vitals.bps = bps;
  if (bpd !== null && bpd > 0) vitals.bpd = bpd;
  if (pulse !== null && pulse > 0) vitals.pulse = pulse;
  if (writeFbs && fastingType === 'fasting' && dtx !== null && dtx > 0) {
    vitals.fbs = dtx;
  }

  const smokingStatus = String(formData?.s8?.status || '').trim();
  if (Object.hasOwn(SMOKING_TYPE_MAP, smokingStatus)) {
    vitals.smoking_type_id = SMOKING_TYPE_MAP[smokingStatus];
  }
  const drinkingStatus = String(formData?.s9?.status || '').trim();
  if (Object.hasOwn(DRINKING_TYPE_MAP, drinkingStatus)) {
    vitals.drinking_type_id = DRINKING_TYPE_MAP[drinkingStatus];
  }

  return { vitals, outlierIssues };
}

function canonicalObject(obj) {
  const sorted = {};
  for (const k of Object.keys(obj || {}).sort()) {
    sorted[k] = obj[k];
  }
  return sorted;
}

function payloadHash({
  jobKey,
  personId,
  fiscalYear,
  screenDate,
  hosxpPpCodes = [],
  vitals = {},
  mapping = defaultCfg.mapping,
}) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        jobKey,
        personId: String(personId || '').trim(),
        fiscalYear,
        screenDate,
        hosxpPpCodes: [...hosxpPpCodes].sort(),
        vitals: canonicalObject(vitals),
        mapping: canonicalObject(mapping),
        policy: POLICY,
      })
    )
    .digest('hex');
}

async function insert(db, table, values) {
  // All table/column identifiers originate in this module, never from external input.
  const keys = Object.keys(values);
  await db.execute(
    `INSERT INTO \`${table}\` (${keys.map((k) => '`' + k + '`').join(',')}) VALUES (${keys
      .map(() => '?')
      .join(',')})`,
    Object.values(values)
  );
}

async function serial(db, name) {
  const [rows] = await db.execute('SELECT serial_no FROM serial WHERE name=? FOR UPDATE', [name]);
  if (rows.length !== 1 || !Number.isSafeInteger(Number(rows[0].serial_no))) {
    fail('SERIAL_NOT_CONFIGURED');
  }
  const n = Number(rows[0].serial_no) + 1;
  if (n < 1 || n > 2147483647) fail('SERIAL_OUT_OF_RANGE');
  await db.execute('UPDATE serial SET serial_no=? WHERE name=?', [n, name]);
  return n;
}

async function targetCheck(
  db,
  {
    person,
    screenDate,
    hosxpPpCodes,
    outlierIssues = [],
    snapshot = null,
    today = null,
    linkedIdentity = null,
    cfg = defaultCfg,
  }
) {
  const pid = String(person?.person_id || '').trim();
  const tempCheck = checkTempPersonLink(pid, linkedIdentity);
  if (!tempCheck.ok) return { status: tempCheck.status };

  const cid = String(person?.cid || '').trim();
  if (!validCid(cid)) return { status: 'INVALID_CID' };

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(screenDate || '') ||
    screenDate < cfg.fiscalStart ||
    screenDate > cfg.fiscalEnd ||
    (today && screenDate > today)
  ) {
    return { status: 'INVALID_SCREEN_DATE' };
  }

  if (!Array.isArray(hosxpPpCodes) || hosxpPpCodes.length === 0) {
    return { status: 'NO_PP_SPECIAL_CODES' };
  }

  if (Array.isArray(outlierIssues) && outlierIssues.length > 0) {
    return { status: 'OUTLIER_VALUES_REQUIRE_REVIEW', detail: outlierIssues.join(', ') };
  }

  const [persons] = await db.execute(
    'SELECT person_id,patient_hn,death,person_discharge_id,fname,lname,birthdate,village_id,house_id FROM person WHERE cid=? LIMIT 2',
    [cid]
  );
  if (persons.length !== 1) {
    return { status: persons.length ? 'DUPLICATE_PERSON_CID' : 'PERSON_NOT_FOUND' };
  }

  const [patients] = await db.execute(
    'SELECT hn,death,fname,lname,birthday,pttype,sex,cid FROM patient WHERE cid=? LIMIT 2',
    [cid]
  );
  if (patients.length !== 1) {
    return { status: patients.length ? 'DUPLICATE_PATIENT_CID' : 'PATIENT_NOT_FOUND' };
  }

  const target = persons[0];
  const patient = patients[0];

  if (
    target.death === 'Y' ||
    patient.death === 'Y' ||
    Number(target.person_discharge_id) === 1
  ) {
    return { status: 'DECEASED_REQUIRES_REVIEW' };
  }

  if (snapshot) {
    if (snapshot.cid !== cid || String(target.person_id) !== String(snapshot.hosxp_person_id)) {
      return { status: 'TARGET_CHANGED_SINCE_SYNC' };
    }
  }

  const pBirth = String(person.birth_date || '').slice(0, 10);
  const tBirth = String(target.birthdate || '').slice(0, 10);
  const ptBirth = String(patient.birthday || '').slice(0, 10);

  if (
    !person.fname ||
    !person.lname ||
    !pBirth ||
    normalized(target.fname) !== normalized(person.fname) ||
    normalized(target.lname) !== normalized(person.lname) ||
    normalized(patient.fname) !== normalized(person.fname) ||
    normalized(patient.lname) !== normalized(person.lname) ||
    tBirth !== pBirth ||
    ptBirth !== pBirth
  ) {
    return { status: 'IDENTITY_REQUIRES_REVIEW' };
  }

  if (!target.patient_hn || String(target.patient_hn) !== String(patient.hn)) {
    return { status: 'HN_LINK_CONFLICT' };
  }
  const linkCheck = verifyLinkedIdentityMatch({
    linkedIdentity,
    cid,
    hosxpPersonId: target.person_id,
    hn: patient.hn,
  });
  if (!linkCheck.ok) return { status: linkCheck.status };

  // Always join ovst + pp_special_type because native HOSxP entries frequently leave pp_special.pp_special_code empty.
  const [existingPp] = await db.execute(
    'SELECT DISTINCT t.pp_special_code FROM pp_special p JOIN ovst o ON o.vn=p.vn JOIN pp_special_type t ON t.pp_special_type_id=p.pp_special_type_id WHERE o.hn=? AND o.vstdate BETWEEN ? AND ?',
    [patient.hn, cfg.fiscalStart, cfg.fiscalEnd]
  );

  const existingSet = new Set(
    existingPp.map((r) => String(r.pp_special_code || '').trim()).filter(Boolean)
  );
  const skippedCodes = hosxpPpCodes.filter((c) => existingSet.has(c));
  const codesToInsert = hosxpPpCodes.filter((c) => !existingSet.has(c));

  if (cfg.mapping.duplicatePpPolicy === 'strict_fail' && skippedCodes.length > 0) {
    return { status: 'EXISTING_PP_REQUIRES_REVIEW', skippedCodes };
  }
  if (codesToInsert.length === 0) {
    return { status: 'ALL_PP_CODES_ALREADY_EXIST', skippedCodes };
  }

  const [sameDay] = await db.execute(
    'SELECT vn,main_dep,spclty FROM ovst WHERE hn=? AND vstdate=?',
    [patient.hn, screenDate]
  );

  let visitMode = 'new_visit';
  let attachVn = null;
  if (cfg.mapping.existingVisitPolicy === 'new_visit_strict') {
    if (sameDay.some((v) => v.main_dep === cfg.mapping.department)) {
      return { status: 'EXISTING_DEP_VISIT_REQUIRES_REVIEW' };
    }
  } else if (sameDay.length === 1) {
    visitMode = 'attached';
    attachVn = sameDay[0].vn;
  } else if (sameDay.length > 1) {
    return { status: 'MULTIPLE_SAME_DAY_VISITS_REVIEW' };
  }

  return {
    status: 'READY_TO_IMPORT',
    hn: patient.hn,
    hosxpPersonId: target.person_id,
    villageId: target.village_id ?? null,
    houseId: target.house_id ?? null,
    patient,
    visitMode,
    attachVn,
    codesToInsert,
    skippedCodes,
  };
}

async function readBack(db, ledger, cfg = defaultCfg) {
  let writtenCodes;
  try {
    writtenCodes = JSON.parse(ledger.written_codes);
  } catch {
    fail('READBACK_MISMATCH');
  }
  if (!Array.isArray(writtenCodes) || writtenCodes.length === 0) {
    fail('READBACK_MISMATCH');
  }

  const [ovstRows] = await db.execute('SELECT vn,hn,vstdate FROM ovst WHERE vn=?', [ledger.vn]);
  if (
    ovstRows.length !== 1 ||
    String(ovstRows[0].hn) !== String(ledger.hn) ||
    String(ovstRows[0].vstdate || '').slice(0, 10) !== ledger.screen_date
  ) {
    fail('READBACK_MISMATCH');
  }

  if (ledger.visit_mode === 'new_visit') {
    const [[counts]] = await db.execute(
      `SELECT
        (SELECT count(*) FROM opdscreen s WHERE s.vn=? AND length(trim(s.cc))>0) screen,
        (SELECT count(*) FROM ovstdiag d WHERE d.vn=? AND d.icd10=? AND d.diagtype='1') dx,
        (SELECT count(*) FROM vn_stat v WHERE v.vn=? AND v.hn=? AND v.pdx=?) stat,
        (SELECT count(*) FROM ovst_seq q WHERE q.vn=?) seq,
        (SELECT count(*) FROM visit_pttype p WHERE p.vn=?) pttype`,
      [
        ledger.vn,
        ledger.vn,
        cfg.mapping.diagnosis,
        ledger.vn,
        ledger.hn,
        cfg.mapping.diagnosis,
        ledger.vn,
        ledger.vn,
      ]
    );
    if (
      [counts.screen, counts.dx, counts.stat, counts.seq, counts.pttype].some(
        (n) => Number(n) !== 1
      )
    ) {
      fail('READBACK_MISMATCH');
    }
  }

  const [ppRows] = await db.execute(
    'SELECT pp_special_code,doctor,dest_hospcode,pp_special_service_place_type_id FROM pp_special WHERE vn=?',
    [ledger.vn]
  );

  const writtenSet = new Set(writtenCodes);
  const matchingRows = ppRows.filter((r) => writtenSet.has(r.pp_special_code));
  if (matchingRows.length !== writtenCodes.length) {
    fail('READBACK_MISMATCH');
  }

  for (const r of matchingRows) {
    if (
      r.doctor !== cfg.mapping.doctor ||
      r.dest_hospcode !== cfg.mapping.destHospcode ||
      Number(r.pp_special_service_place_type_id) !== cfg.mapping.servicePlaceTypeId
    ) {
      fail('READBACK_MISMATCH');
    }
  }

  return ledger;
}

async function resolvePttype(db, patientPttype, cfg) {
  if (cfg.mapping.pttypePolicy === 'patient_or_fallback' && patientPttype) {
    const [rows] = await db.execute(
      'SELECT pttype,pcode,paidst,isuse FROM pttype WHERE pttype=?',
      [patientPttype]
    );
    if (rows.length === 1 && rows[0].isuse === 'Y') {
      return rows[0];
    }
  }
  const [fallbackRows] = await db.execute(
    'SELECT pttype,pcode,paidst,isuse FROM pttype WHERE pttype=?',
    [cfg.mapping.pttypeFallback]
  );
  if (fallbackRows.length !== 1 || fallbackRows[0].isuse !== 'Y') {
    fail('CATALOG_CHANGED');
  }
  return fallbackRows[0];
}

async function writeScreening2570Attempt(
  db,
  {
    person,
    screenDate,
    hosxpPpCodes,
    vitals = {},
    formData = null,
    outlierIssues = [],
    snapshot = null,
    linkedIdentity = null,
    revalidate = async () => {},
    now = () => new Date(),
    cfg = defaultCfg,
  }
) {
  const pid = String(person?.person_id || '').trim();
  const jobKey = jobKeyFor(cfg.fiscalYear, pid);
  const hash = payloadHash({
    jobKey,
    personId: pid,
    fiscalYear: cfg.fiscalYear,
    screenDate,
    hosxpPpCodes,
    vitals,
    mapping: cfg.mapping,
  });

  const lock = 'survey-s2570:' + jobKey;
  const [[acquired]] = await db.execute('SELECT GET_LOCK(?,5) ok', [lock]);
  if (Number(acquired.ok) !== 1) fail('IMPORT_BUSY');

  let committed = false;
  try {
    await db.beginTransaction();

    const [old] = await db.execute(
      'SELECT * FROM survey_screening2570_ledger WHERE job_key=? FOR UPDATE',
      [jobKey]
    );
    if (old.length) {
      if (old[0].payload_hash !== hash || old[0].policy_version !== POLICY) {
        fail('REPLAY_PAYLOAD_CHANGED');
      }
      await readBack(db, old[0], cfg);
      await db.commit();
      committed = true;
      return {
        ...old[0],
        writtenCodes: JSON.parse(old[0].written_codes),
        skippedCodes: JSON.parse(old[0].skipped_codes),
        replayed: true,
      };
    }

    await revalidate();

    const cid = String(person?.cid || '').trim();
    await db.execute('SELECT hn FROM patient WHERE cid=? FOR UPDATE', [cid]);
    await db.execute('SELECT person_id FROM person WHERE cid=? FOR UPDATE', [cid]);

    const at = stamp(now());
    const check = await targetCheck(db, {
      person,
      screenDate,
      hosxpPpCodes,
      outlierIssues,
      snapshot,
      today: at.date,
      linkedIdentity,
      cfg,
    });
    if (check.status !== 'READY_TO_IMPORT') {
      fail(check.status, check.detail);
    }

    const [hnOld] = await db.execute(
      'SELECT job_key FROM survey_screening2570_ledger WHERE hn=? AND fiscal_year=? FOR UPDATE',
      [check.hn, cfg.fiscalYear]
    );
    if (hnOld.length) fail('HN_ALREADY_IMPORTED_THIS_FY');

    const resolvedCodes = [];
    for (const code of check.codesToInsert) {
      const [types] = await db.execute(
        "SELECT pp_special_type_id FROM pp_special_type WHERE pp_special_code=? AND is_active='Y'",
        [code]
      );
      if (types.length !== 1) fail('PP_MAPPING_CHANGED');
      resolvedCodes.push({ code, typeId: types[0].pp_special_type_id });
    }

    let vn;
    let seqNumber = null;
    let ageYears = null;
    if (check.visitMode === 'new_visit') {
      const right = await resolvePttype(db, check.patient.pttype, cfg);
      vn = vnFor(screenDate, at.time);
      const [[exists]] = await db.execute('SELECT count(*) n FROM ovst WHERE vn=?', [vn]);
      if (Number(exists.n)) fail('VN_COLLISION_RETRY');

      const diagNumber = await serial(db, 'ovst_diag_id');
      seqNumber = await serial(db, 'ovst_seq_id');
      const [[age]] = await db.execute(
        'SELECT TIMESTAMPDIFF(YEAR,?,?) y,TIMESTAMPDIFF(MONTH,?,?) % 12 m,DATEDIFF(?,DATE_ADD(?,INTERVAL TIMESTAMPDIFF(MONTH,?,?) MONTH)) d',
        [
          check.patient.birthday,
          screenDate,
          check.patient.birthday,
          screenDate,
          screenDate,
          check.patient.birthday,
          check.patient.birthday,
          screenDate,
        ]
      );
      if (Number(age.y) < 0) fail('INVALID_BIRTH_DATE');
      ageYears = Number(age.y);

      const common = { vn, hn: check.hn, vstdate: screenDate, vsttime: at.time };
      await insert(db, 'ovst', {
        ...common,
        hos_guid: guid(),
        doctor: cfg.mapping.doctor,
        pttype: right.pttype,
        spclty: cfg.mapping.specialty,
        main_dep: cfg.mapping.department,
        cur_dep: cfg.mapping.department,
        ovstist: '01',
        ovstost: '99',
        visit_type: 'I',
        pt_subtype: 1,
      });
      await insert(db, 'ovst_seq', {
        vn,
        seq_id: seqNumber,
        hos_guid: guid(),
        pcu_person_id: Number(check.hosxpPersonId),
        register_depcode: cfg.mapping.department,
        promote_visit: 'N',
      });
      await insert(db, 'opdscreen', {
        ...common,
        hos_guid: guid(),
        cc: cfg.mapping.chiefComplaint,
        pe: cfg.mapping.chiefComplaint,
        screen_dep: cfg.mapping.department,
        ...vitals,
      });
      await insert(db, 'ovstdiag', {
        ...common,
        ovst_diag_id: diagNumber,
        hos_guid: guid(),
        icd10: cfg.mapping.diagnosis,
        diagtype: '1',
        doctor: cfg.mapping.doctor,
      });
      await insert(db, 'vn_stat', {
        vn,
        hn: check.hn,
        vstdate: screenDate,
        hos_guid: guid(),
        pdx: cfg.mapping.diagnosis,
        dx_doctor: cfg.mapping.doctor,
        pttype: right.pttype,
        pcode: right.pcode,
        spclty: cfg.mapping.specialty,
        sex: check.patient.sex,
        age_y: age.y,
        age_m: age.m,
        age_d: age.d,
        cid: check.patient.cid,
        income: 0,
        item_money: 0,
        uc_money: 0,
        inc_nondrug: 0,
        paid_money: 0,
        remain_money: 0,
      });
      await insert(db, 'visit_pttype', {
        vn,
        pttype: right.pttype,
        pttype_number: 1,
        hos_guid: guid(),
      });
    } else {
      vn = check.attachVn;
      if (formData && cfg.mapping.writeDmht) {
        const [[ageRow]] = await db.execute('SELECT TIMESTAMPDIFF(YEAR,?,?) y', [
          check.patient.birthday,
          screenDate,
        ]);
        ageYears = Number(ageRow?.y);
      }
    }

    for (const { code, typeId } of resolvedCodes) {
      const ppId = await serial(db, 'pp_special_id');
      await insert(db, 'pp_special', {
        pp_special_id: ppId,
        vn,
        hn: check.hn,
        pp_special_type_id: typeId,
        pp_special_code: code,
        doctor: cfg.mapping.doctor,
        pp_special_service_place_type_id: cfg.mapping.servicePlaceTypeId,
        dest_hospcode: cfg.mapping.destHospcode,
        entry_datetime: `${screenDate} ${at.time}`,
        hos_guid: guid(),
      });
    }

    let dmhtResult = { dmhtStatus: 'not_requested', dmhtSummaryId: null, dmhtHeadId: null };
    if (formData && cfg.mapping.writeDmht) {
      const dmhtPayload = buildDmhtPayload({
        formData,
        vitals,
        ageYears,
        sex: check.patient.sex,
        screenDate,
        time: at.time,
        cfg,
      });
      dmhtResult = await writeDmhtInTransaction(db, {
        hosxpPersonId: check.hosxpPersonId,
        cid: check.patient.cid,
        villageId: check.villageId,
        houseId: check.houseId,
        seqId: seqNumber,
        fiscalYear: cfg.fiscalYear,
        payload: dmhtPayload,
        serialFn: serial,
        insertFn: insert,
        guidFn: guid,
      });
    }

    const ledger = {
      job_key: jobKey,
      person_id: pid,
      fiscal_year: cfg.fiscalYear,
      payload_hash: hash,
      vn,
      hn: check.hn,
      screen_date: screenDate,
      visit_mode: check.visitMode,
      written_codes: JSON.stringify(check.codesToInsert),
      skipped_codes: JSON.stringify(check.skippedCodes),
      imported_at: `${at.date} ${at.time}`,
      policy_version: POLICY,
    };

    await insert(db, 'survey_screening2570_ledger', ledger);
    await readBack(db, ledger, cfg);
    await revalidate();

    await db.commit();
    committed = true;
    return {
      ...ledger,
      writtenCodes: check.codesToInsert,
      skippedCodes: check.skippedCodes,
      dmhtStatus: dmhtResult.dmhtStatus,
      dmhtHeadId: dmhtResult.dmhtHeadId,
      replayed: false,
    };
  } finally {
    if (!committed) await db.rollback().catch(() => {});
    await db.execute('SELECT RELEASE_LOCK(?)', [lock]).catch(() => {});
  }
}

async function writeScreening2570(db, context) {
  return retryDeadlock(() => writeScreening2570Attempt(db, context));
}

module.exports = {
  POLICY,
  jobKeyFor,
  stamp,
  vnFor,
  validCid,
  extractOpdscreenVitals,
  payloadHash,
  serial,
  targetCheck,
  readBack,
  writeScreening2570,
};
