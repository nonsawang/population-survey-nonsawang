#!/usr/bin/env node
// Strictly read-only HOSxP referout catalog, serial, and ledger preflight check.
const path = require('node:path');
const mysql = require('mysql2/promise');
const { readEnvFile } = require('./remote-card-station.cjs');
const { resolveConfig } = require('./hosxp-referout-config.cjs');

function verify(catalog, cfg = resolveConfig()) {
  const issues = [];
  const m = cfg.mapping;

  const serialMap = new Map(
    (catalog?.serials || []).map((r) => [String(r.name), Number(r.serial_no)])
  );
  for (const name of cfg.requiredSerials) {
    if (!serialMap.has(name) || !Number.isFinite(serialMap.get(name))) {
      issues.push(`MISSING_SERIAL:${name}`);
    }
  }

  const referoutIdSerial = serialMap.get('referout_id');
  const oReferNumberSerial = serialMap.get('o_refer_number');
  const maxReferoutId = Number(catalog?.maxReferoutId ?? 0);
  const maxReferNumber = Number(catalog?.maxReferNumber ?? 0);

  if (Number.isFinite(referoutIdSerial) && referoutIdSerial < maxReferoutId) {
    issues.push('SERIAL_BEHIND_MAX:referout_id');
  }
  if (Number.isFinite(oReferNumberSerial) && oReferNumberSerial < maxReferNumber) {
    issues.push('SERIAL_BEHIND_MAX:o_refer_number');
  }

  const hasHospcode = (catalog?.hospcodes || []).some(
    (r) => String(r.hospcode).trim() === m.referHospcode
  );
  if (!hasHospcode) {
    issues.push(`MISSING_REFER_HOSPCODE:${m.referHospcode}`);
  }

  const hasRfrcs = (catalog?.rfrcsList || []).some(
    (r) => String(r.rfrcs).trim() === m.rfrcs
  );
  if (!hasRfrcs) {
    issues.push(`MISSING_RFRCS:${m.rfrcs}`);
  }

  const hasCause = (catalog?.referCauses || []).some(
    (r) => Number(r.id) === Number(m.referCause)
  );
  if (!hasCause) {
    issues.push(`MISSING_REFER_CAUSE:${m.referCause}`);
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
      policyVersion: cfg.policyVersion,
      referoutIdSerial: Number.isFinite(referoutIdSerial) ? referoutIdSerial : null,
      maxReferoutId,
      oReferNumberSerial: Number.isFinite(oReferNumberSerial) ? oReferNumberSerial : null,
      maxReferNumber,
      referHospcode: m.referHospcode,
      rfrcs: m.rfrcs,
      referCause: m.referCause,
    },
  };
}

async function inspect(db, envCfg = {}) {
  const cfg = resolveConfig(envCfg);
  const m = cfg.mapping;

  const serialPlaceholders = cfg.requiredSerials.map(() => '?').join(',');
  const [serials] = await db.execute(
    `SELECT name, serial_no FROM serial WHERE name IN (${serialPlaceholders})`,
    cfg.requiredSerials
  );
  const [[maxRow]] = await db.execute(
    "SELECT COALESCE(MAX(referout_id), 0) AS max_id FROM referout"
  );
  const [[maxNumRow]] = await db.execute(
    "SELECT COALESCE(MAX(CAST(refer_number AS UNSIGNED)), 0) AS max_num FROM referout WHERE refer_number REGEXP '^[0-9]+$'"
  );
  const [hospcodes] = await db.execute(
    'SELECT hospcode, name FROM hospcode WHERE hospcode=?',
    [m.referHospcode]
  );
  const [rfrcsList] = await db.execute(
    'SELECT rfrcs, name FROM rfrcs WHERE rfrcs=?',
    [m.rfrcs]
  );
  const [referCauses] = await db.execute(
    'SELECT id, name FROM refer_cause WHERE id=?',
    [m.referCause]
  );
  const [ledgerRows] = await db.execute(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'survey_referout_import_ledger'"
  );

  return verify(
    {
      serials,
      maxReferoutId: Number(maxRow?.max_id || 0),
      maxReferNumber: Number(maxNumRow?.max_num || 0),
      hospcodes,
      rfrcsList,
      referCauses,
      ledgerInstalled: ledgerRows.length > 0,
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
    console.error('REFEROUT_PREFLIGHT_FAILED:', err?.message || 'UNKNOWN');
    process.exitCode = 1;
  });
}

module.exports = { verify, inspect };
