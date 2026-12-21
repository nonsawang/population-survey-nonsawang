#!/usr/bin/env node
// Strictly read-only HOSxP dental catalog & ledger preflight check.
const path = require('node:path');
const mysql = require('mysql2/promise');
const { readEnvFile } = require('./remote-card-station.cjs');
const { resolveConfig } = require('./hosxp-dental-config.cjs');

function verify(catalog, cfg = resolveConfig()) {
  const issues = [];
  const m = cfg.mapping;

  if (!catalog?.departments?.some((r) => String(r.depcode) === m.department)) {
    issues.push(`MISSING_DEPARTMENT:${m.department}`);
  }
  if (!catalog?.specialties?.some((r) => String(r.spclty) === m.specialty)) {
    issues.push(`MISSING_SPECIALTY:${m.specialty}`);
  }
  if (!catalog?.doctors?.some((r) => String(r.code) === m.doctor)) {
    issues.push(`MISSING_DOCTOR:${m.doctor}`);
  }
  if (!catalog?.diagnoses?.some((r) => String(r.code) === m.diagnosis)) {
    issues.push(`MISSING_DIAGNOSIS:${m.diagnosis}`);
  }
  if (!catalog?.pttypes?.some((r) => String(r.pttype) === m.pttypeFallback && r.isuse === 'Y')) {
    issues.push(`MISSING_FALLBACK_PTTYPE:${m.pttypeFallback}`);
  }

  const serialSet = new Set((catalog?.serials || []).map((r) => String(r.name)));
  for (const s of cfg.requiredSerials) {
    if (!serialSet.has(s)) issues.push(`MISSING_SERIAL:${s}`);
  }

  const dttmSet = new Set((catalog?.dttms || []).map((r) => String(r.code)));
  const missingDttm = cfg.coreDttmCodes.filter((c) => !dttmSet.has(c));
  if (missingDttm.length > 0) {
    issues.push(`MISSING_DTTM:${missingDttm.join(',')}`);
  }

  const ppSet = new Set((catalog?.ppSpecialTypes || []).map((r) => String(r.pp_special_code)));
  const missingPp = cfg.oralPpSpecialCodes.filter((c) => !ppSet.has(c));
  if (missingPp.length > 0) {
    issues.push(`MISSING_PP_SPECIAL:${missingPp.join(',')}`);
  }

  const psSet = new Set((catalog?.personScreens || []).map((r) => Number(r.person_screen_id)));
  for (const id of [10, 11, 12]) {
    if (!psSet.has(id)) issues.push(`MISSING_PERSON_SCREEN:${id}`);
  }

  const catalogVerified = issues.length === 0;
  const ledgerInstalled = Boolean(catalog?.ledgerInstalled);
  if (!ledgerInstalled) {
    issues.push('LEDGER_NOT_INSTALLED');
  }

  return {
    catalogVerified,
    ledgerInstalled,
    readyToWrite: catalogVerified && ledgerInstalled,
    issues,
    details: {
      department: m.department,
      specialty: m.specialty,
      doctor: m.doctor,
      diagnosis: m.diagnosis,
      pttypeFallback: m.pttypeFallback,
      dttmFound: dttmSet.size,
      ppSpecialFound: ppSet.size,
      personScreenFound: psSet.size,
      serialsFound: serialSet.size,
    },
  };
}

async function inspect(db, envCfg = {}) {
  const cfg = resolveConfig(envCfg);
  const m = cfg.mapping;

  const [departments] = await db.execute(
    'SELECT depcode, department FROM kskdepartment WHERE depcode=?',
    [m.department]
  );
  const [specialties] = await db.execute(
    'SELECT spclty, name FROM spclty WHERE spclty=?',
    [m.specialty]
  );
  const [doctors] = await db.execute(
    'SELECT code, name, active FROM doctor WHERE code=?',
    [m.doctor]
  );
  const [diagnoses] = await db.execute(
    'SELECT code FROM icd101 WHERE code=?',
    [m.diagnosis]
  );
  const [pttypes] = await db.execute(
    'SELECT pttype, isuse FROM pttype WHERE pttype=?',
    [m.pttypeFallback]
  );
  const serialPlaceholders = cfg.requiredSerials.map(() => '?').join(',');
  const [serials] = await db.execute(
    `SELECT name, serial_no FROM serial WHERE name IN (${serialPlaceholders})`,
    cfg.requiredSerials
  );
  const dttmPlaceholders = cfg.coreDttmCodes.map(() => '?').join(',');
  const [dttms] = await db.execute(
    `SELECT code, name, icd10tm_operation_code FROM dttm WHERE code IN (${dttmPlaceholders})`,
    cfg.coreDttmCodes
  );
  const ppPlaceholders = cfg.oralPpSpecialCodes.map(() => '?').join(',');
  const [ppSpecialTypes] = await db.execute(
    `SELECT pp_special_type_id, pp_special_code FROM pp_special_type WHERE pp_special_code IN (${ppPlaceholders})`,
    cfg.oralPpSpecialCodes
  );
  const [personScreens] = await db.execute(
    'SELECT person_screen_id, person_screen_name FROM person_screen WHERE person_screen_id IN (10,11,12)'
  );
  const [ledgerRows] = await db.execute(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'survey_dental_import_ledger'"
  );

  return verify(
    {
      departments,
      specialties,
      doctors,
      diagnoses,
      pttypes,
      serials,
      dttms,
      ppSpecialTypes,
      personScreens,
      ledgerInstalled: ledgerRows.length === 1,
    },
    cfg
  );
}

async function main() {
  const envCfg = readEnvFile(path.resolve(__dirname, '../.env.sync'));
  const db = await mysql.createConnection({
    host: envCfg.HOSXP_DB_HOST,
    port: Number(envCfg.HOSXP_DB_PORT || 3306),
    user: envCfg.HOSXP_DB_USER,
    password: envCfg.HOSXP_DB_PASSWORD,
    database: envCfg.HOSXP_DB_NAME,
    dateStrings: true,
    connectTimeout: 8000,
  });
  try {
    await db.query('SET NAMES utf8mb4');
    const result = await inspect(db, envCfg);
    console.log(JSON.stringify(result, null, 2));
    if (!result.catalogVerified) process.exitCode = 1;
  } finally {
    await db.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('DENTAL_PREFLIGHT_FAILED:', err?.code || err?.message || 'UNKNOWN');
    process.exitCode = 1;
  });
}

module.exports = { inspect, verify };
