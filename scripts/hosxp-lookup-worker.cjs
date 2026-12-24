#!/usr/bin/env node
// On-demand read-only HOSxP person lookup worker for Supabase lookup queue.
// Never writes to HOSxP and never logs raw CID, patient names, or birth dates.

const crypto = require('node:crypto');
const path = require('node:path');
const { readEnvFile, createSupabaseRpcClient } = require('./remote-card-station.cjs');

const VALID_MOOS = new Set(['1', '2', '3', '4', '5', '6', '7', '8', '14', '18', '19', '20', '21', '22', '23']);

function cleanDigits(raw) {
  return String(raw ?? '').replace(/\D/g, '');
}

function normalizeMoo(raw) {
  const d = cleanDigits(raw);
  if (!d) return '';
  const n = Number(d);
  return Number.isInteger(n) && n > 0 ? String(n) : '';
}

function isMissingQueueError(error) {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || '').toUpperCase();
  return (
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    code === '42883' ||
    code === '42P01' ||
    code === 'HTTP_404' ||
    msg.includes('HOSXP_LOOKUP_CLAIM') ||
    msg.includes('DOES NOT EXIST')
  );
}

function pickBestPersonRow(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const scored = [...rows].sort((a, b) => {
    const score = (r) => {
      let s = 0;
      if (String(r.death || '').toUpperCase() !== 'Y') s += 10;
      if (['1', '3'].includes(String(r.house_regist_type_id ?? '').trim())) s += 5;
      if (String(r.patient_hn || '').trim()) s += 2;
      return s;
    };
    return score(b) - score(a);
  });
  return scored[0];
}

function pickBestPatientRow(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const alive = rows.find((r) => String(r.death || '').toUpperCase() !== 'Y');
  return alive || rows[0];
}

async function lookupPersonInHosxp(db, rawCid) {
  const cid = cleanDigits(rawCid);
  if (!/^\d{13}$/.test(cid)) {
    throw new Error('INVALID_CID');
  }

  await db.query('SET NAMES utf8mb4');

  const [personRows] = await db.execute(
    `SELECT p.person_id, p.cid, p.patient_hn, p.pname, p.fname, p.lname, p.sex,
            DATE_FORMAT(p.birthdate, '%Y-%m-%d') AS birthdate,
            p.house_regist_type_id, p.person_discharge_id, p.death, p.pttype,
            h.address AS house_address, v.village_moo, v.village_name
       FROM person p
       LEFT JOIN house h ON p.house_id = h.house_id
       LEFT JOIN village v ON COALESCE(h.village_id, p.village_id) = v.village_id
      WHERE p.cid = ?
      LIMIT 5`,
    [cid]
  );

  let [patientRows] = await db.execute(
    `SELECT hn, cid, pname, fname, lname, sex,
            DATE_FORMAT(birthday, '%Y-%m-%d') AS birthday,
            addrpart, moopart, type_area, death, pttype
       FROM patient
      WHERE cid = ?
      LIMIT 5`,
    [cid]
  );

  const person = pickBestPersonRow(personRows);
  let patient = pickBestPatientRow(patientRows);

  if (person && !patient && String(person.patient_hn || '').trim()) {
    const [byHnRows] = await db.execute(
      `SELECT hn, cid, pname, fname, lname, sex,
              DATE_FORMAT(birthday, '%Y-%m-%d') AS birthday,
              addrpart, moopart, type_area, death, pttype
         FROM patient
        WHERE hn = ?
        LIMIT 1`,
      [String(person.patient_hn).trim()]
    );
    patient = pickBestPatientRow(byHnRows);
  }

  if (!person && !patient) {
    return { found: false };
  }

  if (person) {
    const moo = normalizeMoo(person.village_moo ?? patient?.moopart);
    const typeArea = String(person.house_regist_type_id ?? patient?.type_area ?? '').trim();
    const inArea = ['1', '3'].includes(typeArea) && VALID_MOOS.has(moo);
    return {
      found: true,
      candidate: {
        source: 'person',
        cid,
        hn: String(person.patient_hn || patient?.hn || '').trim(),
        hosxpPersonId: person.person_id !== undefined && person.person_id !== null ? String(person.person_id) : '',
        title: String(person.pname || patient?.pname || '').trim(),
        fname: String(person.fname || patient?.fname || '').trim(),
        lname: String(person.lname || patient?.lname || '').trim(),
        sex: String(person.sex || patient?.sex || '').trim(),
        birthDate: String(person.birthdate || patient?.birthday || '').trim(),
        house: String(person.house_address || patient?.addrpart || '').trim(),
        moo,
        villageName: String(person.village_name || '').trim(),
        houseRegistTypeId: ['1', '2', '3', '4', '5'].includes(typeArea) ? typeArea : '',
        personDischargeId: person.person_discharge_id ? String(person.person_discharge_id) : '9',
        death: String(person.death || patient?.death || 'N').trim().toUpperCase() === 'Y' ? 'Y' : 'N',
        pttype: String(person.pttype || patient?.pttype || '').trim(),
        duplicatePersonCount: Array.isArray(personRows) ? personRows.length : 0,
        duplicatePatientCount: Array.isArray(patientRows) ? patientRows.length : 0,
        inArea,
      },
    };
  }

  const moo = normalizeMoo(patient.moopart);
  const typeArea = String(patient.type_area ?? '').trim();
  return {
    found: true,
    candidate: {
      source: 'patient_only',
      cid,
      hn: String(patient.hn || '').trim(),
      hosxpPersonId: '',
      title: String(patient.pname || '').trim(),
      fname: String(patient.fname || '').trim(),
      lname: String(patient.lname || '').trim(),
      sex: String(patient.sex || '').trim(),
      birthDate: String(patient.birthday || '').trim(),
      house: String(patient.addrpart || '').trim(),
      moo,
      villageName: '',
      houseRegistTypeId: ['1', '2', '3', '4', '5'].includes(typeArea) ? typeArea : '',
      personDischargeId: '9',
      death: String(patient.death || 'N').trim().toUpperCase() === 'Y' ? 'Y' : 'N',
      pttype: String(patient.pttype || '').trim(),
      duplicatePersonCount: 0,
      duplicatePatientCount: Array.isArray(patientRows) ? patientRows.length : 0,
      inArea: false,
    },
  };
}

