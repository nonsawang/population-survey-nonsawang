// Read-only catalog verification for Screening 2570 -> HOSxP.
// Never creates visits, modifies data, or allocates serials.
const path = require('node:path');
const mysql = require('mysql2/promise');
const { readConfig } = require('./refresh-hosxp-review.cjs');
const {
  mappingVersion,
  fiscalYear,
  mapping,
  ALL_HOSXP_PP_CODES,
} = require('./hosxp-screening2570-config.cjs');

const REQUIRED_TABLES = Object.freeze([
  'ovst',
  'ovst_seq',
  'opdscreen',
  'ovstdiag',
  'vn_stat',
  'visit_pttype',
  'pp_special',
  'pp_special_type',
  'serial',
  'person_dmht_screen_summary',
  'person_dmht_risk_screen_head',
  'person_dmht_nhso_screen',
  'person_ht_risk_bp_screen',
  'person_dm_fgc_screen',
]);

const REQUIRED_OPDSCREEN_COLUMNS = Object.freeze([
  'hos_guid',
  'vn',
  'hn',
  'vstdate',
  'vsttime',
  'cc',
  'pe',
  'screen_dep',
  'bw',
  'height',
  'bmi',
  'waist',
  'bps',
  'bpd',
  'pulse',
  'fbs',
  'smoking_type_id',
  'drinking_type_id',
]);

const REQUIRED_PP_SPECIAL_COLUMNS = Object.freeze([
  'pp_special_id',
  'vn',
  'hn',
  'pp_special_type_id',
  'pp_special_code',
  'doctor',
  'pp_special_service_place_type_id',
  'dest_hospcode',
  'entry_datetime',
  'hos_guid',
]);

const REQUIRED_SERIALS = Object.freeze([
  'pp_special_id',
  'ovst_diag_id',
  'ovst_seq_id',
  'person_dmht_screen_summary_id',
  'person_dmht_risk_screen_head_id',
  'person_dmht_nhso_screen_id',
  'person_ht_risk_bp_screen_id',
  'person_dm_fgc_screen_id',
]);

function verify(catalog) {
  const issues = [];
  const exact = (rows, check, label) => {
    const arr = Array.isArray(rows) ? rows : [];
    if (arr.length !== 1 || !check(arr[0])) issues.push(label);
  };

  exact(
    catalog.department,
    (r) => String(r.department || '').trim() === mapping.departmentName,
    'DEPARTMENT_MAPPING'
  );
  exact(
    catalog.specialty,
    (r) => String(r.name || '').replace(/\s+/g, '') === mapping.specialtyName.replace(/\s+/g, ''),
    'SPECIALTY_MAPPING'
  );
  exact(
    catalog.doctor,
    (r) => String(r.name || '').trim().includes(mapping.doctorName) && r.active === 'Y',
    'DOCTOR_MAPPING'
  );
  exact(
    catalog.diagnosis,
    (r) => String(r.code || '').trim() === mapping.diagnosis,
    'DIAGNOSIS_MAPPING'
  );
  exact(
    catalog.pttype,
    (r) => String(r.pttype || '').trim() === mapping.pttypeFallback && r.isuse === 'Y',
    'PTTYPE_MAPPING'
  );
  exact(
    catalog.servicePlace,
    (r) => Number(r.pp_special_service_place_type_id) === mapping.servicePlaceTypeId,
    'SERVICE_PLACE_MAPPING'
  );

  const serialRows = Array.isArray(catalog.serials) ? catalog.serials : [];
  for (const name of REQUIRED_SERIALS) {
    const matches = serialRows.filter((r) => r.name === name);
    const val = matches.length === 1 ? Number(matches[0].serial_no) : NaN;
    if (matches.length !== 1 || !Number.isSafeInteger(val) || val < 0) {
      issues.push('SERIAL_' + name);
    }
  }

  const engineRows = Array.isArray(catalog.engines) ? catalog.engines : [];
  const hasEngine = (table) =>
    engineRows.some(
      (r) =>
        String(r.table_name || r.TABLE_NAME || '') === table &&
        String(r.engine || r.ENGINE || '') === 'InnoDB'
    );

  for (const name of REQUIRED_TABLES) {
    if (!hasEngine(name)) issues.push('TRANSACTION_ENGINE_' + name);
  }

  const opdCols = new Set(
    (Array.isArray(catalog.opdscreenColumns) ? catalog.opdscreenColumns : []).map((r) =>
      String(r.column_name || r.COLUMN_NAME || '')
    )
  );
  for (const col of REQUIRED_OPDSCREEN_COLUMNS) {
    if (!opdCols.has(col)) issues.push('COLUMN_opdscreen_' + col);
  }

  const ppCols = new Set(
    (Array.isArray(catalog.ppSpecialColumns) ? catalog.ppSpecialColumns : []).map((r) =>
      String(r.column_name || r.COLUMN_NAME || '')
    )
  );
  for (const col of REQUIRED_PP_SPECIAL_COLUMNS) {
    if (!ppCols.has(col)) issues.push('COLUMN_pp_special_' + col);
  }

  const ppRows = Array.isArray(catalog.ppTypes) ? catalog.ppTypes : [];
  const activeCounts = new Map();
  for (const r of ppRows) {
    if (r.is_active === 'Y') {
      const code = String(r.pp_special_code || '').trim();
      if (code) activeCounts.set(code, (activeCounts.get(code) || 0) + 1);
    }
  }

  const missing = [];
  const duplicate = [];
  let activeCount = 0;
  for (const code of ALL_HOSXP_PP_CODES) {
    const count = activeCounts.get(code) || 0;
    if (count === 0) {
      missing.push(code);
      issues.push('PP_CODE_MISSING_OR_INACTIVE_' + code);
    } else if (count > 1) {
      duplicate.push(code);
      issues.push('PP_CODE_DUPLICATE_ACTIVE_' + code);
    } else {
      activeCount += 1;
    }
  }

  const ledgerInstalled = hasEngine('survey_screening2570_ledger');

  return {
    mode: 'read_only',
    catalogVerified: issues.length === 0,
    ledgerInstalled,
    readyToWrite: issues.length === 0 && ledgerInstalled,
    importEnabled: false,
    mappingVersion,
    fiscalYear,
    mapping,
    ppCodesSummary: {
      expected: ALL_HOSXP_PP_CODES.length,
      active: activeCount,
      missing,
      duplicate,
    },
    issues,
  };
}

