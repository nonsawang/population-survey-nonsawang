const { randomUUID, createHash } = require('node:crypto');
const { retryDeadlock } = require('./hosxp-deadlock-retry.cjs');
const defaultCfg = require('./hosxp-hep-config.cjs');
const { checkTempPersonLink, verifyLinkedIdentityMatch } = require('./hosxp-identity-link-helper.cjs');

const POLICY = 'hep-visit-20261217';

const guid = () => '{' + randomUUID().toUpperCase() + '}';

function fail(code, detail) {
  const err = new Error(code);
  if (detail) err.detail = detail;
  throw err;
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

function isValidPastOrTodayDate(rawDate, today) {
  const s = String(rawDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const parsed = new Date(`${s}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== s) {
    return false;
  }
  if (today && s > today) return false;
  return true;
}

const normalized = (v) => String(v || '').trim().replace(/\s+/g, ' ');

function payloadHash({
  personId,
  screenDate,
  hbvResult = '',
  hcvResult = '',
  servicePlaceTypeId = 2,
  mappingVersion = defaultCfg.mappingVersion,
  policy = POLICY,
} = {}) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        personId: String(personId || '').trim(),
        screenDate: String(screenDate || '').trim(),
        hbvResult: defaultCfg.normalizeVirusResult(hbvResult),
        hcvResult: defaultCfg.normalizeVirusResult(hcvResult),
        servicePlaceTypeId: Number(servicePlaceTypeId) === 1 ? 1 : 2,
        mappingVersion,
        policy,
      })
    )
    .digest('hex');
}

async function insert(db, table, values) {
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

function thaiFiscalYearRange(rawDate) {
  const s = String(rawDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const year = Number(s.slice(0, 4));
  const month = Number(s.slice(5, 7));
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  if (month >= 10) {
    return { fiscalYear: year + 544, start: `${year}-10-01`, end: `${year + 1}-09-30` };
  }
  return { fiscalYear: year + 543, start: `${year - 1}-10-01`, end: `${year}-09-30` };
}

async function isHosxpVhv(db, hosxpPersonId) {
  const pid = Number(hosxpPersonId);
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    const [rows] = await db.execute(
      'SELECT 1 FROM village_organization_member m JOIN village_organization o ON o.village_organization_id=m.village_organization_id WHERE m.person_id=? AND o.village_organization_type_id IN (1,13) LIMIT 1',
      [pid]
    );
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
}

async function findExistingVirusesByHn(
  db,
  hn,
  { checkLedger = true, allowAnnualRepeat = false, screenDate = '', cfg = defaultCfg } = {}
) {
  const m = cfg.mapping;
  const existingViruses = new Set();
  const fy = allowAnnualRepeat ? thaiFiscalYearRange(screenDate) : null;

  const [labRows] = fy
    ? await db.execute(
        'SELECT DISTINCT lo.lab_items_code FROM lab_head h JOIN lab_order lo ON lo.lab_order_number=h.lab_order_number WHERE h.hn=? AND lo.lab_items_code IN (?,?) AND h.order_date BETWEEN ? AND ?',
        [hn, m.hbv.lab, m.hcv.lab, fy.start, fy.end]
      )
    : await db.execute(
        'SELECT DISTINCT lo.lab_items_code FROM lab_head h JOIN lab_order lo ON lo.lab_order_number=h.lab_order_number WHERE h.hn=? AND lo.lab_items_code IN (?,?)',
        [hn, m.hbv.lab, m.hcv.lab]
      );
  for (const r of labRows || []) {
    const code = Number(r.lab_items_code);
    if (code === m.hbv.lab) existingViruses.add('HBV');
    if (code === m.hcv.lab) existingViruses.add('HCV');
  }

  const [feeRows] = fy
    ? await db.execute(
        'SELECT DISTINCT icode FROM opitemrece WHERE hn=? AND icode IN (?,?) AND vstdate BETWEEN ? AND ?',
        [hn, m.hbv.fee, m.hcv.fee, fy.start, fy.end]
      )
    : await db.execute(
        'SELECT DISTINCT icode FROM opitemrece WHERE hn=? AND icode IN (?,?)',
        [hn, m.hbv.fee, m.hcv.fee]
      );
  for (const r of feeRows || []) {
    const icode = String(r.icode || '').trim();
    if (icode === m.hbv.fee) existingViruses.add('HBV');
    if (icode === m.hcv.fee) existingViruses.add('HCV');
  }

  // Always join ovst + pp_special_type because native HOSxP entries frequently leave pp_special.pp_special_code or hn empty.
  const [ppRows] = fy
    ? await db.execute(
        'SELECT DISTINCT t.pp_special_code FROM pp_special p JOIN ovst o ON o.vn=p.vn JOIN pp_special_type t ON t.pp_special_type_id=p.pp_special_type_id WHERE o.hn=? AND t.pp_special_code IN (?,?,?,?) AND o.vstdate BETWEEN ? AND ?',
        [hn, m.hbv.ppPositive, m.hbv.ppNegative, m.hcv.ppPositive, m.hcv.ppNegative, fy.start, fy.end]
      )
    : await db.execute(
        'SELECT DISTINCT t.pp_special_code FROM pp_special p JOIN ovst o ON o.vn=p.vn JOIN pp_special_type t ON t.pp_special_type_id=p.pp_special_type_id WHERE o.hn=? AND t.pp_special_code IN (?,?,?,?)',
        [hn, m.hbv.ppPositive, m.hbv.ppNegative, m.hcv.ppPositive, m.hcv.ppNegative]
      );
  for (const r of ppRows || []) {
    const pp = String(r.pp_special_code || '').trim();
    if (pp === m.hbv.ppPositive || pp === m.hbv.ppNegative) existingViruses.add('HBV');
    if (pp === m.hcv.ppPositive || pp === m.hcv.ppNegative) existingViruses.add('HCV');
  }

  if (checkLedger) {
    const [ledgerRows] = fy
      ? await db.execute(
          'SELECT DISTINCT virus_type FROM survey_hep_import_ledger WHERE hn=? AND screen_date BETWEEN ? AND ?',
          [hn, fy.start, fy.end]
        )
      : await db.execute(
          'SELECT DISTINCT virus_type FROM survey_hep_import_ledger WHERE hn=?',
          [hn]
        );
    for (const r of ledgerRows || []) {
      const vt = String(r.virus_type || '').trim().toUpperCase();
      if (vt === 'HBV' || vt === 'HCV') existingViruses.add(vt);
    }
  }

  return existingViruses;
}

async function targetCheck(
  db,
  {
    person,
    screenDate,
    hbvResult = '',
    hcvResult = '',
    servicePlaceTypeId = 2,
    snapshot = null,
    today = stamp().date,
    checkLedger = true,
    allowAnnualRepeat = false,
    linkedIdentity = null,
    cfg = defaultCfg,
  }
) {
  const pid = String(person?.person_id || '').trim();
  const tempCheck = checkTempPersonLink(pid, linkedIdentity);
  if (!tempCheck.ok) return { status: tempCheck.status };

  const cid = String(person?.cid || '').trim();
  if (!validCid(cid)) return { status: 'INVALID_CID' };

  if (!isValidPastOrTodayDate(screenDate, today)) {
    return { status: 'INVALID_SCREEN_DATE' };
  }

  const requested = cfg.buildRequestedViruses({ hbvResult, hcvResult }, cfg);
  if (requested.length === 0) {
    return { status: 'NO_HEP_RESULTS' };
  }

  const [persons] = await db.execute(
    'SELECT person_id,cid,fname,lname,birthdate,sex,death,person_discharge_id,patient_hn FROM person WHERE cid=? LIMIT 2',
    [cid]
  );
  if (persons.length !== 1) {
    return { status: persons.length ? 'DUPLICATE_PERSON_CID' : 'PERSON_NOT_FOUND' };
  }

  const [patients] = await db.execute(
    'SELECT hn,cid,fname,lname,birthday,sex,death FROM patient WHERE cid=? LIMIT 2',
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
    if (
      String(snapshot.cid || '').trim() !== cid ||
      String(target.person_id) !== String(snapshot.hosxp_person_id)
    ) {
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

  const hn = String(patient.hn || '').trim();
  if (!hn || !target.patient_hn || String(target.patient_hn).trim() !== hn) {
    return { status: 'HN_LINK_CONFLICT' };
  }
  const linkCheck = verifyLinkedIdentityMatch({
    linkedIdentity,
    cid,
    hosxpPersonId: target.person_id,
    hn,
  });
  if (!linkCheck.ok) return { status: linkCheck.status };

  const hosxpVhv = await isHosxpVhv(db, target.person_id);
  const effectiveAnnualRepeat = Boolean(allowAnnualRepeat || hosxpVhv);

  const existingViruses = await findExistingVirusesByHn(db, hn, {
    checkLedger,
    allowAnnualRepeat: effectiveAnnualRepeat,
    screenDate,
    cfg,
  });
  const virusesToWrite = requested.filter((v) => !existingViruses.has(v.virus));
  const skippedViruses = requested.filter((v) => existingViruses.has(v.virus)).map((v) => v.virus);

  if (virusesToWrite.length === 0) {
    return {
      status: effectiveAnnualRepeat ? 'ALL_HEP_ALREADY_EXIST_THIS_FY' : 'ALL_HEP_ALREADY_EXIST',
      existingViruses: [...existingViruses],
      skippedViruses,
      allowAnnualRepeat: effectiveAnnualRepeat,
      isHosxpVhv: hosxpVhv,
    };
  }

  const estimatedPrice = virusesToWrite.reduce((sum, v) => sum + Number(v.price || 0), 0);

  return {
    status: 'READY_TO_IMPORT',
    hn,
    hosxpPersonId: target.person_id,
    patient,
    hosxpPerson: target,
    virusesToWrite,
    skippedViruses,
    existingViruses: [...existingViruses],
    estimatedPrice,
    servicePlaceTypeId: Number(servicePlaceTypeId) === 1 ? 1 : 2,
    allowAnnualRepeat: effectiveAnnualRepeat,
    isHosxpVhv: hosxpVhv,
  };
}

async function readBack(db, ledgerBundle, cfg = defaultCfg) {
  const m = cfg.mapping;
  const rows = Array.isArray(ledgerBundle?.rows) ? ledgerBundle.rows : [];
  if (!ledgerBundle?.vn || !ledgerBundle?.hn || rows.length === 0) {
    fail('READBACK_MISMATCH');
  }

  const vn = String(ledgerBundle.vn);
  const hn = String(ledgerBundle.hn);
  const screenDate = String(ledgerBundle.screen_date || '').slice(0, 10);
  const labOrderNumber = Number(ledgerBundle.lab_order_number);

  const [ovstRows] = await db.execute(
    'SELECT vn,hn,vstdate,pttype,doctor,spclty,main_dep FROM ovst WHERE vn=?',
    [vn]
  );
  if (
    ovstRows.length !== 1 ||
    String(ovstRows[0].hn).trim() !== hn ||
    String(ovstRows[0].vstdate || '').slice(0, 10) !== screenDate ||
    String(ovstRows[0].pttype).trim() !== m.pttype ||
    String(ovstRows[0].doctor).trim() !== m.doctor ||
    String(ovstRows[0].spclty).trim() !== m.specialty ||
    String(ovstRows[0].main_dep).trim() !== m.department
  ) {
    fail('READBACK_MISMATCH');
  }

  const [[counts]] = await db.execute(
    `SELECT
      (SELECT count(*) FROM opdscreen s WHERE s.vn=? AND length(trim(s.cc))>0) screen,
      (SELECT count(*) FROM ovstdiag d WHERE d.vn=? AND d.icd10=? AND d.diagtype='1') dx,
      (SELECT count(*) FROM ovst_seq q WHERE q.vn=?) seq,
      (SELECT count(*) FROM visit_pttype p WHERE p.vn=? AND p.pttype=?) pttype`,
    [vn, vn, m.diagnosis, vn, vn, m.pttype]
  );
  if ([counts.screen, counts.dx, counts.seq, counts.pttype].some((n) => Number(n) !== 1)) {
    fail('READBACK_MISMATCH');
  }

  const expectedTotalFee = rows.reduce((sum, r) => {
    const spec = r.virus_type === 'HBV' ? m.hbv : m.hcv;
    return sum + Number(spec.price || 0);
  }, 0);

  const [statRows] = await db.execute(
    'SELECT hn,pdx,pttype,income,item_money,uc_money,inc_nondrug FROM vn_stat WHERE vn=?',
    [vn]
  );
  if (
    statRows.length !== 1 ||
    String(statRows[0].hn).trim() !== hn ||
    String(statRows[0].pdx).trim() !== m.diagnosis ||
    String(statRows[0].pttype).trim() !== m.pttype ||
    Number(statRows[0].income) !== expectedTotalFee ||
    Number(statRows[0].item_money) !== expectedTotalFee ||
    Number(statRows[0].uc_money) !== expectedTotalFee ||
    Number(statRows[0].inc_nondrug) !== expectedTotalFee
  ) {
    fail('READBACK_MISMATCH');
  }

  const [headRows] = await db.execute(
    'SELECT vn,hn,order_date,item_count FROM lab_head WHERE lab_order_number=? AND vn=?',
    [labOrderNumber, vn]
  );
  if (
    headRows.length !== 1 ||
    String(headRows[0].hn).trim() !== hn ||
    String(headRows[0].order_date || '').slice(0, 10) !== screenDate ||
    Number(headRows[0].item_count) !== rows.length
  ) {
    fail('READBACK_MISMATCH');
  }

  const [orderRows] = await db.execute(
    'SELECT lab_items_code,lab_order_result FROM lab_order WHERE lab_order_number=?',
    [labOrderNumber]
  );
  if (orderRows.length !== rows.length) fail('READBACK_MISMATCH');

  const [feeRows] = await db.execute(
    'SELECT icode,qty,sum_price,pttype FROM opitemrece WHERE vn=?',
    [vn]
  );
  if (feeRows.length !== rows.length) fail('READBACK_MISMATCH');

  const [ppRows] = await db.execute(
    'SELECT pp_special_code,doctor,dest_hospcode,pp_special_service_place_type_id FROM pp_special WHERE vn=?',
    [vn]
  );
  if (ppRows.length !== rows.length) fail('READBACK_MISMATCH');

  for (const r of rows) {
    const spec = r.virus_type === 'HBV' ? m.hbv : m.hcv;
    const lo = orderRows.find((x) => Number(x.lab_items_code) === spec.lab);
    if (!lo || String(lo.lab_order_result).trim() !== r.lab_result) {
      fail('READBACK_MISMATCH');
    }
    const fee = feeRows.find((x) => String(x.icode).trim() === spec.fee);
    if (
      !fee ||
      Number(fee.qty) !== 1 ||
      Number(fee.sum_price) !== spec.price ||
      String(fee.pttype).trim() !== m.pttype
    ) {
      fail('READBACK_MISMATCH');
    }
    const pp = ppRows.find((x) => String(x.pp_special_code).trim() === r.pp_special_code);
    if (
      !pp ||
      String(pp.doctor).trim() !== m.doctor ||
      String(pp.dest_hospcode).trim() !== m.destHospcode
    ) {
      fail('READBACK_MISMATCH');
    }
  }

  return ledgerBundle;
}

async function writeHepVisitAttempt(
  db,
  {
    person,
    screenDate,
    hbvResult = '',
    hcvResult = '',
    servicePlaceTypeId = defaultCfg.mapping.defaultServicePlaceTypeId,
    allowAnnualRepeat = false,
    linkedIdentity = null,
    snapshot = null,
    revalidate = async () => {},
    now = () => new Date(),
    cfg = defaultCfg,
  }
) {
  const m = cfg.mapping;
  const pid = String(person?.person_id || '').trim();
  const placeId = Number(servicePlaceTypeId) === 1 ? 1 : 2;
  const hash = payloadHash({
    personId: pid,
    screenDate,
    hbvResult,
    hcvResult,
    servicePlaceTypeId: placeId,
    mappingVersion: cfg.mappingVersion,
    policy: POLICY,
  });

  const lock = 'survey-hep:' + pid;
  const [[acquired]] = await db.execute('SELECT GET_LOCK(?,5) ok', [lock]);
  if (Number(acquired.ok) !== 1) fail('IMPORT_BUSY');

  let committed = false;
  try {
    await db.beginTransaction();

    const fy = thaiFiscalYearRange(screenDate);
    const [allOld] = await db.execute(
      'SELECT * FROM survey_hep_import_ledger WHERE person_id=? FOR UPDATE',
      [pid]
    );
    const old = allowAnnualRepeat && fy
      ? allOld.filter((r) => {
          const d = String(r.screen_date || '').slice(0, 10);
          return d >= fy.start && d <= fy.end;
        })
      : allOld;
    if (old.length > 0) {
      const requested = cfg.buildRequestedViruses({ hbvResult, hcvResult }, cfg);
      const oldByVirus = new Map(old.map((r) => [String(r.virus_type).trim(), r]));
      const allExactMatch =
        requested.length > 0 &&
        requested.every((v) => oldByVirus.has(v.virus)) &&
        old.every((r) => r.payload_hash === hash && r.policy_version === POLICY);

      if (allExactMatch) {
        await readBack(
          db,
          {
            vn: old[0].vn,
            hn: old[0].hn,
            screen_date: String(old[0].screen_date || '').slice(0, 10),
            lab_order_number: old[0].lab_order_number,
            rows: old,
          },
          cfg
        );
        await db.commit();
        committed = true;
        return {
          vn: old[0].vn,
          hn: old[0].hn,
          screen_date: String(old[0].screen_date || '').slice(0, 10),
          lab_order_number: Number(old[0].lab_order_number),
          writtenViruses: old.map((r) => r.virus_type),
          skippedViruses: [],
          ppCodes: old.map((r) => r.pp_special_code),
          imported_at: old[0].imported_at,
          replayed: true,
        };
      }

      // Allow appending a newly tested second virus only if existing ledger virus(es) still match.
      const hasAddedVirus = requested.some((v) => !oldByVirus.has(v.virus));
      const existingStillMatches =
        requested.length > old.length &&
        old.every((oldRow) => {
          const req = requested.find((v) => v.virus === oldRow.virus_type);
          return (
            req &&
            oldRow.policy_version === POLICY &&
            String(oldRow.screen_date || '').slice(0, 10) === String(screenDate || '').trim() &&
            String(oldRow.lab_result).trim() === req.labResult &&
            String(oldRow.pp_special_code).trim() === req.ppCode
          );
        });

      if (!hasAddedVirus || !existingStillMatches) {
        fail('REPLAY_PAYLOAD_CHANGED');
      }
    }

    await revalidate();

    const cid = String(person?.cid || '').trim();
    await db.execute('SELECT hn FROM patient WHERE cid=? FOR UPDATE', [cid]);
    await db.execute('SELECT person_id FROM person WHERE cid=? FOR UPDATE', [cid]);

    const at = stamp(now());
    const check = await targetCheck(db, {
      person,
      screenDate,
      hbvResult,
      hcvResult,
      servicePlaceTypeId: placeId,
      snapshot,
      today: at.date,
      checkLedger: true,
      allowAnnualRepeat,
      linkedIdentity,
      cfg,
    });
    if (check.status !== 'READY_TO_IMPORT') {
      fail(check.status);
    }

    const [[right]] = await db.execute(
      'SELECT pttype,pcode,paidst,isuse FROM pttype WHERE pttype=?',
      [m.pttype]
    );
    if (right?.isuse !== 'Y' || String(right?.paidst || '').trim() !== '02') {
      fail('CATALOG_CHANGED');
    }

    const [placeRows] = await db.execute(
      'SELECT pp_special_service_place_type_id FROM pp_special_service_place_type WHERE pp_special_service_place_type_id=?',
      [placeId]
    );
    if (placeRows.length !== 1) {
      fail('CATALOG_CHANGED');
    }

    const resolvedViruses = [];
    for (const v of check.virusesToWrite) {
      const [[lab]] = await db.execute(
        'SELECT lab_items_name,lab_items_group,active_status,icode,possible_value FROM lab_items WHERE lab_items_code=?',
        [v.lab]
      );
      if (
        !lab ||
        lab.active_status !== 'Y' ||
        String(lab.icode || '').trim() !== v.fee ||
        !String(lab.possible_value || '')
          .split(/\r?\n/)
          .map((x) => x.trim())
          .includes(v.labResult)
      ) {
        fail('CATALOG_CHANGED');
      }

      const [[group]] = await db.execute(
        'SELECT lab_items_group_name FROM lab_items_group WHERE lab_items_group_code=?',
        [lab.lab_items_group]
      );
      if (!group?.lab_items_group_name) {
        fail('LAB_FORM_MISSING');
      }

      const [[fee]] = await db.execute(
        'SELECT name,price,income,istatus,paidst,unitcost,billcode,nhso_adp_type_id,nhso_adp_code FROM nondrugitems WHERE icode=?',
        [v.fee]
      );
      if (
        !fee ||
        String(fee.income || '').trim() !== v.income ||
        String(fee.billcode || '').trim() !== v.billcode ||
        Number(fee.nhso_adp_type_id) !== v.adpType ||
        String(fee.nhso_adp_code || '').trim() !== v.adpCode
      ) {
        fail('HEP_BILLING_MAPPING_CHANGED');
      }
      if (
        fee.istatus !== 'Y' ||
        Number(fee.price) !== v.price ||
        String(fee.paidst || '').trim() !== '02'
      ) {
        fail('CATALOG_CHANGED');
      }

      const [ppTypes] = await db.execute(
        "SELECT pp_special_type_id FROM pp_special_type WHERE pp_special_code=? AND is_active='Y'",
        [v.ppCode]
      );
      if (ppTypes.length !== 1) {
        fail('PP_MAPPING_CHANGED');
      }

      resolvedViruses.push({
        ...v,
        labName: lab.lab_items_name,
        labGroupCode: lab.lab_items_group,
        labGroupName: group.lab_items_group_name,
        unitcost: Number(fee.unitcost || 0),
        ppTypeId: ppTypes[0].pp_special_type_id,
      });
    }

    const vn = vnFor(screenDate, at.time);
    const [[exists]] = await db.execute('SELECT count(*) n FROM ovst WHERE vn=?', [vn]);
    if (Number(exists.n)) fail('VN_COLLISION_RETRY');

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

    const labNumber = await serial(db, 'lab_order_number');
    const diagNumber = await serial(db, 'ovst_diag_id');
    const seqNumber = await serial(db, 'ovst_seq_id');

    const totalFee = resolvedViruses.reduce((sum, v) => sum + Number(v.price || 0), 0);
    const peText = `คัดกรอง ${resolvedViruses
      .map((v) => `${v.virus}: ${v.labResult} (${v.ppCode})`)
      .join(', ')}`;
    const common = { vn, hn: check.hn, vstdate: screenDate, vsttime: at.time };

    await insert(db, 'ovst', {
      ...common,
      hos_guid: guid(),
      doctor: m.doctor,
      pttype: right.pttype,
      spclty: m.specialty,
      main_dep: m.department,
      cur_dep: m.department,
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
      register_depcode: m.department,
      promote_visit: 'N',
    });
    await insert(db, 'opdscreen', {
      ...common,
      hos_guid: guid(),
      cc: m.chiefComplaint,
      pe: peText,
      screen_dep: m.department,
    });
    await insert(db, 'ovstdiag', {
      ...common,
      ovst_diag_id: diagNumber,
      hos_guid: guid(),
      icd10: m.diagnosis,
      diagtype: '1',
      doctor: m.doctor,
    });
    await insert(db, 'vn_stat', {
      vn,
      hn: check.hn,
      vstdate: screenDate,
      hos_guid: guid(),
      pdx: m.diagnosis,
      dx_doctor: m.doctor,
      pttype: right.pttype,
      pcode: right.pcode,
      spclty: m.specialty,
      sex: check.patient.sex,
      age_y: age.y,
      age_m: age.m,
      age_d: age.d,
      cid: check.patient.cid,
      income: totalFee,
      item_money: totalFee,
      uc_money: totalFee,
      inc_nondrug: totalFee,
      paid_money: 0,
      remain_money: 0,
    });
    await insert(db, 'visit_pttype', {
      vn,
      pttype: right.pttype,
      pttype_number: 1,
      hos_guid: guid(),
    });
    await insert(db, 'lab_head', {
      vn,
      hn: check.hn,
      lab_order_number: labNumber,
      hos_guid: guid(),
      lab_order_number_guid: guid(),
      doctor_code: m.doctor,
      lab_items_group_code: resolvedViruses[0].labGroupCode,
      department: 'OPD',
      form_name: resolvedViruses[0].labGroupName,
      order_date: screenDate,
      order_time: at.time,
      report_date: screenDate,
      order_department: m.department,
      spclty: m.specialty,
      order_note: `Survey HEP ${pid}`,
      item_count: resolvedViruses.length,
      confirm_report: 'N',
    });

    const importedAt = `${at.date} ${at.time}`;
    const ledgerRows = [];
    for (const v of resolvedViruses) {
      await insert(db, 'lab_order', {
        lab_order_number: labNumber,
        lab_items_code: v.lab,
        lab_order_result: v.labResult,
        lab_items_name_ref: v.labName,
        lab_order_remark: `Survey HEP ${pid}`,
        hos_guid: guid(),
        order_type: 'A',
        confirm: 'N',
      });
      await insert(db, 'opitemrece', {
        ...common,
        hos_guid: guid(),
        icode: v.fee,
        qty: 1,
        unitprice: v.price,
        sum_price: v.price,
        cost: v.unitcost,
        doctor: m.doctor,
        pttype: right.pttype,
        paidst: right.paidst,
        income: v.income,
        item_type: 'P',
        sub_type: '3',
        dep_code: m.department,
        rxdate: screenDate,
        rxtime: at.time,
      });

      const ppId = await serial(db, 'pp_special_id');
      await insert(db, 'pp_special', {
        pp_special_id: ppId,
        vn,
        hn: check.hn,
        pp_special_type_id: v.ppTypeId,
        pp_special_code: v.ppCode,
        doctor: m.doctor,
        pp_special_service_place_type_id: placeId,
        dest_hospcode: m.destHospcode,
        entry_datetime: `${screenDate} ${at.time}`,
        hos_guid: guid(),
      });

      const ledgerKey =
        check.allowAnnualRepeat && fy
          ? `${pid}:${v.virus}:fy${fy.fiscalYear}`
          : `${pid}:${v.virus}`;
      const ledgerRow = {
        ledger_key: ledgerKey,
        person_id: pid,
        virus_type: v.virus,
        payload_hash: hash,
        vn,
        hn: check.hn,
        screen_date: screenDate,
        lab_order_number: labNumber,
        lab_result: v.labResult,
        pp_special_code: v.ppCode,
        fee_code: v.fee,
        imported_at: importedAt,
        policy_version: POLICY,
      };
      await insert(db, 'survey_hep_import_ledger', ledgerRow);
      ledgerRows.push(ledgerRow);
    }

    await readBack(
      db,
      {
        vn,
        hn: check.hn,
        screen_date: screenDate,
        lab_order_number: labNumber,
        rows: ledgerRows,
      },
      cfg
    );
    await revalidate();

    await db.commit();
    committed = true;
    return {
      vn,
      hn: check.hn,
      screen_date: screenDate,
      lab_order_number: labNumber,
      writtenViruses: resolvedViruses.map((v) => v.virus),
      skippedViruses: check.skippedViruses,
      ppCodes: resolvedViruses.map((v) => v.ppCode),
      totalFee,
      imported_at: importedAt,
      replayed: false,
    };
  } finally {
    if (!committed) await db.rollback().catch(() => {});
    await db.execute('SELECT RELEASE_LOCK(?)', [lock]).catch(() => {});
  }
}

async function writeHepVisit(db, context) {
  return retryDeadlock(() => writeHepVisitAttempt(db, context));
}

module.exports = {
  POLICY,
  stamp,
  vnFor,
  validCid,
  payloadHash,
  serial,
  thaiFiscalYearRange,
  isHosxpVhv,
  findExistingVirusesByHn,
  targetCheck,
  readBack,
  writeHepVisit,
};
