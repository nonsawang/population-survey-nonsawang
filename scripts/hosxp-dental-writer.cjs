const { randomUUID, createHash } = require('node:crypto');
const { retryDeadlock } = require('./hosxp-deadlock-retry.cjs');
const { resolveConfig } = require('./hosxp-dental-config.cjs');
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

function ledgerKeyFor(personId, screenDate) {
  return createHash('sha256')
    .update(`dental:${String(personId || '').trim()}:${String(screenDate || '').trim()}`)
    .digest('hex');
}

function payloadHash({ personId, screenDate, record, policyVersion }) {
  const s = record?.summary || {};
  return createHash('sha256')
    .update(
      JSON.stringify({
        personId: String(personId || '').trim(),
        screenDate: String(screenDate || '').trim(),
        dentalCareTypeId: Number(record?.dental_care_type_id || 5),
        servicePlaceTypeId: Number(record?.service_place_type_id || 1),
        pteeth: Number(s.pteeth || 0),
        pcaries: Number(s.pcaries || 0),
        pfilling: Number(s.pfilling || 0),
        pextract: Number(s.pextract || 0),
        dteeth: Number(s.dteeth || 0),
        dcaries: Number(s.dcaries || 0),
        dfilling: Number(s.dfilling || 0),
        dextract: Number(s.dextract || 0),
        gumResult: Number(s.gumResult ?? 0),
        dtmainCodes: [...(record?.dtmain_codes || [])].sort(),
        icd10Codes: [...(record?.icd10_codes || [])].sort(),
        ppSpecialCodes: [...(record?.pp_special_codes || [])].sort(),
        policyVersion,
      })
    )
    .digest('hex');
}

// Account 1 (person_screen_head + person_screen_result) plan for age 3 and age 12
function resolvePersonScreenPlan({ age, summary = {}, servicePlaceTypeId = 1, schoolTypeId = null } = {}) {
  const n = Number(age);
  const locationId = Number(servicePlaceTypeId) === 2 ? (schoolTypeId ? 4 : 3) : 1;

  if (n === 3) {
    const hasCaries = Number(summary.dcaries || 0) + Number(summary.pcaries || 0) > 0;
    return {
      typeId: 3, // ตรวจรักษาฟัน เด็ก 3 ปี
      locationId,
      results: [
        {
          personScreenId: 10, // ตรวจรักษาฟันเด็กอายุ 3 ปี (1=ปกติ, 2=ฟันผุ)
          value: hasCaries ? '2' : '1',
          normalFlag: hasCaries ? 'N' : 'Y',
        },
      ],
    };
  }

  if (n === 12) {
    const cariesCount = Number(summary.pcaries || 0) + Number(summary.dcaries || 0);
    const fillingCount = Number(summary.pfilling || 0) + Number(summary.dfilling || 0);
    const results = [
      {
        personScreenId: 11, // ตรวจรักษาฟันเด็กอายุ 12 ปี (1=ปกติ, 2=ฟันผุ)
        value: cariesCount > 0 ? '2' : '1',
        normalFlag: cariesCount > 0 ? 'N' : 'Y',
      },
    ];
    if (cariesCount > 0) {
      results.push({
        personScreenId: 12, // ได้รับการตรวจรักษาฟัน (1=ได้รับการรักษา, 2=ไม่รับการรักษา)
        value: fillingCount > 0 ? '1' : '2',
        normalFlag: fillingCount > 0 ? 'Y' : 'N',
      });
    }
    return {
      typeId: 4, // ตรวจรักษาฟัน เด็ก 12 ปี
      locationId,
      results,
    };
  }

  return null;
}