function createHosxpDbFactory(fileCfg) {
  return async function openDb() {
    const mysql = require('mysql2/promise');
    return mysql.createConnection({
      host: fileCfg.HOSXP_DB_HOST,
      port: Number(fileCfg.HOSXP_DB_PORT || 3306),
      user: fileCfg.HOSXP_DB_USER,
      password: fileCfg.HOSXP_DB_PASSWORD,
      database: fileCfg.HOSXP_DB_NAME,
      dateStrings: true,
      connectTimeout: Number(fileCfg.HOSXP_DB_CONNECT_TIMEOUT_MS || 10000),
      charset: 'utf8mb4',
    });
  };
}

async function processOneLookupPass({ client, dbFactory, logger = console }) {
  const owner = crypto.randomUUID();
  const claim = await client.rpc('hosxp_lookup_claim', { p_owner: owner });
  if (claim?.error) {
    if (isMissingQueueError(claim.error)) {
      return { processed: false, tableMissing: true };
    }
    throw new Error(`LOOKUP_CLAIM_FAILED:${claim.error.code || 'UNKNOWN'}`);
  }

  const job = claim?.data;
  if (!job || !job.id) {
    return { processed: false, tableMissing: false };
  }

  let db;
  let state = 'failed';
  let result = null;
  let errText = null;
  try {
    db = await dbFactory();
    await db.query('START TRANSACTION READ ONLY');
    const lookup = await lookupPersonInHosxp(db, job.query_cid);
    if (lookup.found && lookup.candidate) {
      state = 'found';
      result = lookup.candidate;
    } else {
      state = 'not_found';
    }
  } catch (err) {
    state = 'failed';
    errText = 'เชื่อมต่อหรือค้นหาฐาน HOSxP ไม่สำเร็จ';
    logger?.error?.(`[hosxp-lookup] job=${job.id} error=${err?.code || 'DB_ERROR'}`);
  } finally {
    if (db) {
      try {
        await db.rollback();
      } catch {
        // ignore rollback errors on read-only connection
      }
      try {
        await db.end();
      } catch {
        // ignore close errors
      }
    }
  }

  const fin = await client.rpc('hosxp_lookup_finish', {
    p_id: job.id,
    p_owner: owner,
    p_state: state,
    p_result: result,
    p_error: errText,
  });
  if (fin?.error) {
    throw new Error(`LOOKUP_FINISH_FAILED:${fin.error.code || 'UNKNOWN'}`);
  }

  logger?.log?.(`[hosxp-lookup] job=${job.id} state=${state}`);
  return { processed: true, tableMissing: false, state };
}

async function main() {
  const args = process.argv.slice(2);
  const envFile = path.resolve(__dirname, '../.env.sync');
  const fileCfg = readEnvFile(envFile);

  const cidArg = args.find((a) => a.startsWith('--cid='));
  if (cidArg) {
    const cid = cleanDigits(cidArg.slice(6));
    const dbFactory = createHosxpDbFactory(fileCfg);
    const db = await dbFactory();
    try {
      await db.query('START TRANSACTION READ ONLY');
      const res = await lookupPersonInHosxp(db, cid);
      const summary = res.found
        ? {
            found: true,
            source: res.candidate.source,
            hasHn: Boolean(res.candidate.hn),
            hasPersonId: Boolean(res.candidate.hosxpPersonId),
            inArea: Boolean(res.candidate.inArea),
            moo: res.candidate.moo,
            typeArea: res.candidate.houseRegistTypeId,
          }
        : { found: false };
      console.log(JSON.stringify(summary));
    } finally {
      await db.rollback().catch(() => {});
      await db.end().catch(() => {});
    }
    return;
  }

  const supabaseUrl = process.env.SUPABASE_URL || fileCfg.SUPABASE_URL || fileCfg.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || fileCfg.SUPABASE_SERVICE_ROLE_KEY;
  const client = createSupabaseRpcClient(supabaseUrl, serviceKey);
  const dbFactory = createHosxpDbFactory(fileCfg);

  if (args.includes('--once')) {
    const out = await processOneLookupPass({ client, dbFactory });
    console.log(JSON.stringify(out));
    return;
  }

  console.log('[hosxp-lookup] worker started (read-only HOSxP)');
  for (;;) {
    try {
      const out = await processOneLookupPass({ client, dbFactory });
      if (out.tableMissing) {
        await new Promise((r) => setTimeout(r, 30000));
        continue;
      }
      await new Promise((r) => setTimeout(r, out.processed ? 250 : 1200));
    } catch (err) {
      console.error(`[hosxp-lookup] pass error: ${err?.message || 'UNKNOWN'}`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[hosxp-lookup] fatal: ${err?.code || err?.message || 'UNKNOWN'}`);
    process.exitCode = 1;
  });
}

module.exports = {
  lookupPersonInHosxp,
  processOneLookupPass,
  createHosxpDbFactory,
};
