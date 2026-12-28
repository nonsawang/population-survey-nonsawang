const { randomUUID, createHash } = require('node:crypto');
const { retryDeadlock } = require('./hosxp-deadlock-retry.cjs');
const { resolveConfig } = require('./hosxp-referout-config.cjs');
const { checkTempPersonLink, verifyLinkedIdentityMatch } = require('./hosxp-identity-link-helper.cjs');

const guid = () => randomUUID().toLowerCase();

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

function ledgerKeyFor(type, personId, vn) {
  return createHash('sha256')
    .update(`referout:${String(type || '').toUpperCase()}:${String(personId || '').trim()}:${String(vn || '').trim()}`)
    .digest('hex');
}

function buildReferTexts({
  type,
  hbvPositive = false,
  hcvPositive = false,
  screenDate = '',
  appointmentDate = '',
  chronic = '',
  medications = '',
  previousDoctor = '',
  cfg = resolveConfig(),
} = {}) {
  const safeType = String(type || 'FIT').toUpperCase() === 'HEP' ? 'HEP' : 'FIT';
  const pmh = String(chronic || '').trim() && String(chronic).trim() !== '-'
    ? String(chronic).trim()
    : 'ปฏิเสธ';

  if (safeType === 'HEP') {
    const pos = [];
    if (hbvPositive) pos.push('HBsAg');
    if (hcvPositive) pos.push('Anti-HCV');
    const preDiagnosis =
      pos.length === 2
        ? 'HBsAg & Anti-HCV Positive'
        : pos.length === 1
        ? `${pos[0]} Positive`
        : 'Hepatitis B/C Screening Positive';
    const hpiParts = [
      `คัดกรองไวรัสตับอักเสบบี/ซี (Rapid Test)${screenDate ? ` วันที่ ${screenDate}` : ''} ผลบวก: ${pos.join(', ') || 'HBV/HCV Positive'}`,
      'ส่งต่อคลินิกโรคตับ รพ.ร้อยเอ็ด เพื่อตรวจยืนยัน Viral Load และประเมินการรักษา',
      appointmentDate ? `นัดหมายวันที่ ${appointmentDate}` : '',
      previousDoctor ? `เคสเดิม ${previousDoctor}` : '',
    ].filter(Boolean);
    return {
      preDiagnosis,
      fallbackPdx: cfg.mapping.hepPdx,
      hpi: hpiParts.join(' '),
      pmh,
      treatmentText: 'คัดกรองไวรัสตับอักเสบ Rapid Test ผลบวก ส่งต่อตรวจยืนยัน Viral Load',
    };
  }

  const hpiParts = [
    `คัดกรองมะเร็งลำไส้ใหญ่และไส้ตรง (FIT Test)${screenDate ? ` วันที่ ${screenDate}` : ''} ผล Positive`,
    'ส่งต่อแผนกศัลยกรรม รพ.ร้อยเอ็ด เพื่อประเมินและจองคิวส่องกล้องลำไส้ใหญ่ (Colonoscopy)',
    medications && medications !== 'ไม่มี' ? `ยาที่ได้รับ: ${medications}` : '',
    appointmentDate ? `นัดหมายวันที่ ${appointmentDate}` : '',
  ].filter(Boolean);

  return {
    preDiagnosis: 'FIT Test Positive (Colorectal cancer screening)',
    fallbackPdx: cfg.mapping.fitPdx,
    hpi: hpiParts.join(' '),
    pmh,
    treatmentText: 'คัดกรองมะเร็งลำไส้ใหญ่ (FIT Test) ผล Positive ส่งต่อประเมินส่องกล้องลำไส้ใหญ่',
  };
}

function payloadHash({
  type,
  personId,
  vn,
  referHospcode,
  pdx,
  preDiagnosis,
  hpi,
  policyVersion,
}) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        type: String(type || '').toUpperCase(),
        personId: String(personId || '').trim(),
        vn: String(vn || '').trim(),
        referHospcode: String(referHospcode || '').trim(),
        pdx: String(pdx || '').trim(),
        preDiagnosis: String(preDiagnosis || '').trim(),
        hpi: String(hpi || '').trim(),
        policyVersion,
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