function resolveAdviceFlags(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      advice1: 'N',
      advice2: 'N',
      advice3: 'Y',
      advice4: 'N',
      advice5: 'N',
      advice6: 'N',
      advice7: 'N',
      advice8: 'N',
    };
  }
  const out = {};
  for (const key of ['advice1', 'advice2', 'advice3', 'advice4', 'advice5', 'advice6', 'advice7', 'advice8']) {
    const val = raw[key];
    out[key] = val === 'Y' || val === true ? 'Y' : 'N';
  }
  return out;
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
  if (cfg.mapping.pttypePolicy === 'patient_or_fallback' && patientPttype) {
    const [rows] = await db.execute(
      'SELECT pttype,pcode,paidst,isuse FROM pttype WHERE pttype=?',
      [patientPttype]
    );
    if (rows.length === 1 && rows[0].isuse === 'Y') return rows[0];
  }
  const [fallback] = await db.execute(
    'SELECT pttype,pcode,paidst,isuse FROM pttype WHERE pttype=?',
    [cfg.mapping.pttypeFallback]
  );
  if (fallback.length !== 1 || fallback[0].isuse !== 'Y') fail('CATALOG_CHANGED');
  return fallback[0];
}

async function targetCheck(db, { person, record, today = null, linkedIdentity = null, cfg = resolveConfig() }) {
  const pid = String(person?.person_id || '').trim();
  const tempCheck = checkTempPersonLink(pid, linkedIdentity);
  if (!tempCheck.ok) return { status: tempCheck.status };

  const cid = String(person?.cid || '').trim();
  if (!validCid(cid)) return { status: 'INVALID_CID' };

  const screenDate = String(record?.screen_date || '').trim();
  if (!isValidPastOrTodayDate(screenDate, today)) return { status: 'INVALID_SCREEN_DATE' };

  const [persons] = await db.execute(
    'SELECT person_id,patient_hn,death,person_discharge_id,fname,lname,birthdate,pttype_hospmain,pttype_hospsub,pttype_no FROM person WHERE cid=? LIMIT 2',
    [cid]
  );
  if (persons.length !== 1) {
    return { status: persons.length ? 'DUPLICATE_PERSON_CID' : 'PERSON_NOT_FOUND' };
  }
  const [patients] = await db.execute(
    'SELECT hn,death,fname,lname,birthday,pttype,sex,cid,chwpart,amppart,tmbpart,moopart FROM patient WHERE cid=? LIMIT 2',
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

  const [sameDay] = await db.execute(
    'SELECT vn,main_dep,cur_dep,spclty FROM ovst WHERE hn=? AND vstdate=? ORDER BY vsttime DESC',
    [patient.hn, screenDate]
  );
  let visitMode = 'new_visit';
  let attachVn = null;
  if (sameDay.length > 0) {
    if (cfg.mapping.existingVisitPolicy === 'attach_same_day') {
      visitMode = 'attach_same_day';
      attachVn = sameDay[0].vn;
    } else if (cfg.mapping.existingVisitPolicy === 'attach_same_day_dental') {
      const dentalVisit = sameDay.find(
        (r) =>
          String(r.spclty || '').trim() === cfg.mapping.specialty ||
          String(r.cur_dep || '').trim() === cfg.mapping.department ||
          String(r.main_dep || '').trim() === cfg.mapping.department
      );
      if (dentalVisit) {
        visitMode = 'attach_same_day';
        attachVn = dentalVisit.vn;
      }
    }
  }

  return {
    status: 'READY_TO_IMPORT',
    hosxpPersonId: target.person_id,
    hosxpPerson: target,
    hn: patient.hn,
    patient,
    visitMode,
    attachVn,
  };
}

async function writeDentalAttempt(
  db,
  { person, record, linkedIdentity = null, revalidate = async () => {}, now = () => new Date(), cfg = resolveConfig() }
) {
  const pid = String(person?.person_id || '').trim();
  const screenDate = String(record?.screen_date || '').trim();
  const ledgerKey = ledgerKeyFor(pid, screenDate);
  const hash = payloadHash({
    personId: pid,
    screenDate,
    record,
    policyVersion: cfg.policyVersion,
  });

  const lock = 'survey-dental:' + ledgerKey.slice(0, 32);
  const [[acquired]] = await db.execute('SELECT GET_LOCK(?,5) ok', [lock]);
  if (Number(acquired.ok) !== 1) fail('IMPORT_BUSY');

  let committed = false;
  try {
    await db.beginTransaction();

    const [old] = await db.execute(
      'SELECT * FROM survey_dental_import_ledger WHERE ledger_key=? FOR UPDATE',
      [ledgerKey]
    );
    if (old.length > 0) {
      const [liveOvst] = await db.execute('SELECT vn FROM ovst WHERE vn=? LIMIT 1', [old[0].vn]);
      if (liveOvst.length === 0) {
        // Visit was deleted in HOSxP — clean orphaned dental_care, dt_list, and stale ledger row, then re-import cleanly.
        if (old[0].dental_care_id) {
          await db.execute('DELETE FROM dental_care WHERE dental_care_id=? AND vn=?', [
            old[0].dental_care_id,
            old[0].vn,
          ]);
        }
        await db.execute('DELETE FROM dt_list WHERE vn=?', [old[0].vn]);
        await db.execute('DELETE FROM survey_dental_import_ledger WHERE ledger_key=?', [ledgerKey]);
      } else {
        if (old[0].payload_hash !== hash || old[0].policy_version !== cfg.policyVersion) {
          fail('REPLAY_PAYLOAD_CHANGED');
        }
        await db.commit();
        committed = true;
        return {
          status: 'synced',
          hosxpVn: old[0].vn,
          dentalCareId: old[0].dental_care_id,
          dtmainCount: Number(old[0].dtmain_count || 0),
          ppSpecialCount: Number(old[0].pp_special_count || 0),
          personScreenHeadId: old[0].person_screen_head_id || null,
          replayed: true,
        };
      }
    }

    await revalidate();

    const cid = String(person?.cid || '').trim();
    await db.execute('SELECT hn FROM patient WHERE cid=? FOR UPDATE', [cid]);
    await db.execute('SELECT person_id FROM person WHERE cid=? FOR UPDATE', [cid]);

    const at = stamp(now());
    const check = await targetCheck(db, { person, record, today: at.date, linkedIdentity, cfg });
    if (check.status !== 'READY_TO_IMPORT') fail(check.status);

    const [[hnExists]] = await db.execute(
      'SELECT vn FROM survey_dental_import_ledger WHERE hn=? AND screen_date=? FOR UPDATE',
      [check.hn, screenDate]
    ) || [[null]];
    if (hnExists?.vn) fail('HN_ALREADY_IMPORTED_THIS_DATE');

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

    const right = await resolvePttype(db, check.patient.pttype, cfg);
    const nowDatetime = `${screenDate} ${at.time}`;
    const ccText =
      Number(record?.service_place_type_id) === 2
        ? cfg.mapping.chiefComplaintOutreach || cfg.mapping.chiefComplaint
        : cfg.mapping.chiefComplaint;

    let vn;
    if (check.visitMode === 'new_visit') {
      vn = vnFor(screenDate, at.time);
      const [[exists]] = await db.execute('SELECT count(*) n FROM ovst WHERE vn=?', [vn]);
      if (Number(exists.n)) fail('VN_COLLISION_RETRY');

      const diagNumber = await serial(db, 'ovst_diag_id');
      const seqNumber = await serial(db, 'ovst_seq_id');
      const common = { vn, hn: check.hn, vstdate: screenDate, vsttime: at.time };

      await insert(db, 'ovst', {
        ...common,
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
        pcu_person_id: Number(check.hosxpPersonId),
        register_depcode: cfg.mapping.department,
        promote_visit: 'N',
        update_datetime: nowDatetime,
        last_check_datetime: nowDatetime,
      });
      const adviceFlags = resolveAdviceFlags(record?.summary?.adviceFlags);
      await insert(db, 'opdscreen', {
        ...common,
        hos_guid: guid(),
        cc: ccText,
        screen_dep: cfg.mapping.department,
        checkup: 'Y',
        ...adviceFlags,
        advice7_note: String(record?.care_text || '').trim() || '',
        found_allergy: 'N',
      });
      await insert(db, 'ovstdiag', {
        ...common,
        ovst_diag_id: diagNumber,
        hos_guid: guid(),
        icd10: cfg.mapping.diagnosis,
        diagtype: '1',
        doctor: cfg.mapping.doctor,
      });
      await insert(db, 'visit_pttype', {
        vn,
        pttype: right.pttype,
        pttype_number: 1,
        hos_guid: guid(),
      });
    } else {
      vn = check.attachVn;
    }

    // Add missing dental ICD-10 diagnoses as secondary diagtype='4' (matching HN 0006140 K020 diagtype='4')
    const [existingDx] = await db.execute('SELECT icd10 FROM ovstdiag WHERE vn=?', [vn]);
    const dxSet = new Set((existingDx || []).map((r) => String(r.icd10 || '').trim()).filter(Boolean));
    const desiredDx = [...(record?.icd10_codes || [])]
      .map((c) => {
        const clean = String(c || '').trim();
        return clean === 'K029' ? 'K020' : clean;
      })
      .filter(Boolean);
    const hasFluoride = (record?.dtmain_codes || []).some(
      (tm) => cfg.dttmBehavior?.[String(tm || '').trim()]?.icdMode === 'fluoride'
    );
    const hasK02 = [...dxSet, ...desiredDx].some((c) => c.startsWith('K02'));
    if ((hasFluoride || record?.summary?.needFluoride === 'Y') && !hasK02) {
      desiredDx.push('K020');
    }
    for (const code of desiredDx) {
      if (!code || dxSet.has(code)) continue;
      const diagId = await serial(db, 'ovst_diag_id');
      await insert(db, 'ovstdiag', {
        vn,
        hn: check.hn,
        vstdate: screenDate,
        vsttime: at.time,
        ovst_diag_id: diagId,
        hos_guid: guid(),
        icd10: code,
        diagtype: dxSet.size === 0 ? '1' : '4',
        doctor: cfg.mapping.doctor,
      });
      dxSet.add(code);
    }

    // 1. Write dental_care (43-file DENTAL) if not already on VN
    const s = record?.summary || {};
    const gums = record?.gum_sextants || {};
    const [existingDc] = await db.execute('SELECT dental_care_id FROM dental_care WHERE vn=? LIMIT 1', [vn]);
    let dentalCareId = existingDc?.[0]?.dental_care_id || null;
    if (!dentalCareId) {
      dentalCareId = await serial(db, 'dental_care_id');
      await insert(db, 'dental_care', {
        dental_care_id: dentalCareId,
        vn,
        dental_care_type_id: Number(record?.dental_care_type_id || 5),
        dental_care_service_place_type_id: Number(record?.service_place_type_id || 1),
        pteeth: Number(s.pteeth || 0),
        pcaries: Number(s.pcaries || 0),
        pfilling: Number(s.pfilling || 0),
        pextract: Number(s.pextract || 0),
        dteeth: Number(s.dteeth || 0),
        dcaries: Number(s.dcaries || 0),
        dfilling: Number(s.dfilling || 0),
        dextract: Number(s.dextract || 0),
        need_fluoride: s.needFluoride === 'Y' ? 'Y' : 'N',
        need_scaling: s.needScaling === 'Y' ? 'Y' : 'N',
        need_sealant: Number(s.needSealant || 0),
        need_pfilling: Number(s.needPfilling || 0),
        need_dfilling: Number(s.needDfilling || 0),
        need_pextract: Number(s.needPextract || 0),
        need_dextract: Number(s.needDextract || 0),
        need_sealant_tc: s.needSealantTc || null,
        need_pfilling_tc: s.needPfillingTc || null,
        need_dfilling_tc: s.needDfillingTc || null,
        need_pextract_tc: s.needPextractTc || null,
        need_dextract_tc: s.needDextractTc || null,
        dental_care_nprosthesis_id: Number(s.nprosthesisId || 4),
        denture_type_id: Number(s.dentureTypeId || 0) || null,
        permanent_perma: Number(s.permanentPerma || 0),
        permanent_prost: Number(s.permanentProst || 0),
        prosthesis_prost: Number(s.prosthesisProst || 0),
        dental_care_gum_type_id: Number(s.gumResult ?? 0),
        dental_care_gum_type_id_1: Number(gums['1'] ?? 0),
        dental_care_gum_type_id_2: Number(gums['2'] ?? 0),
        dental_care_gum_type_id_3: Number(gums['3'] ?? 0),
        dental_care_gum_type_id_4: Number(gums['4'] ?? 0),
        dental_care_gum_type_id_5: Number(gums['5'] ?? 0),
        dental_care_gum_type_id_6: Number(gums['6'] ?? 0),
        dental_care_gum_type_result: Number(s.gumResult ?? 0),
        dental_care_school_type_id: record?.school_type_id ? Number(record.school_type_id) : null,
        dental_care_school_class_type_id: record?.school_class_type_id ? Number(record.school_class_type_id) : null,
        doctor: cfg.mapping.doctor,
        entry_datetime: nowDatetime,
        care_text: record?.care_text || null,
        teeth_code: s.teethCodeSummary || null,
        treatment_plan: record?.treatment_plan || null,
        age_y: age.y,
        age_m: age.m,
        age_d: age.d,
        hos_guid: guid(),
      });
    }

    // 2. Write dtmain procedures + linked opitemrece fee items (matching HN 0006140 VN 691224135751)
    const [existingDt] = await db.execute('SELECT tmcode FROM dtmain WHERE vn=?', [vn]);
    const dtSet = new Set((existingDt || []).map((r) => String(r.tmcode || '').trim()));
    let dtmainCount = 0;
    let opitemreceCount = 0;
    let dentalTotal = 0;
    let opdFeeTotal = 0;
    let otherTotal = 0;

    for (const rawTm of record?.dtmain_codes || []) {
      const tmcode = String(rawTm || '').trim();
      if (!tmcode || dtSet.has(tmcode)) continue;
      const [tmInfo] = await db.execute(
        'SELECT d.code, d.icd9cm, d.icd10, d.icode, d.opd_price1, n.price AS item_price, n.income AS item_income FROM dttm d LEFT JOIN nondrugitems n ON d.icode=n.icode WHERE d.code=? LIMIT 1',
        [tmcode]
      );
      if (tmInfo.length !== 1) fail('DTTM_NOT_FOUND', tmcode);

      const behavior = cfg.dttmBehavior?.[tmcode] || {
        icd9: tmInfo[0].icd9cm || '8931',
        icdMode: 'primary',
        ttcode: '01',
      };
      const fee = Number(tmInfo[0].item_price ?? tmInfo[0].opd_price1 ?? 0) || 0;
      let icd = cfg.mapping.diagnosis;
      if (behavior.icdMode === 'fluoride') {
        const k02List = [...dxSet].filter((c) => c.startsWith('K02'));
        icd = k02List.includes('K020') ? 'K020' : k02List[0] || behavior.defaultIcd || 'K020';
      }
      const icd9 = behavior.icd9 || tmInfo[0].icd9cm || '8931';
      const ttcode = behavior.ttcode || '01';
      const itemCode = String(tmInfo[0].icode || '').trim();
      const opiGuid = itemCode && fee > 0 ? guid() : null;

      const dtId = await serial(db, 'dtmain_id');
      await insert(db, 'dtmain', {
        dtmain_id: dtId,
        vn,
        hn: check.hn,
        vstdate: screenDate,
        vsttime: at.time,
        tmcode,
        ttcode,
        icd,
        icd9,
        doctor: cfg.mapping.doctor,
        staff: cfg.mapping.staff,
        fee,
        qty_count: 1,
        depcode: cfg.mapping.department,
        begin_time: nowDatetime,
        end_time: nowDatetime,
        update_datetime: nowDatetime,
        opi_guid: opiGuid,
        report_update: 'Y',
        dtmain_guid: guid(),
        hos_guid: guid(),
      });
      dtSet.add(tmcode);
      dtmainCount += 1;

      if (opiGuid) {
        const incomeCode = String(tmInfo[0].item_income || '13').trim() || '13';
        await insert(db, 'opitemrece', {
          hos_guid: opiGuid,
          vn,
          hn: check.hn,
          icode: itemCode,
          qty: 1,
          idr: 'N/A',
          iperday: 0,
          iperdose: 0,
          unitprice: fee,
          sum_price: fee,
          cost: 0,
          vstdate: screenDate,
          vsttime: at.time,
          rxdate: screenDate,
          rxtime: at.time,
          dep_code: cfg.mapping.department,
          sub_type: '3',
          pttype: right.pttype,
          income: incomeCode,
          staff: cfg.mapping.staff,
          paidst: right.paidst || '02',
          item_no: -1,
          last_modified: nowDatetime,
        });
        if (incomeCode === '13') dentalTotal += fee;
        else if (incomeCode === '12') opdFeeTotal += fee;
        else otherTotal += fee;
        opitemreceCount += 1;
      }
    }

    // 2b. Standard OPD service fee (3000976 -> income 12 -> vn_stat.inc14) on new dental visits
    if (
      check.visitMode === 'new_visit' &&
      cfg.mapping.includeOpdServiceFee !== false &&
      cfg.mapping.opdServiceIcode
    ) {
      const [feeRows] = await db.execute(
        'SELECT icode, price, income, istatus FROM nondrugitems WHERE icode=? LIMIT 1',
        [cfg.mapping.opdServiceIcode]
      );
      const feeItem = feeRows?.[0];
      const feePrice = Number(feeItem?.price || 0);
      if (feeItem && String(feeItem.istatus || 'Y').toUpperCase() === 'Y' && feePrice > 0) {
        const incomeCode = String(feeItem.income || '12').trim() || '12';
        await insert(db, 'opitemrece', {
          hos_guid: guid(),
          vn,
          hn: check.hn,
          icode: feeItem.icode,
          qty: 1,
          unitprice: feePrice,
          sum_price: feePrice,
          cost: 0,
          vstdate: screenDate,
          vsttime: at.time,
          rxdate: screenDate,
          rxtime: at.time,
          dep_code: cfg.mapping.department,
          sub_type: '3',
          pttype: right.pttype,
          income: incomeCode,
          staff: cfg.mapping.staff,
          paidst: right.paidst || '02',
          item_no: 1,
          last_modified: nowDatetime,
        });
        if (incomeCode === '12') opdFeeTotal += feePrice;
        else if (incomeCode === '13') dentalTotal += feePrice;
        else otherTotal += feePrice;
        opitemreceCount += 1;
      }
    }

    // 2c. Ensure dt_list entry exists for HOSxP Dental workbench queue
    const [existingDtList] = await db.execute('SELECT vn FROM dt_list WHERE vn=? LIMIT 1', [vn]);
    if (existingDtList.length === 0) {
      await insert(db, 'dt_list', {
        vn,
        hos_guid: guid(),
      });
    }

    // 2d. Insert vn_stat after ovstdiag & opitemrece so dx0..dx5 and inc11/inc14/income match HOSxP
    const grandTotal = dentalTotal + opdFeeTotal + otherTotal;
    if (check.visitMode === 'new_visit') {
      const isUcLike = String(right.paidst || '02') === '02';
      const secondaryDx = [...dxSet].filter((c) => c !== cfg.mapping.diagnosis);
      const aid =
        `${check.patient.chwpart || ''}${check.patient.amppart || ''}${check.patient.tmbpart || ''}` || null;
      await insert(db, 'vn_stat', {
        vn,
        hn: check.hn,
        vstdate: screenDate,
        hos_guid: guid(),
        pdx: cfg.mapping.diagnosis,
        main_pdx: cfg.mapping.diagnosis.slice(0, 3),
        dx0: secondaryDx[0] || null,
        dx1: secondaryDx[1] || null,
        dx2: secondaryDx[2] || null,
        dx3: secondaryDx[3] || null,
        dx4: secondaryDx[4] || null,
        dx5: secondaryDx[5] || null,
        dx_doctor: cfg.mapping.doctor,
        pttype: right.pttype,
        pcode: right.pcode,
        spclty: cfg.mapping.specialty,
        sex: check.patient.sex,
        age_y: age.y,
        age_m: age.m,
        age_d: age.d,
        cid: check.patient.cid,
        aid,
        moopart: check.patient.moopart || null,
        hospmain: check.hosxpPerson?.pttype_hospmain || null,
        hospsub: check.hosxpPerson?.pttype_hospsub || null,
        pttypeno: check.hosxpPerson?.pttype_no || null,
        hcode: cfg.mapping.destHospcode,
        ym: screenDate.slice(0, 7),
        ill_visit: 'Y',
        pt_subtype: 1,
        income: grandTotal,
        item_money: grandTotal,
        uc_money: isUcLike ? grandTotal : 0,
        paid_money: isUcLike ? 0 : grandTotal,
        remain_money: 0,
        inc_nondrug: 0,
        inc11: dentalTotal,
        inc14: opdFeeTotal,
      });
    }

    // 3. Write pp_special rows (skip duplicates on same VN)
    const [existingPp] = await db.execute('SELECT pp_special_type_id FROM pp_special WHERE vn=?', [vn]);
    const ppTypeSet = new Set((existingPp || []).map((r) => Number(r.pp_special_type_id)));
    let ppSpecialCount = 0;
    for (const code of record?.pp_special_codes || []) {
      const [ppTypes] = await db.execute(
        'SELECT pp_special_type_id FROM pp_special_type WHERE pp_special_code=? LIMIT 1',
        [code]
      );
      if (ppTypes.length !== 1) fail('PP_MAPPING_CHANGED', code);
      const typeId = Number(ppTypes[0].pp_special_type_id);
      if (ppTypeSet.has(typeId)) continue;
      const ppId = await serial(db, 'pp_special_id');
      await insert(db, 'pp_special', {
        pp_special_id: ppId,
        vn,
        hn: check.hn,
        pp_special_type_id: typeId,
        pp_special_code: code,
        doctor: cfg.mapping.doctor,
        pp_special_service_place_type_id: Number(record?.service_place_type_id || 1),
        dest_hospcode: cfg.mapping.destHospcode,
        entry_datetime: `${screenDate} ${at.time}`,
        hos_guid: guid(),
      });
      ppTypeSet.add(typeId);
      ppSpecialCount += 1;
    }

    // 4. Write Account 1 oral screening (person_screen_head + person_screen_result) for ages 3 and 12
    let personScreenHeadId = null;
    const psPlan = resolvePersonScreenPlan({
      age: Number(age.y),
      summary: s,
      servicePlaceTypeId: record?.service_place_type_id,
      schoolTypeId: record?.school_type_id,
    });
    if (psPlan) {
      const [existingHead] = await db.execute(
        'SELECT person_screen_head_id FROM person_screen_head WHERE person_id=? AND person_screen_date=? AND person_screen_type_id=? LIMIT 1',
        [check.hosxpPersonId, screenDate, psPlan.typeId]
      );
      if (existingHead.length > 0) {
        personScreenHeadId = existingHead[0].person_screen_head_id;
      } else {
        personScreenHeadId = await serial(db, 'person_screen_head_id');
        await insert(db, 'person_screen_head', {
          person_screen_head_id: personScreenHeadId,
          person_id: Number(check.hosxpPersonId),
          person_screen_date: screenDate,
          person_screen_location_id: psPlan.locationId,
          person_screen_type_id: psPlan.typeId,
          staff: cfg.mapping.staff,
          hos_guid: guid(),
        });
        for (const item of psPlan.results) {
          const resId = await serial(db, 'person_screen_result_id');
          await insert(db, 'person_screen_result', {
            person_screen_result_id: resId,
            person_screen_head_id: personScreenHeadId,
            person_screen_id: item.personScreenId,
            person_screen_result: item.value,
            person_screen_result_normal: item.normalFlag,
            hos_guid: guid(),
          });
        }
      }
    }

    // 5. Record idempotent ledger row
    await insert(db, 'survey_dental_import_ledger', {
      ledger_key: ledgerKey,
      person_id: pid,
      hn: check.hn,
      vn,
      screen_date: screenDate,
      payload_hash: hash,
      dental_care_id: dentalCareId,
      dtmain_count: dtmainCount,
      pp_special_count: ppSpecialCount,
      person_screen_head_id: personScreenHeadId,
      imported_at: `${screenDate} ${at.time}`,
      policy_version: cfg.policyVersion,
    });

    await db.commit();
    committed = true;

    return {
      status: 'synced',
      hosxpVn: vn,
      visitMode: check.visitMode,
      dentalCareId,
      dtmainCount,
      opitemreceCount,
      totalFee: grandTotal,
      ppSpecialCount,
      personScreenHeadId,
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

async function writeDentalVisit(db, params) {
  return retryDeadlock(() => writeDentalAttempt(db, params));
}

module.exports = {
  stamp,
  vnFor,
  validCid,
  ledgerKeyFor,
  payloadHash,
  resolvePersonScreenPlan,
  targetCheck,
  writeDentalVisit,
};
