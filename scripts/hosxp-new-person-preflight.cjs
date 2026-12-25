#!/usr/bin/env node
// Strictly read-only HOSxP new-person registration catalog, serial, and ledger preflight check.
const path = require('node:path');
const mysql = require('mysql2/promise');
const { readEnvFile } = require('./remote-card-station.cjs');
const { resolveConfig } = require('./hosxp-new-person-config.cjs');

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

  const pcuHnSerial = serialMap.get('PCU-HN');
  const personIdSerial = serialMap.get('person_id');
  const houseIdSerial = serialMap.get('house_id');
  const maxPatientHn = Number(catalog?.maxPatientHn ?? 0);
  const maxPersonId = Number(catalog?.maxPersonId ?? 0);
  const maxHouseId = Number(catalog?.maxHouseId ?? 0);

  if (Number.isFinite(pcuHnSerial) && pcuHnSerial < maxPatientHn) {
    issues.push('SERIAL_BEHIND_MAX:PCU-HN');
  }
  if (Number.isFinite(personIdSerial) && personIdSerial < maxPersonId) {
    issues.push('SERIAL_BEHIND_MAX:person_id');
  }
  if (Number.isFinite(houseIdSerial) && houseIdSerial < maxHouseId) {
    issues.push('SERIAL_BEHIND_MAX:house_id');
  }

  const walkinVillage = (catalog?.villages || []).find(
    (v) => String(v.village_moo).trim() === m.walkinVillageMoo
  );
  if (!walkinVillage) {
    issues.push(`MISSING_WALKIN_VILLAGE:${m.walkinVillageMoo}`);
  } else {
    const hasWalkinHouse = (catalog?.walkinHouses || []).some(
      (h) =>
        Number(h.house_id) === m.walkinHouseId &&
        Number(h.village_id) === Number(walkinVillage.village_id)
    );
    if (!hasWalkinHouse) {
      issues.push(`MISSING_WALKIN_HOUSE:${m.walkinHouseId}`);
    }
  }

  const activePttypes = new Set(
    (catalog?.pttypes || [])
      .filter((r) => r.isuse === 'Y')
      .map((r) => String(r.pttype).trim())
  );
  if (!activePttypes.has(m.pttypeFallback)) {
    issues.push(`MISSING_FALLBACK_PTTYPE:${m.pttypeFallback}`);
  }
  if (!activePttypes.has(m.walkinPttype)) {
    issues.push(`MISSING_WALKIN_PTTYPE:${m.walkinPttype}`);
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
      pcuHnSerial: Number.isFinite(pcuHnSerial) ? pcuHnSerial : null,
      maxPatientHn,
      personIdSerial: Number.isFinite(personIdSerial) ? personIdSerial : null,
      maxPersonId,
      houseIdSerial: Number.isFinite(houseIdSerial) ? houseIdSerial : null,
      maxHouseId,
      walkinVillageId: walkinVillage ? Number(walkinVillage.village_id) : null,
      walkinHouseId: m.walkinHouseId,
      pttypeFallback: m.pttypeFallback,
      walkinPttype: m.walkinPttype,
      villagesFound: (catalog?.villages || []).length,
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
  const [[patientMaxRow]] = await db.execute(
    "SELECT COALESCE(MAX(CAST(hn AS UNSIGNED)), 0) AS max_hn FROM patient WHERE hn REGEXP '^[0-9]+$'"
  );
  const [[personMaxRow]] = await db.execute(
    'SELECT COALESCE(MAX(person_id), 0) AS max_person_id FROM person'
  );
  const [[houseMaxRow]] = await db.execute(
    'SELECT COALESCE(MAX(house_id), 0) AS max_house_id FROM house'
  );
  const [villages] = await db.execute(
    'SELECT village_id, village_moo, village_name FROM village ORDER BY village_id ASC'
  );
  const walkinVillage = villages.find(
    (v) => String(v.village_moo).trim() === m.walkinVillageMoo
  );
  let walkinHouses = [];
  if (walkinVillage) {
    const [rows] = await db.execute(
      'SELECT house_id, village_id, address FROM house WHERE village_id=? AND house_id=? LIMIT 5',
      [walkinVillage.village_id, m.walkinHouseId]
    );
    walkinHouses = rows;
  }
  const [pttypes] = await db.execute(
    'SELECT pttype, isuse FROM pttype WHERE pttype IN (?, ?)',
    [m.pttypeFallback, m.walkinPttype]
  );
  const [ledgerRows] = await db.execute(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'survey_person_import_ledger'"
  );

  return verify(
    {
      serials,
      maxPatientHn: Number(patientMaxRow?.max_hn || 0),
      maxPersonId: Number(personMaxRow?.max_person_id || 0),
      maxHouseId: Number(houseMaxRow?.max_house_id || 0),
      villages,
      walkinHouses,
      pttypes,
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
    console.error('NEW_PERSON_PREFLIGHT_FAILED:', err?.message || 'UNKNOWN');
    process.exitCode = 1;
  });
}

module.exports = { verify, inspect };