async function inspect(config) {
  const db = await mysql.createConnection({
    host: config.HOSXP_DB_HOST,
    port: Number(config.HOSXP_DB_PORT || 3306),
    user: config.HOSXP_DB_USER,
    password: config.HOSXP_DB_PASSWORD || '',
    database: config.HOSXP_DB_NAME,
    dateStrings: true,
    connectTimeout: 8000,
  });
  try {
    await db.query('SET NAMES utf8mb4');
    await db.query('START TRANSACTION READ ONLY');

    const engineTables = [...REQUIRED_TABLES, 'survey_screening2570_ledger'];
    const enginePlaceholders = engineTables.map(() => '?').join(',');
    const opdPlaceholders = REQUIRED_OPDSCREEN_COLUMNS.map(() => '?').join(',');
    const ppColPlaceholders = REQUIRED_PP_SPECIAL_COLUMNS.map(() => '?').join(',');
    const serialPlaceholders = REQUIRED_SERIALS.map(() => '?').join(',');
    const codePlaceholders = ALL_HOSXP_PP_CODES.map(() => '?').join(',');

    const queries = {
      department: ['SELECT department FROM kskdepartment WHERE depcode=?', [mapping.department]],
      specialty: ['SELECT name FROM spclty WHERE spclty=?', [mapping.specialty]],
      doctor: ['SELECT name, active FROM doctor WHERE code=?', [mapping.doctor]],
      diagnosis: ['SELECT code FROM icd101 WHERE code=?', [mapping.diagnosis]],
      pttype: ['SELECT pttype, isuse FROM pttype WHERE pttype=?', [mapping.pttypeFallback]],
      servicePlace: [
        'SELECT pp_special_service_place_type_id FROM pp_special_service_place_type WHERE pp_special_service_place_type_id=?',
        [mapping.servicePlaceTypeId],
      ],
      serials: [
        `SELECT name, serial_no FROM serial WHERE name IN (${serialPlaceholders})`,
        [...REQUIRED_SERIALS],
      ],
      engines: [
        `SELECT table_name, engine FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN (${enginePlaceholders})`,
        engineTables,
      ],
      opdscreenColumns: [
        `SELECT column_name FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='opdscreen' AND column_name IN (${opdPlaceholders})`,
        [...REQUIRED_OPDSCREEN_COLUMNS],
      ],
      ppSpecialColumns: [
        `SELECT column_name FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='pp_special' AND column_name IN (${ppColPlaceholders})`,
        [...REQUIRED_PP_SPECIAL_COLUMNS],
      ],
      ppTypes: [
        `SELECT pp_special_type_id, pp_special_code, is_active FROM pp_special_type WHERE pp_special_code IN (${codePlaceholders})`,
        [...ALL_HOSXP_PP_CODES],
      ],
    };

    const catalog = {};
    for (const [key, [sql, args]] of Object.entries(queries)) {
      const [rows] = await db.execute(sql, args);
      catalog[key] = rows;
    }
    return verify(catalog);
  } finally {
    await db.rollback().catch(() => {});
    await db.end();
  }
}

if (require.main === module) {
  inspect(readConfig(path.resolve(__dirname, '../.env.sync')))
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      if (!report.catalogVerified) process.exitCode = 2;
    })
    .catch((err) => {
      const safe = err && err.code ? `HOSXP_PREFLIGHT_FAILED (${err.code})` : 'HOSXP_PREFLIGHT_FAILED';
      console.error(`${safe}: ตรวจการเชื่อมต่อและสิทธิ์อ่านฐานข้อมูล`);
      process.exitCode = 1;
    });
}

module.exports = {
  mapping,
  ALL_HOSXP_PP_CODES,
  REQUIRED_TABLES,
  REQUIRED_OPDSCREEN_COLUMNS,
  REQUIRED_PP_SPECIAL_COLUMNS,
  REQUIRED_SERIALS,
  verify,
  inspect,
};