async function targetCheck(db, { type, person, vn = '', screenDate = '', linkedIdentity = null, cfg = resolveConfig() }) {
  const safeType = String(type || '').toUpperCase();
  if (!['FIT', 'HEP'].includes(safeType)) return { status: 'INVALID_REFERRAL_TYPE' };

  const pid = String(person?.person_id || person?.personId || '').trim();
  const tempCheck = checkTempPersonLink(pid, linkedIdentity);
  if (!tempCheck.ok) return { status: tempCheck.status };

  const cid = String(person?.cid || '').trim();
  if (!validCid(cid)) return { status: 'INVALID_CID' };

  const [patients] = await db.execute(
    'SELECT hn, fname, lname, pttype FROM patient WHERE cid=? LIMIT 2',
    [cid]
  );
  if (patients.length !== 1) {
    return { status: patients.length ? 'DUPLICATE_PATIENT_CID' : 'PATIENT_NOT_FOUND' };
  }
  const patient = patients[0];
  const linkCheck = verifyLinkedIdentityMatch({
    linkedIdentity,
    cid,
    hosxpPersonId: null,
    hn: patient.hn,
  });
  if (!linkCheck.ok) return { status: linkCheck.status };

  const reqVn = String(vn || '').trim();
  let ovstRows = [];
  if (reqVn) {
    [ovstRows] = await db.execute(
      'SELECT vn, hn, vstdate, vsttime, doctor, main_dep, pttype FROM ovst WHERE vn=? AND hn=? LIMIT 1',
      [reqVn, patient.hn]
    );
  } else if (screenDate) {
    [ovstRows] = await db.execute(
      'SELECT vn, hn, vstdate, vsttime, doctor, main_dep, pttype FROM ovst WHERE hn=? AND vstdate=? ORDER BY vsttime DESC LIMIT 1',
      [patient.hn, String(screenDate).slice(0, 10)]
    );
  }

  if (ovstRows.length === 0) {
    return { status: 'VISIT_VN_NOT_FOUND', hn: patient.hn };
  }
  const ovst = ovstRows[0];

  const [existingRefer] = await db.execute(
    'SELECT referout_id, refer_number FROM referout WHERE vn=? LIMIT 1',
    [ovst.vn]
  );
  if (existingRefer.length > 0) {
    return {
      status: 'REFEROUT_ALREADY_EXISTS',
      existingReferoutId: Number(existingRefer[0].referout_id),
      existingReferNumber: String(existingRefer[0].refer_number || ''),
      vn: String(ovst.vn),
      hn: String(patient.hn),
    };
  }

  const [dxRows] = await db.execute(
    "SELECT icd10 FROM ovstdiag WHERE vn=? AND diagtype='1' LIMIT 1",
    [ovst.vn]
  );
  const pdx = String(dxRows[0]?.icd10 || '').trim() ||
    (safeType === 'HEP' ? cfg.mapping.hepPdx : cfg.mapping.fitPdx);

  return {
    status: 'READY_TO_IMPORT',
    hn: String(patient.hn),
    vn: String(ovst.vn),
    ovst,
    patient,
    pdx,
  };
}

