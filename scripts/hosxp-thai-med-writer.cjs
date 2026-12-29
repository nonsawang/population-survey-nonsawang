const { randomUUID, createHash } = require('node:crypto');
const { retryDeadlock } = require('./hosxp-deadlock-retry.cjs');
const { resolveConfig } = require('./hosxp-thai-med-config.cjs');
const { checkTempPersonLink, verifyLinkedIdentityMatch } = require('./hosxp-identity-link-helper.cjs');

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

const VALID_NED_REASONS = new Set(['EA', 'EB', 'EC', 'ED', 'EE', 'EF']);

function computeServiceStartTime(endTimeStr, maxMinutes) {
  const m = String(endTimeStr || '').match(/^(\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return String(endTimeStr || '09:00:00');
  const endSec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  const mins = Math.max(0, Math.min(240, Math.round(Number(maxMinutes) || 0)));
  const startSec = Math.max(0, endSec - mins * 60);
  const hh = String(Math.floor(startSec / 3600)).padStart(2, '0');
  const mm = String(Math.floor((startSec % 3600) / 60)).padStart(2, '0');
  const ss = String(startSec % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

async function nextPrescNedId(db) {
  const [rows] = await db.execute("SELECT serial_no FROM serial WHERE name='ovst_presc_ned_id' FOR UPDATE");
  if (rows.length === 1 && Number.isSafeInteger(Number(rows[0].serial_no))) {
    const n = Number(rows[0].serial_no) + 1;
    await db.execute("UPDATE serial SET serial_no=? WHERE name='ovst_presc_ned_id'", [n]);
    return n;
  }
  const [[maxRow]] = await db.execute('SELECT COALESCE(MAX(ovst_presc_ned_id), 0) + 1 AS next_id FROM ovst_presc_ned FOR UPDATE');
  return Number(maxRow?.next_id || 1);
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

function maskCid(value) {
  const clean = String(value || '').replace(/\D/g, '');
  if (!/^\d{13}$/.test(clean)) return '****';
  return `${clean[0]}-xxxx-xxxxx-xx-${clean[12]}`;
}

function isValidPastOrTodayDate(rawDate, today) {
  const s = String(rawDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const parsed = new Date(`${s}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== s) {
    return false;
  }
  if (today && s > today) return false;
  return true;
}

const normalized = (v) => String(v || '').trim().replace(/\s+/g, ' ');

function normalizeServiceKind(record = {}) {
  const s = String(record?.serviceKind || '').trim().toLowerCase();
  if (s === 'herbal') return 'herbal';
  if (s === 'massage') return 'massage';
  const ops = Array.isArray(record?.operations) ? record.operations : [];
  const drugs = Array.isArray(record?.herbalDrugs) ? record.herbalDrugs : [];
  if (ops.length === 0 && drugs.length > 0) return 'herbal';
  return 'massage';
}

function ledgerKeyFor(personId, screenDate, serviceKind = 'massage') {
  const kind = String(serviceKind || '').trim().toLowerCase() === 'herbal' ? 'herbal' : 'massage';
  const base = `thai-med:${String(personId || '').trim()}:${String(screenDate || '').trim()}`;
  return createHash('sha256')
    .update(kind === 'herbal' ? `${base}:herbal` : base)
    .digest('hex');
}

function payloadHash({ personId, screenDate, record = {}, policyVersion }) {
  const serviceKind = normalizeServiceKind(record);
  const ops = serviceKind === 'massage'
    ? (Array.isArray(record.operations) ? record.operations : [])
        .map((o) => `${o.itemId}:${o.minutes || 0}:${o.icode || ''}:${o.price || 0}`)
        .sort()
    : [];
  const drugs = serviceKind === 'herbal'
    ? (Array.isArray(record.herbalDrugs) ? record.herbalDrugs : [])
        .map((d) => `${d.icode}:${d.qty || 1}:${String(d.nedReason || '').trim().toUpperCase()}`)
        .sort()
    : [];
  return createHash('sha256')
    .update(
      JSON.stringify({
        personId: String(personId || '').trim(),
        screenDate: String(screenDate || '').trim(),
        serviceKind,
        inHospcodeService: record.inHospcodeService === 'Y' ? 'Y' : 'N',
        icd10Primary: String(record.icd10Primary || '').trim().toUpperCase(),
        icd10ThaiMed: String(record.icd10ThaiMed || '').trim().toUpperCase(),
        organId: Number(record.organId || 46),
        providerId: Number(record.providerId || 9),
        resultId: Number(record.resultId || 3),
        includeOpdFee: false,
        ops,
        drugs,
        policyVersion,
      })
    )
    .digest('hex');
}

function optionalNum(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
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

async function resolvePttype(db, patientPttype, cfg) {
  if (patientPttype) {
    const [rows] = await db.execute(
      'SELECT pttype, pcode, paidst, isuse FROM pttype WHERE pttype=? LIMIT 1',
      [patientPttype]
    );
    if (rows.length === 1 && rows[0].isuse === 'Y') return rows[0];
  }
  const [fallback] = await db.execute(
    'SELECT pttype, pcode, paidst, isuse FROM pttype WHERE pttype=? LIMIT 1',
    [cfg.mapping.pttypeFallback]
  );
  if (fallback.length !== 1 || fallback[0].isuse !== 'Y') fail('PTTYPE_CATALOG_CHANGED');
  return fallback[0];
}

async function targetCheck(db, { person, record, today = null, linkedIdentity = null, cfg = resolveConfig() }) {
  const pid = String(person?.person_id || '').trim();
  const tempCheck = checkTempPersonLink(pid, linkedIdentity);
  if (!tempCheck.ok) return { status: tempCheck.status };

  const cid = String(person?.cid || '').trim();
  if (!validCid(cid)) return { status: 'INVALID_CID' };

  const screenDate = String(record?.screenDate || record?.screen_date || '').trim();
  if (!isValidPastOrTodayDate(screenDate, today)) return { status: 'INVALID_SCREEN_DATE' };

  const ops = Array.isArray(record?.operations) ? record.operations : [];
  const drugs = Array.isArray(record?.herbalDrugs) ? record.herbalDrugs : [];
  if (ops.length === 0 && drugs.length === 0) return { status: 'EMPTY_SERVICE_NOT_ALLOWED' };

  const [persons] = await db.execute(
    'SELECT person_id, patient_hn, death, person_discharge_id, fname, lname, birthdate, pttype_hospmain, pttype_hospsub, pttype_no FROM person WHERE cid=? LIMIT 2',
    [cid]
  );
  if (persons.length !== 1) {
    return { status: persons.length ? 'DUPLICATE_PERSON_CID' : 'PERSON_NOT_FOUND' };
  }
  const [patients] = await db.execute(
    'SELECT hn, death, fname, lname, birthday, pttype, sex, cid FROM patient WHERE cid=? LIMIT 2',
    [cid]
  );
  if (patients.length !== 1) {
    return { status: patients.length ? 'DUPLICATE_PATIENT_CID' : 'PATIENT_NOT_FOUND' };
  }

  const target = persons[0];
  const patient = patients[0];
  if (target.death === 'Y' || patient.death === 'Y' || Number(target.person_discharge_id) === 1) {
    return { status: 'DECEASED_REQUIRES_REVIEW' };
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

  const providerId = Number(record?.providerId || 9);
  const [provRows] = await db.execute(
    'SELECT health_med_provider_id FROM health_med_provider WHERE health_med_provider_id=? LIMIT 1',
    [providerId]
  );
  if (provRows.length !== 1) {
    return { status: 'PROVIDER_NOT_FOUND' };
  }

  return {
    status: 'READY_TO_IMPORT',
    hosxpPersonId: Number(target.person_id),
    hosxpPerson: target,
    hn: String(patient.hn),
    patient,
    cfgVersion: cfg.policyVersion,
  };
}

async function writeThaiMedAttempt(
  db,
  { person, record, linkedIdentity = null, revalidate = async () => {}, now = () => new Date(), cfg = resolveConfig() }
) {
  const pid = String(person?.person_id || '').trim();
  const screenDate = String(record?.screenDate || record?.screen_date || '').trim();
  const serviceKind = normalizeServiceKind(record);
  const ledgerKey = ledgerKeyFor(pid, screenDate, serviceKind);
  const hash = payloadHash({ personId: pid, screenDate, record: { ...record, serviceKind }, policyVersion: cfg.policyVersion });

  const lock = `survey-thai-med:${ledgerKey.slice(0, 32)}`;
  const [[acquired]] = await db.execute('SELECT GET_LOCK(?,5) ok', [lock]);
  if (Number(acquired.ok) !== 1) fail('IMPORT_BUSY');

  let committed = false;
  try {
    await db.beginTransaction();

    // 1. Check idempotent ledger
    const [old] = await db.execute(
      'SELECT * FROM survey_thai_med_import_ledger WHERE ledger_key=? FOR UPDATE',
      [ledgerKey]
    );
    if (old.length > 0) {
      const [liveOvst] = await db.execute('SELECT vn FROM ovst WHERE vn=? LIMIT 1', [old[0].vn]);
      if (liveOvst.length === 0) {
        // Visit manually deleted in HOSxP — clean orphaned health_med rows & stale ledger entry
        await db.execute(
          'DELETE FROM health_med_service_operation WHERE health_med_service_id=?',
          [old[0].health_med_service_id]
        );
        await db.execute(
          'DELETE FROM health_med_service_treatment WHERE health_med_service_id=?',
          [old[0].health_med_service_id]
        );
        await db.execute('DELETE FROM health_med_service WHERE health_med_service_id=?', [
          old[0].health_med_service_id,
        ]);
        await db.execute('DELETE FROM health_med_queue WHERE health_med_queue_id=?', [
          old[0].health_med_queue_id,
        ]);
        await db.execute('DELETE FROM ovst_presc_ned WHERE vn=?', [old[0].vn]);
        await db.execute('DELETE FROM survey_thai_med_import_ledger WHERE ledger_key=?', [
          ledgerKey,
        ]);
      } else {
        if (old[0].payload_hash !== hash || old[0].policy_version !== cfg.policyVersion) {
          fail('REPLAY_PAYLOAD_CHANGED');
        }
        await db.commit();
        committed = true;
        return {
          status: 'synced',
          serviceKind,
          hosxpVn: String(old[0].vn),
          healthMedServiceId: Number(old[0].health_med_service_id),
          healthMedQueueId: Number(old[0].health_med_queue_id),
          operationCount: Number(old[0].operation_count || 0),
          drugCount: Number(old[0].drug_count || 0),
          totalPrice: Number(old[0].total_price || 0),
          replayed: true,
        };
      }
    }

    // 2. Revalidate approval + target check
    await revalidate();
    const at = stamp(now());
    const check = await targetCheck(db, { person, record, today: at.date, linkedIdentity, cfg });
    if (check.status !== 'READY_TO_IMPORT') {
      fail(check.status, check);
    }

    const [[age]] = await db.execute(
      `SELECT
        TIMESTAMPDIFF(YEAR, ?, ?) AS y,
        TIMESTAMPDIFF(MONTH, ?, ?) MOD 12 AS m,
        DATEDIFF(?, DATE_ADD(?, INTERVAL TIMESTAMPDIFF(MONTH, ?, ?) MONTH)) AS d`,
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

    const right = await resolvePttype(db, check.patient.pttype, cfg);
    const vn = vnFor(screenDate, at.time);
    const [[vnExists]] = await db.execute('SELECT count(*) n FROM ovst WHERE vn=?', [vn]);
    if (Number(vnExists.n) > 0) fail('VN_COLLISION_RETRY');

    const nowDatetime = `${screenDate} ${at.time}`;
    const rawOps = Array.isArray(record.operations) ? record.operations : [];
    const rawDrugs = Array.isArray(record.herbalDrugs) ? record.herbalDrugs : [];
    // Strict mode separation: massage writes ONLY operations; herbal writes ONLY herbal drugs.
    const ops = serviceKind === 'massage' ? rawOps : [];
    const drugs = serviceKind === 'herbal' ? rawDrugs : [];
    if (ops.length === 0 && drugs.length === 0) {
      fail('EMPTY_SERVICE_NOT_ALLOWED');
    }
    const maxOpMinutes = ops.reduce(
      (max, o) => Math.max(max, Number(o?.minutes || 0)),
      0
    );
    // Backdate service_time by operation duration on same-day visits so HOSxP's DATEOUT (DATEIN + minutes) is never in the future (prevents e-Claim P100).
    const serviceTime = screenDate === at.date ? computeServiceStartTime(at.time, maxOpMinutes) : at.time;
    const seqNumber = await serial(db, 'ovst_seq_id');
    const inHospcodeService = record.inHospcodeService === 'Y' ? 'Y' : 'N';
    const v = record.vitals || {};
    const bw = optionalNum(v.bw);
    const height = optionalNum(v.height);
    const bmi =
      bw && height && height > 0 ? Number((bw / Math.pow(height / 100, 2)).toFixed(3)) : null;

    // 3. Insert ovst + ovst_seq + opdscreen
    await insert(db, 'ovst', {
      vn,
      hn: check.hn,
      vstdate: screenDate,
      vsttime: serviceTime,
      hos_guid: guid(),
      doctor: cfg.mapping.doctor,
      hospmain: check.hosxpPerson?.pttype_hospmain || null,
      hospsub: check.hosxpPerson?.pttype_hospsub || null,
      pttype: right.pttype,
      pttypeno: check.hosxpPerson?.pttype_no || null,
      spclty: cfg.mapping.specialty,
      main_dep: cfg.mapping.department,
      cur_dep: cfg.mapping.department,
      ovstist: '01',
      ovstost: '99',
      visit_type: 'I',
      pt_subtype: 1,
      staff: cfg.mapping.staff,
    });

    await insert(db, 'ovst_seq', {
      vn,
      seq_id: seqNumber,
      nhso_seq_id: seqNumber,
      hos_guid: guid(),
      pcu_person_id: check.hosxpPersonId,
      register_depcode: cfg.mapping.department,
      promote_visit: 'N',
      update_datetime: nowDatetime,
      last_check_datetime: nowDatetime,
    });

    await insert(db, 'visit_pttype', {
      vn,
      pttype: right.pttype,
      staff: cfg.mapping.staff,
      hospmain: check.hosxpPerson?.pttype_hospmain || null,
      hospsub: check.hosxpPerson?.pttype_hospsub || null,
      pttypeno: check.hosxpPerson?.pttype_no || null,
      pttype_number: 1,
      hos_guid: guid(),
    });

    await insert(db, 'opdscreen', {
      hos_guid: guid(),
      vn,
      hn: check.hn,
      vstdate: screenDate,
      vsttime: serviceTime,
      bps: optionalNum(v.bps),
      bpd: optionalNum(v.bpd),
      hr: optionalNum(v.pulse),
      pulse: optionalNum(v.pulse),
      temperature: optionalNum(v.temperature),
      rr: optionalNum(v.rr),
      bw,
      height,
      waist: optionalNum(v.waist),
      bmi,
      cc: String(record.cc || 'ปวดเมื่อยกล้ามเนื้อ').slice(0, 200),
      found_allergy: 'N',
      smoking_type_id: Number(v.smokingTypeId || 1),
      drinking_type_id: Number(v.drinkingTypeId || 1),
      screen_dep: cfg.mapping.department,
    });

    // 4. Insert ovstdiag (Type 1 primary + Type 4 Thai Med Uxx)
    const pdx = String(record.icd10Primary || 'M626').trim().toUpperCase();
    const dx4 = String(record.icd10ThaiMed || '').trim().toUpperCase();
    const diagEntries = [{ diagtype: '1', icd10: pdx }];
    if (dx4 && dx4 !== pdx) {
      diagEntries.push({ diagtype: '4', icd10: dx4 });
    }
    for (const d of diagEntries) {
      const diagId = await serial(db, 'ovst_diag_id');
      await insert(db, 'ovstdiag', {
        ovst_diag_id: diagId,
        vn,
        hn: check.hn,
        vstdate: screenDate,
        vsttime: serviceTime,
        diagtype: d.diagtype,
        icd10: d.icd10,
        doctor: cfg.mapping.doctor,
        hos_guid: guid(),
      });
    }

    // 5. Insert health_med_service, health_med_queue, health_med_service_treatment
    const serviceId = await serial(db, 'health_med_service_id');
    const queueId = await serial(db, 'health_med_queue_id');
    const treatmentId = await serial(db, 'health_med_service_treatment_id');

    await insert(db, 'health_med_service', {
      health_med_service_id: serviceId,
      hn: check.hn,
      vn,
      health_med_service_type_id: 1,
      service_date: screenDate,
      service_time: serviceTime,
      health_med_doctor_id: cfg.mapping.healthMedDoctorId,
      health_med_treatment_type_id: 1,
      health_med_service_result_id: Number(record.resultId || 3),
      in_hospcode_service: inHospcodeService,
    });

    await insert(db, 'health_med_queue', {
      health_med_queue_id: queueId,
      hn: check.hn,
      vn,
      queue_date: screenDate,
      queue_time: serviceTime,
      staff: cfg.mapping.staff,
      accept_queue: 'Y',
      service_text: String(record.serviceText || 'บริการแพทย์แผนไทย').slice(0, 200),
      health_med_service_id: serviceId,
      health_med_service_type_id: 1,
    });

    await insert(db, 'health_med_service_treatment', {
      health_med_service_treatment_id: treatmentId,
      health_med_service_id: serviceId,
      health_med_treatment_type_id: 1,
      health_med_treatment_subtype_id: serviceKind === 'herbal' ? 1 : 2,
    });

    // 6. Insert opitemrece (either Thai Med ops OR herbal drugs, strictly separated) & health_med_service_operation
    let itemNo = 0;
    let operationTotal = 0;
    let drugTotal = 0;
    const opdFee = 0;

    for (const op of ops) {
      let opiGuid = null;
      const opIcode = String(op.icode || '').trim();
      const opPrice = Number(op.price || 0);
      if (opIcode && opPrice > 0) {
        itemNo += 1;
        opiGuid = guid();
        operationTotal += opPrice;
        await insert(db, 'opitemrece', {
          hos_guid: opiGuid,
          vn,
          hn: check.hn,
          icode: opIcode,
          qty: 1,
          unitprice: opPrice,
          sum_price: opPrice,
          cost: 0,
          vstdate: screenDate,
          vsttime: serviceTime,
          rxdate: screenDate,
          doctor: cfg.mapping.doctor,
          sub_type: '3',
          pttype: right.pttype,
          income: '11',
          staff: cfg.mapping.staff,
          paidst: right.paidst || '02',
          item_no: itemNo,
          last_modified: nowDatetime,
        });
      }

      const opRowId = await serial(db, 'health_med_service_operation_id');
      await insert(db, 'health_med_service_operation', {
        health_med_service_operation_id: opRowId,
        health_med_service_id: serviceId,
        health_med_operation_type_id: Number(op.typeId || 2),
        health_med_operation_item_id: Number(op.itemId),
        health_med_organ_id: Number(record.organId || 46),
        health_med_service_operation_time_minute: Number(op.minutes || 60),
        service_price: opPrice > 0 ? opPrice : null,
        service_icode: opIcode,
        service_qty: opIcode ? 1 : null,
        opi_guid: opiGuid,
        health_med_provider_id: Number(record.providerId || 9),
      });
    }

    for (const d of drugs) {
      const icode = String(d.icode || '').trim();
      const qty = Math.max(1, Math.min(200, Math.round(Number(d.qty || 1))));
      const [drugRows] = await db.execute(
        'SELECT icode, unitprice, unitcost, income, drugusage FROM drugitems WHERE icode=? LIMIT 1',
        [icode]
      );
      if (drugRows.length !== 1) fail('HERBAL_DRUG_NOT_FOUND', { icode });
      const master = drugRows[0];
      const unitprice = Number(master.unitprice ?? d.unitPrice ?? 0);
      const sumPrice = Number((unitprice * qty).toFixed(2));
      const cost = Number(master.unitcost ?? 0);
      const drugusage = String(master.drugusage || d.drugusage || '').trim() || null;
      itemNo += 1;
      drugTotal = Number((drugTotal + sumPrice).toFixed(2));
      const drugOpiGuid = guid();

      await insert(db, 'opitemrece', {
        hos_guid: drugOpiGuid,
        vn,
        hn: check.hn,
        icode,
        qty,
        drugusage,
        unitprice,
        sum_price: sumPrice,
        cost,
        print: 'Y',
        vstdate: screenDate,
        vsttime: serviceTime,
        rxdate: screenDate,
        doctor: cfg.mapping.doctor,
        sub_type: '1',
        pttype: right.pttype,
        income: String(master.income || '03'),
        staff: cfg.mapping.staff,
        paidst: right.paidst || '02',
        item_no: itemNo,
        last_modified: nowDatetime,
      });

      const nedReason = String(d.nedReason || '').trim().toUpperCase();
      if (VALID_NED_REASONS.has(nedReason)) {
        const nedId = await nextPrescNedId(db);
        await insert(db, 'ovst_presc_ned', {
          ovst_presc_ned_id: nedId,
          vn,
          doctor: cfg.mapping.doctor,
          icode,
          presc_reason: nedReason,
          presc_datetime: nowDatetime,
          hos_guid: guid(),
          opi_guid: drugOpiGuid,
          reason_ea: nedReason === 'EA' ? 'Y' : 'N',
          reason_eb: nedReason === 'EB' ? 'Y' : 'N',
          reason_ec: nedReason === 'EC' ? 'Y' : 'N',
          reason_ed: nedReason === 'ED' ? 'Y' : 'N',
          reason_ee: nedReason === 'EE' ? 'Y' : 'N',
          reason_ef: nedReason === 'EF' ? 'Y' : 'N',
          reason_all: nedReason,
        });
      }
    }

    const grandTotal = Number((operationTotal + drugTotal + opdFee).toFixed(2));

    // 7. Insert vn_stat
    await insert(db, 'vn_stat', {
      vn,
      hn: check.hn,
      vstdate: screenDate,
      age_y: Number(age.y),
      age_m: Number(age.m),
      age_d: Number(age.d),
      cid: check.patient.cid,
      sex: check.patient.sex,
      pttype: right.pttype,
      pcode: right.pcode || null,
      hospmain: check.hosxpPerson?.pttype_hospmain || null,
      hospsub: check.hosxpPerson?.pttype_hospsub || null,
      pttypeno: check.hosxpPerson?.pttype_no || null,
      pdx,
      dx0: dx4 && dx4 !== pdx ? dx4 : null,
      income: grandTotal,
      uc_money: grandTotal,
      paid_money: 0,
      inc11: operationTotal,
      inc12: drugTotal,
      inc14: opdFee,
      count_in_day: 1,
      count_in_month: 1,
      count_in_year: 1,
    });

    const [kindColRows] = await db.execute(
      "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE table_schema=DATABASE() AND table_name='survey_thai_med_import_ledger' AND column_name='service_kind'"
    );
    const hasServiceKindCol = Number(kindColRows?.[0]?.n || 0) > 0;

    // 8. Record idempotent ledger row
    const ledgerRow = {
      ledger_key: ledgerKey,
      person_id: pid,
      hn: check.hn,
      vn,
      screen_date: screenDate,
      ...(hasServiceKindCol ? { service_kind: serviceKind } : {}),
      health_med_service_id: serviceId,
      health_med_queue_id: queueId,
      operation_count: ops.length,
      drug_count: drugs.length,
      total_price: grandTotal,
      in_hospcode_service: inHospcodeService,
      payload_hash: hash,
      imported_at: nowDatetime,
      policy_version: cfg.policyVersion,
    };
    try {
      await insert(db, 'survey_thai_med_import_ledger', ledgerRow);
    } catch (ldgErr) {
      if (
        !hasServiceKindCol &&
        (ldgErr?.code === 'ER_DUP_ENTRY' || String(ldgErr?.message || '').includes('survey_thai_med_hn_date'))
      ) {
        fail('SPLIT_KIND_LEDGER_MIGRATION_REQUIRED');
      }
      throw ldgErr;
    }

    await db.commit();
    committed = true;

    return {
      status: 'synced',
      serviceKind,
      hosxpVn: vn,
      healthMedServiceId: serviceId,
      healthMedQueueId: queueId,
      operationCount: ops.length,
      drugCount: drugs.length,
      totalPrice: grandTotal,
      replayed: false,
    };
  } catch (err) {
    if (!committed) {
      try {
        await db.rollback();
      } catch {
        // ignore rollback error
      }
    }
    throw err;
  } finally {
    try {
      await db.execute('SELECT RELEASE_LOCK(?)', [lock]);
    } catch {
      // ignore unlock error
    }
  }
}

async function writeThaiMedVisit(db, params) {
  return retryDeadlock(() => writeThaiMedAttempt(db, params));
}

module.exports = {
  stamp,
  computeServiceStartTime,
  normalizeServiceKind,
  vnFor,
  validCid,
  maskCid,
  isValidPastOrTodayDate,
  ledgerKeyFor,
  payloadHash,
  targetCheck,
  writeThaiMedVisit,
};
