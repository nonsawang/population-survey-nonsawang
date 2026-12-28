#!/usr/bin/env node
// Strictly read-only HOSxP Thai Traditional Medicine catalog, serial, and ledger preflight check.
const path = require('node:path');
const mysql = require('mysql2/promise');
const { readEnvFile } = require('./remote-card-station.cjs');
const { resolveConfig } = require('./hosxp-thai-med-config.cjs');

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
  if (!catalog?.pttypes?.some((r) => String(r.pttype) === m.pttypeFallback && r.isuse === 'Y')) {
    issues.push(`MISSING_FALLBACK_PTTYPE:${m.pttypeFallback}`);
  }

  const serialMap = new Map(
    (catalog?.serials || []).map((r) => [String(r.name), Number(r.serial_no)])
  );
  for (const name of cfg.requiredSerials) {
    if (!serialMap.has(name) || !Number.isFinite(serialMap.get(name))) {
      issues.push(`MISSING_SERIAL:${name}`);
    }
  }

  const maxChecks = [
    ['health_med_queue_id', Number(catalog?.maxQueueId ?? 0)],
    ['health_med_service_id', Number(catalog?.maxServiceId ?? 0)],
    ['health_med_service_operation_id', Number(catalog?.maxOperationId ?? 0)],
    ['health_med_service_treatment_id', Number(catalog?.maxTreatmentId ?? 0)],
  ];
  for (const [name, maxVal] of maxChecks) {
    const serVal = serialMap.get(name);
    if (Number.isFinite(serVal) && serVal < maxVal) {
      issues.push(`SERIAL_BEHIND_MAX:${name}`);
    }
  }

  const providerSet = new Set(
    (catalog?.providers || []).map((r) => Number(r.health_med_provider_id))
  );
  for (const pid of [6, 9, 10]) {
    if (!providerSet.has(pid)) {
      issues.push(`MISSING_PROVIDER:${pid}`);
    }
  }

  const nondrugSet = new Set((catalog?.nondrugs || []).map((r) => String(r.icode).trim()));
  for (const code of ['3903052', '3905558', m.opdServiceIcode]) {
    if (!nondrugSet.has(code)) {
      issues.push(`MISSING_NONDRUG:${code}`);
    }
  }

  const catalogVerified = issues.length === 0;
  const ledgerInstalled = Boolean(catalog?.ledgerInstalled);
  const closeLedgerInstalled = Boolean(catalog?.closeLedgerInstalled);
  if (!ledgerInstalled) {
    issues.push('LEDGER_NOT_INSTALLED');
  }

  return {
    catalogVerified,
    ledgerInstalled,
    closeLedgerInstalled,
    readyToWrite: catalogVerified && ledgerInstalled,
    readyToClose: catalogVerified && ledgerInstalled && closeLedgerInstalled,
    issues,
    details: {
      policyVersion: cfg.policyVersion,
      department: m.department,
      specialty: m.specialty,
      doctor: m.doctor,
      healthMedDoctorId: m.healthMedDoctorId,
      providersFound: providerSet.size,
      nondrugsFound: nondrugSet.size,
      herbalDrugsFound: (catalog?.herbalDrugs || []).length,
      serials: Object.fromEntries(
        cfg.requiredSerials.map((k) => [k, serialMap.has(k) ? serialMap.get(k) : null])
      ),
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
    'SELECT code, name FROM doctor WHERE code=?',
    [m.doctor]
  );
  const [pttypes] = await db.execute(
    'SELECT pttype, isuse FROM pttype WHERE pttype=?',
    [m.pttypeFallback]
  );
  const serPh = cfg.requiredSerials.map(() => '?').join(',');
  const [serials] = await db.execute(
    `SELECT name, serial_no FROM serial WHERE name IN (${serPh})`,
    cfg.requiredSerials
  );
  const [[maxes]] = await db.execute(`
    SELECT
      (SELECT COALESCE(MAX(health_med_queue_id),0) FROM health_med_queue) AS max_q,
      (SELECT COALESCE(MAX(health_med_service_id),0) FROM health_med_service) AS max_s,
      (SELECT COALESCE(MAX(health_med_service_operation_id),0) FROM health_med_service_operation) AS max_op,
      (SELECT COALESCE(MAX(health_med_service_treatment_id),0) FROM health_med_service_treatment) AS max_tr
  `);
  const [providers] = await db.execute(
    'SELECT health_med_provider_id, health_med_provider_full_name FROM health_med_provider WHERE health_med_provider_id IN (6,9,10)'
  );
  const opPh = cfg.coreOpIcodes.map(() => '?').join(',');
  const [nondrugs] = await db.execute(
    `SELECT icode, name FROM nondrugitems WHERE icode IN (${opPh})`,
    cfg.coreOpIcodes
  );
  const drugPh = cfg.coreHerbalIcodes.map(() => '?').join(',');
  const [herbalDrugs] = await db.execute(
    `SELECT icode, name, istatus FROM drugitems WHERE icode IN (${drugPh}) AND istatus='Y'`,
    cfg.coreHerbalIcodes
  );
  const [ledgerRows] = await db.execute(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('survey_thai_med_import_ledger','survey_thai_med_close_ledger')"
  );
  const installedSet = new Set(
    (ledgerRows || []).map((r) => String(r.table_name || r.TABLE_NAME || ''))
  );

  return verify(
    {
      departments,
      specialties,
      doctors,
      pttypes,
      serials,
      maxQueueId: Number(maxes?.max_q || 0),
      maxServiceId: Number(maxes?.max_s || 0),
      maxOperationId: Number(maxes?.max_op || 0),
      maxTreatmentId: Number(maxes?.max_tr || 0),
      providers,
      nondrugs,
      herbalDrugs,
      ledgerInstalled: installedSet.has('survey_thai_med_import_ledger'),
      closeLedgerInstalled: installedSet.has('survey_thai_med_close_ledger'),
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
    await db.query('START TRANSACTION READ ONLY');
    const result = await inspect(db, envCfg);
    await db.query('COMMIT');
    console.log(JSON.stringify(result, null, 2));
    if (!result.catalogVerified) process.exitCode = 1;
  } finally {
    await db.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('THAI_MED_PREFLIGHT_FAILED:', err?.message || 'UNKNOWN');
    process.exitCode = 1;
  });
}

module.exports = { verify, inspect };