async function writeReferoutAttempt(
  db,
  { type, person, referral = {}, vn = '', linkedIdentity = null, revalidate = async () => {}, now = () => new Date(), cfg = resolveConfig() }
) {
  const safeType = String(type || '').toUpperCase();
  const pid = String(person?.person_id || person?.personId || '').trim();
  const lockHash = createHash('sha256').update(`${safeType}:${pid}`).digest('hex').slice(0, 32);
  const lock = `survey-referout:${lockHash}`;
  const [[acquired]] = await db.execute('SELECT GET_LOCK(?,5) ok', [lock]);
  if (Number(acquired.ok) !== 1) fail('IMPORT_BUSY');

  let committed = false;
  try {
    await db.beginTransaction();
    await revalidate();

    const texts = buildReferTexts({
      type: safeType,
      hbvPositive: Boolean(referral.hbvPositive),
      hcvPositive: Boolean(referral.hcvPositive),
      screenDate: referral.screenDate || '',
      appointmentDate: referral.appointmentDate || '',
      chronic: person?.chronic || referral.chronic || '',
      medications: referral.medications || '',
      previousDoctor: referral.previousDoctor || '',
      cfg,
    });

    // Check idempotent ledger BEFORE targetCheck so retries replay cleanly instead of failing REFEROUT_ALREADY_EXISTS
    const [oldRows] = await db.execute(
      'SELECT * FROM survey_referout_import_ledger WHERE person_id=? AND referral_type=? ORDER BY imported_at DESC LIMIT 1 FOR UPDATE',
      [pid, safeType]
    );
    if (oldRows.length > 0 && (!vn || String(oldRows[0].vn) === String(vn))) {
      const old = oldRows[0];
      const [liveRef] = await db.execute(
        'SELECT referout_id, refer_number FROM referout WHERE referout_id=? LIMIT 1',
        [old.referout_id]
      );
      if (liveRef.length === 0) {
        // Manually deleted in HOSxP — clean stale ledger row so we can re-write cleanly
        await db.execute('DELETE FROM survey_referout_import_ledger WHERE ledger_key=?', [
          old.ledger_key,
        ]);
      } else {
        const [dxRows] = await db.execute(
          "SELECT icd10 FROM ovstdiag WHERE vn=? AND diagtype='1' LIMIT 1",
          [old.vn]
        );
        const livePdx = String(dxRows[0]?.icd10 || '').trim() || texts.fallbackPdx;
        const hashNow = payloadHash({
          type: safeType,
          personId: pid,
          vn: old.vn,
          referHospcode: cfg.mapping.referHospcode,
          pdx: livePdx,
          preDiagnosis: texts.preDiagnosis,
          hpi: texts.hpi,
          policyVersion: cfg.policyVersion,
        });
        if (old.payload_hash !== hashNow || old.policy_version !== cfg.policyVersion) {
          fail('REPLAY_PAYLOAD_CHANGED');
        }
        await db.commit();
        committed = true;
        return {
          status: 'synced',
          referoutId: Number(old.referout_id),
          referNumber: String(old.refer_number),
          vn: String(old.vn),
          hn: String(old.hn),
          replayed: true,
        };
      }
    }

    const check = await targetCheck(db, {
      type: safeType,
      person,
      vn,
      screenDate: referral.screenDate || '',
      linkedIdentity,
      cfg,
    });
    if (check.status !== 'READY_TO_IMPORT') {
      fail(check.status, check);
    }

    const at = stamp(now());
    const referDate = at.date;
    const referTime = at.time;
    const hash = payloadHash({
      type: safeType,
      personId: pid,
      vn: check.vn,
      referHospcode: cfg.mapping.referHospcode,
      pdx: check.pdx,
      preDiagnosis: texts.preDiagnosis,
      hpi: texts.hpi,
      policyVersion: cfg.policyVersion,
    });
    const ledgerKey = ledgerKeyFor(safeType, pid, check.vn);

    const referoutId = await serial(db, 'referout_id');
    const [[idExists]] = await db.execute(
      'SELECT count(*) n FROM referout WHERE referout_id=?',
      [referoutId]
    );
    if (Number(idExists.n) > 0) fail('REFEROUT_ID_COLLISION_SERIAL_LAG');

    const referNumber = String(await serial(db, 'o_refer_number'));
    const doctor = String(check.ovst?.doctor || '').trim() || cfg.mapping.fallbackDoctor;
    const depcode = String(check.ovst?.main_dep || '').trim() || cfg.mapping.fallbackDepcode;
    const pttype = String(check.ovst?.pttype || check.patient?.pttype || '').trim() || null;

    await insert(db, 'referout', {
      referout_id: referoutId,
      hos_guid: guid(),
      vn: check.vn,
      hn: check.hn,
      refer_date: referDate,
      refer_time: referTime,
      hospcode: cfg.mapping.referHospcode,
      refer_hospcode: cfg.mapping.referHospcode,
      refer_type: cfg.mapping.referType,
      refer_cause: cfg.mapping.referCause,
      rfrcs: cfg.mapping.rfrcs,
      refer_number: referNumber,
      doctor,
      depcode,
      department: cfg.mapping.department,
      refer_point: cfg.mapping.referPoint,
      pttype,
      pre_diagnosis: texts.preDiagnosis,
      pdx: check.pdx,
      pmh: texts.pmh,
      hpi: texts.hpi,
      treatment_text: texts.treatmentText,
      update_moph_phr: cfg.mapping.updateMophPhr,
    });

    await insert(db, 'survey_referout_import_ledger', {
      ledger_key: ledgerKey,
      person_id: pid,
      referral_type: safeType,
      hn: check.hn,
      vn: check.vn,
      referout_id: referoutId,
      refer_number: referNumber,
      refer_date: referDate,
      refer_hospcode: cfg.mapping.referHospcode,
      payload_hash: hash,
      imported_at: `${referDate} ${referTime}`,
      policy_version: cfg.policyVersion,
    });

    await db.commit();
    committed = true;

    return {
      status: 'synced',
      referoutId,
      referNumber,
      vn: check.vn,
      hn: check.hn,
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

async function writeReferout(db, params) {
  return retryDeadlock(() => writeReferoutAttempt(db, params));
}

module.exports = {
  stamp,
  validCid,
  maskCid,
  ledgerKeyFor,
  buildReferTexts,
  payloadHash,
  targetCheck,
  writeReferout,
};
