const { randomUUID, createHash } = require('node:crypto');
const { retryDeadlock } = require('./hosxp-deadlock-retry.cjs');
const { resolveConfig } = require('./hosxp-new-person-config.cjs');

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
  if (s < '1900-01-01') return false;
  const parsed = new Date(`${s}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== s) {
    return false;
  }
  if (today && s > today) return false;
  return true;
}

function toArabicDigits(value) {
  return String(value ?? '').replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664));
}

function normalizeMoo(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return '';
  const num = Number(digits);
  if (!Number.isInteger(num) || num <= 0) return '';
  return String(num);
}

// Mirrors lib/new-house-utils.mjs normalizeHouseNo()
function normalizeHouseNo(raw) {
  let s = toArabicDigits(raw).trim();
  if (!s || s === '-') return '';

  s = s
    .replace(/^(?:บ้านเลขที่|เลขที่|บ้าน|บ\.)\s*/i, '')
    .replace(/\s+(?:หมู่ที่|หมู่|ม\.)\s*\d+\s*$/i, '')
    .trim();

  s = s.replace(/\s*\/\s*/g, '/').replace(/\s*-\s*/g, '-');
  s = s.replace(/(\d+)-(\d+)/g, '$1/$2');
  s = s.replace(/\s+/g, '');

  return s
    .split('/')
    .map((part) => {
      if (!part) return '';
      if (/^\d+$/.test(part)) return String(Number(part));
      return part.replace(/^0+(?=\d)/, '');
    })
    .filter(Boolean)
    .join('/');
}

function parseAddressInts(address) {
  const norm = normalizeHouseNo(address);
  if (!norm) return { addressInt: 0, addressInt2: 0 };
  const parts = norm.split('/');
  const firstMatch = String(parts[0] || '').match(/(\d+)/);
  const secondMatch = parts[1] ? String(parts[1]).match(/(\d+)/) : null;
  const toSafeInt = (m) => {
    if (!m) return 0;
    const n = Number(m[1]);
    return Number.isSafeInteger(n) && n >= 0 && n <= 2147483647 ? n : 0;
  };
  return {
    addressInt: toSafeInt(firstMatch),
    addressInt2: toSafeInt(secondMatch),
  };
}

function formatHn(n, padLen = 7) {
  const num = Number(n);
  if (!Number.isSafeInteger(num) || num < 1) fail('INVALID_HN_NUMBER');
  return String(num).padStart(padLen, '0');
}

function parseOptionalCoord(val, min, max) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Number(n.toFixed(7));
}

function ledgerKeyFor(personId) {
  return createHash('sha256')
    .update(`new-person:${String(personId || '').trim()}`)
    .digest('hex');
}

function payloadHash({ person = {}, profile = {}, policyVersion }) {
  const residencyType = String(profile.residencyType ?? person.residency_type ?? '3').trim();
  return createHash('sha256')
    .update(
      JSON.stringify({
        personId: String(person.person_id || '').trim(),
        cid: String(person.cid || '').trim(),
        title: String(person.title || '').trim(),
        fname: String(person.fname || '').trim(),
        lname: String(person.lname || '').trim(),
        birthDate: String(person.birth_date || '').trim().slice(0, 10),
        sex: String(profile.sex || '').trim(),
        residencyType,
        pttype: String(profile.pttype || '').trim().toUpperCase(),
        hospmain: String(profile.hospmain || '').replace(/\D/g, ''),
        occupation: String(profile.occupation || '001').trim(),
        moo: residencyType === '4' ? '0' : normalizeMoo(person.moo),
        house: residencyType === '4' ? '' : normalizeHouseNo(person.house),
        allowCreateNewHouse: Boolean(profile.allowCreateNewHouse === true && residencyType !== '4'),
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

async function resolvePttype(db, requestedPttype, residencyType, cfg) {
  const candidate = String(requestedPttype || '').trim().toUpperCase();
  if (candidate) {
    const [rows] = await db.execute('SELECT pttype, isuse FROM pttype WHERE pttype=? LIMIT 1', [
      candidate,
    ]);
    if (rows.length === 1 && rows[0].isuse === 'Y') return String(rows[0].pttype).trim();
  }
  const fallbackCode =
    residencyType === '4' ? cfg.mapping.walkinPttype : cfg.mapping.pttypeFallback;
  const [fallback] = await db.execute('SELECT pttype, isuse FROM pttype WHERE pttype=? LIMIT 1', [
    fallbackCode,
  ]);
  if (fallback.length !== 1 || fallback[0].isuse !== 'Y') fail('PTTYPE_CATALOG_CHANGED');
  return String(fallback[0].pttype).trim();
}

async function targetCheck(db, { person, profile = {}, today = null, cfg = resolveConfig() }) {
  const pid = String(person?.person_id || '').trim();
  if (!pid || !pid.startsWith('P-')) return { status: 'NON_TEMP_PERSON_NOT_ALLOWED' };

  const cid = String(person?.cid || '').trim();
  if (!validCid(cid)) return { status: 'INVALID_CID' };

  const fname = String(person?.fname || '').trim();
  const lname = String(person?.lname || '').trim();
  if (!fname || !lname) return { status: 'MISSING_NAME' };

  const birthDate = String(person?.birth_date || '').trim().slice(0, 10);
  if (!isValidPastOrTodayDate(birthDate, today)) return { status: 'INVALID_BIRTH_DATE' };

  const sex = String(profile?.sex || '').trim();
  if (sex !== '1' && sex !== '2') return { status: 'MISSING_SEX' };

  const residencyType = String(profile?.residencyType ?? person?.residency_type ?? '3').trim();
  if (!['1', '3', '4'].includes(residencyType)) return { status: 'INVALID_TYPE_AREA' };

  const pttype = String(profile?.pttype || '').trim().toUpperCase();
  if (!pttype) return { status: 'MISSING_PTTYPE' };

  const hospmain = String(profile?.hospmain || '').replace(/\D/g, '');
  const occupation = String(profile?.occupation || cfg.mapping.defaultOccupation).trim().slice(0, 10) || cfg.mapping.defaultOccupation;

  // Fail-closed duplicate check against live HOSxP patient and person tables
  const [patients] = await db.execute(
    'SELECT hn, fname, lname FROM patient WHERE cid=? LIMIT 2',
    [cid]
  );
  const [persons] = await db.execute(
    'SELECT person_id, patient_hn, fname, lname FROM person WHERE cid=? LIMIT 2',
    [cid]
  );
  if (patients.length > 0 || persons.length > 0) {
    return {
      status: 'ALREADY_EXISTS_IN_HOSXP',
      existingHn: patients[0]?.hn || persons[0]?.patient_hn || null,
      existingPersonId: persons[0]?.person_id || null,
    };
  }

  // Resolve village dynamically (never assume village_id == moo)
  const targetMoo =
    residencyType === '4' ? cfg.mapping.walkinVillageMoo : normalizeMoo(person?.moo);
  if (!targetMoo && residencyType !== '4') {
    return { status: 'MISSING_IN_AREA_ADDRESS' };
  }

  const [villages] = await db.execute(
    'SELECT village_id, village_moo FROM village WHERE village_moo=? LIMIT 1',
    [targetMoo]
  );
  if (villages.length !== 1) {
    return { status: 'VILLAGE_NOT_FOUND', villageMoo: targetMoo };
  }
  const villageId = Number(villages[0].village_id);

  // Hybrid house policy
  if (residencyType === '4') {
    let [walkinRows] = await db.execute(
      'SELECT house_id, address FROM house WHERE village_id=? AND house_id=? LIMIT 1',
      [villageId, cfg.mapping.walkinHouseId]
    );
    if (walkinRows.length === 0) {
      [walkinRows] = await db.execute(
        'SELECT house_id, address FROM house WHERE village_id=? ORDER BY house_id ASC LIMIT 1',
        [villageId]
      );
    }
    if (walkinRows.length === 0) {
      return { status: 'WALKIN_HOUSE_NOT_FOUND', villageId };
    }
    return {
      status: 'READY_TO_IMPORT',
      villageId,
      villageMoo: cfg.mapping.walkinVillageMoo,
      houseId: Number(walkinRows[0].house_id),
      houseAddress: String(walkinRows[0].address || '00'),
      willCreateHouse: false,
      residencyType,
      sex,
      pttype,
      hospmain,
      occupation,
    };
  }

  const cleanHouse = String(person?.house || '').trim();
  const normHouse = normalizeHouseNo(cleanHouse);
  if (!cleanHouse || cleanHouse === '-' || !normHouse) {
    return { status: 'MISSING_IN_AREA_ADDRESS' };
  }

  const [houseRows] = await db.execute(
    'SELECT house_id, address FROM house WHERE village_id=? ORDER BY house_id ASC',
    [villageId]
  );
  const foundHouse = houseRows.find((r) => normalizeHouseNo(r.address) === normHouse);
  if (foundHouse) {
    return {
      status: 'READY_TO_IMPORT',
      villageId,
      villageMoo: targetMoo,
      houseId: Number(foundHouse.house_id),
      houseAddress: String(foundHouse.address || cleanHouse),
      willCreateHouse: false,
      residencyType,
      sex,
      pttype,
      hospmain,
      occupation,
    };
  }

  if (profile?.allowCreateNewHouse !== true) {
    return {
      status: 'HOUSE_NOT_FOUND_IN_HOSXP',
      villageId,
      villageMoo: targetMoo,
    };
  }

  return {
    status: 'READY_TO_IMPORT',
    villageId,
    villageMoo: targetMoo,
    houseId: null,
    houseAddress: cleanHouse,
    willCreateHouse: true,
    residencyType,
    sex,
    pttype,
    hospmain,
    occupation,
  };
}

async function writeNewPersonAttempt(
  db,
  { person, profile = {}, revalidate = async () => {}, now = () => new Date(), cfg = resolveConfig() }
) {
  const pid = String(person?.person_id || '').trim();
  const cid = String(person?.cid || '').trim();
  const ledgerKey = ledgerKeyFor(pid);
  const hash = payloadHash({ person, profile, policyVersion: cfg.policyVersion });

  const lock = 'survey-new-person:' + ledgerKey.slice(0, 32);
  const [[acquired]] = await db.execute('SELECT GET_LOCK(?,5) ok', [lock]);
  if (Number(acquired.ok) !== 1) fail('IMPORT_BUSY');

  let committed = false;
  try {
    await db.beginTransaction();

    // 1. Check existing ledger entry for this web person_id
    const [old] = await db.execute(
      'SELECT * FROM survey_person_import_ledger WHERE ledger_key=? FOR UPDATE',
      [ledgerKey]
    );
    if (old.length > 0) {
      const [livePatient] = await db.execute('SELECT hn FROM patient WHERE hn=? LIMIT 1', [
        old[0].hn,
      ]);
      if (livePatient.length === 0) {
        fail('LEDGER_ORPHAN_REQUIRES_REVIEW');
      }
      if (old[0].payload_hash !== hash || old[0].policy_version !== cfg.policyVersion) {
        fail('REPLAY_PAYLOAD_CHANGED');
      }
      await db.commit();
      committed = true;
      return {
        status: 'synced',
        hn: String(old[0].hn),
        hosxpPersonId: Number(old[0].hosxp_person_id),
        houseId: Number(old[0].house_id),
        createdNewHouse: old[0].created_new_house === 'Y',
        replayed: true,
      };
    }

    // 2. Guard against same CID already recorded under a different web person_id
    if (validCid(cid)) {
      const [cidLedger] = await db.execute(
        'SELECT ledger_key, hn FROM survey_person_import_ledger WHERE cid=? LIMIT 1',
        [cid]
      );
      if (cidLedger.length > 0) {
        fail('CID_ALREADY_IN_LEDGER', { existingHn: cidLedger[0].hn });
      }
    }

    // 3. Revalidate source approval state immediately before allocating serials
    await revalidate();

    const at = stamp(now());
    const nowDatetime = `${at.date} ${at.time}`;
    const check = await targetCheck(db, { person, profile, today: at.date, cfg });
    if (check.status !== 'READY_TO_IMPORT') {
      fail(check.status, check);
    }

    const activePttype = await resolvePttype(db, check.pttype, check.residencyType, cfg);
    const birthDate = String(person.birth_date || '').trim().slice(0, 10);

    // 4. Calculate age_y / age_m / age_d via MySQL date functions
    const [[age]] = await db.execute(
      `SELECT
        TIMESTAMPDIFF(YEAR, ?, ?) AS y,
        TIMESTAMPDIFF(MONTH, ?, ?) MOD 12 AS m,
        DATEDIFF(?, DATE_ADD(?, INTERVAL TIMESTAMPDIFF(MONTH, ?, ?) MONTH)) AS d`,
      [birthDate, at.date, birthDate, at.date, at.date, birthDate, birthDate, at.date]
    );
    if (Number(age.y) < 0) fail('INVALID_BIRTH_DATE');

    // 5. Optionally create new house row when explicitly confirmed (Hybrid policy)
    let houseId = check.houseId;
    let createdNewHouse = false;
    if (check.willCreateHouse) {
      houseId = await serial(db, 'house_id');
      const { addressInt, addressInt2 } = parseAddressInts(check.houseAddress);
      const lat = parseOptionalCoord(person.latitude, -90, 90);
      const lng = parseOptionalCoord(person.longitude, -180, 180);
      await insert(db, 'house', {
        house_id: houseId,
        village_id: check.villageId,
        address: check.houseAddress.slice(0, 100),
        hos_guid: guid(),
        location_area_id: 2,
        house_type_id: 1,
        house_subtype_id: 1,
        latitude: lat,
        longitude: lng,
        address_int: addressInt,
        address_int_2: addressInt2,
        last_update: nowDatetime,
      });
      createdNewHouse = true;
    }

    // 6. Allocate PCU-HN (NEVER 'HN') and guard against serial lag collision
    const hnNum = await serial(db, 'PCU-HN');
    const hn = formatHn(hnNum, cfg.mapping.hnPadLength);
    const [[hnExists]] = await db.execute('SELECT count(*) n FROM patient WHERE hn=?', [hn]);
    if (Number(hnExists.n) > 0) fail('HN_COLLISION_SERIAL_LAG');

    // 7. Allocate person_id and guard against serial lag collision
    const hosxpPersonId = await serial(db, 'person_id');
    const [[pidExists]] = await db.execute('SELECT count(*) n FROM person WHERE person_id=?', [
      hosxpPersonId,
    ]);
    if (Number(pidExists.n) > 0) fail('PERSON_ID_COLLISION_SERIAL_LAG');

    const pname = String(person.title || '').trim().slice(0, 25);
    const fname = String(person.fname || '').trim().slice(0, 100);
    const lname = String(person.lname || '').trim().slice(0, 100);
    const addrpart = check.houseAddress.slice(0, 50);
    const moopart = check.villageMoo.slice(0, 2);
    const hospmain = check.hospmain && /^\d{5}$/.test(check.hospmain) ? check.hospmain : null;

    // 8. Insert patient, ptcardno, person (verified live against HN 0027461)
    await insert(db, 'patient', {
      hos_guid: guid(),
      hn,
      pname,
      fname,
      lname,
      cid,
      birthday: birthDate,
      sex: check.sex,
      occupation: check.occupation,
      citizenship: cfg.mapping.citizenship,
      nationality: cfg.mapping.nationality,
      religion: cfg.mapping.religion,
      marrystatus: cfg.mapping.marrystatus,
      addrpart,
      moopart,
      tmbpart: cfg.mapping.tmbpart,
      amppart: cfg.mapping.amppart,
      chwpart: cfg.mapping.chwpart,
      pttype: activePttype,
      death: 'N',
      person_labor_type_id: 0,
      last_update: nowDatetime,
    });

    await insert(db, 'ptcardno', {
      hn,
      cardtype: '01',
      cardno: cid,
    });

    await insert(db, 'person', {
      person_id: hosxpPersonId,
      house_id: houseId,
      village_id: check.villageId,
      cid,
      pname,
      fname,
      lname,
      sex: check.sex,
      nationality: cfg.mapping.nationality,
      citizenship: cfg.mapping.citizenship,
      religion: cfg.mapping.religion,
      marrystatus: cfg.mapping.marrystatus,
      occupation: check.occupation,
      house_regist_type_id: Number(check.residencyType),
      birthdate: birthDate,
      has_house_regist: check.residencyType === '4' ? 'N' : 'Y',
      age_y: Number(age.y),
      age_m: Number(age.m),
      age_d: Number(age.d),
      family_id: 0,
      person_house_position_id: 2,
      patient_link: 'Y',
      patient_hn: hn,
      pttype: activePttype,
      pttype_hospmain: hospmain,
      person_discharge_id: 9,
      death: 'N',
      deformed_status: 'N',
      person_labor_type_id: 0,
      movein_date: at.date,
      discharge_date: at.date,
      last_update: nowDatetime,
      hos_guid: guid(),
    });

    // 9. Record idempotent ledger row
    await insert(db, 'survey_person_import_ledger', {
      ledger_key: ledgerKey,
      person_id: pid,
      cid,
      hn,
      hosxp_person_id: hosxpPersonId,
      house_id: houseId,
      created_new_house: createdNewHouse ? 'Y' : 'N',
      payload_hash: hash,
      imported_at: nowDatetime,
      policy_version: cfg.policyVersion,
    });

    await db.commit();
    committed = true;

    return {
      status: 'synced',
      hn,
      hosxpPersonId,
      houseId,
      villageId: check.villageId,
      createdNewHouse,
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

async function writeNewPerson(db, params) {
  return retryDeadlock(() => writeNewPersonAttempt(db, params));
}

module.exports = {
  stamp,
  validCid,
  maskCid,
  isValidPastOrTodayDate,
  normalizeMoo,
  normalizeHouseNo,
  parseAddressInts,
  formatHn,
  ledgerKeyFor,
  payloadHash,
  targetCheck,
  writeNewPerson,
};
