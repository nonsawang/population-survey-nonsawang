// Read-only catalog verification for HBV/HCV Screening -> HOSxP.
// Never creates visits, modifies data, or allocates serials.
const path = require('node:path');
const mysql = require('mysql2/promise');
const { readConfig } = require('./refresh-hosxp-review.cjs');
const {
  mappingVersion,
  mapping,
  ALL_HEP_PP_CODES,
} = require('./hosxp-hep-config.cjs');

const REQUIRED_TABLES = Object.freeze([
  'ovst',
  'ovst_seq',
  'opdscreen',
  'ovstdiag',
  'vn_stat',
  'visit_pttype',
  'lab_head',
  'lab_order',
  'opitemrece',
  'pp_special',
  'pp_special_type',
  'serial',
]);

const REQUIRED_SERIALS = Object.freeze([
  'lab_order_number',
  'ovst_diag_id',
  'ovst_seq_id',
  'pp_special_id',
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
    (r) =>
      String(r.pttype || '').trim() === mapping.pttype &&
      r.isuse === 'Y' &&
      String(r.paidst || '').trim() === '02',
    'PTTYPE_MAPPING'
  );

  const placeRows = Array.isArray(catalog.servicePlaces) ? catalog.servicePlaces : [];
  const placeIds = new Set(placeRows.map((r) => Number(r.pp_special_service_place_type_id)));
  if (!placeIds.has(1) || !placeIds.has(2)) {
    issues.push('SERVICE_PLACE_MAPPING');
  }

  const labRows = Array.isArray(catalog.labs) ? catalog.labs : [];
  const feeRows = Array.isArray(catalog.fees) ? catalog.fees : [];
  for (const spec of [mapping.hbv, mapping.hcv]) {
    const labMatches = labRows.filter((r) => Number(r.lab_items_code) === spec.lab);
    if (labMatches.length !== 1) {
      issues.push(`LAB_ITEM_${spec.virus}_${spec.lab}`);
    } else {
      const lab = labMatches[0];
      const vals = String(lab.possible_value || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const groupName = String(lab.lab_items_group_name || '').trim();
      if (
        lab.active_status !== 'Y' ||
        String(lab.icode || '').trim() !== spec.fee ||
        !vals.includes('Negative') ||
        !vals.includes('Positive') ||
        !groupName
      ) {
        issues.push(`LAB_ITEM_CONFIG_${spec.virus}_${spec.lab}`);
      }
    }

    const feeMatches = feeRows.filter((r) => String(r.icode || '').trim() === spec.fee);
    if (feeMatches.length !== 1) {
      issues.push(`FEE_ITEM_${spec.virus}_${spec.fee}`);
    } else {
      const fee = feeMatches[0];
      if (
        fee.istatus !== 'Y' ||
        Number(fee.price) !== spec.price ||
        String(fee.income || '').trim() !== spec.income ||
        String(fee.paidst || '').trim() !== '02' ||
        String(fee.billcode || '').trim() !== spec.billcode ||
        Number(fee.nhso_adp_type_id) !== spec.adpType ||
        String(fee.nhso_adp_code || '').trim() !== spec.adpCode
      ) {
        issues.push(`FEE_ITEM_BILLING_${spec.virus}_${spec.fee}`);
      }
    }
  }

  const ppRows = Array.isArray(catalog.ppTypes) ? catalog.ppTypes : [];
  const activeCounts = new Map();
  for (const r of ppRows) {
    if (r.is_active === 'Y') {
      const code = String(r.pp_special_code || '').trim();
      if (code) activeCounts.set(code, (activeCounts.get(code) || 0) + 1);
    }
  }
  const activePpCodes = [];
  for (const code of ALL_HEP_PP_CODES) {
    const count = activeCounts.get(code) || 0;
    if (count === 0) issues.push('PP_CODE_MISSING_OR_INACTIVE_' + code);
    else if (count > 1) issues.push('PP_CODE_DUPLICATE_ACTIVE_' + code);
    else activePpCodes.push(code);
  }

  const serialRows = Array.isArray(catalog.serials) ? catalog.serials : [];
  for (const name of REQUIRED_SERIALS) {
    const matches = serialRows.filter((r) => r.name === name);
    const val = matches.length === 1 ? Number(matches[0].serial_no) : NaN;
    if (matches.length !== 1 || !Number.isSafeInteger(val) || val < 0) {
      issues.push('SERIAL_' + name);
    }
  }

  const engineRows = Array.isArray(catalog.engines) ? catalog.engines : [];
  const engineOf = (table) => {
    const found = engineRows.find(
      (r) => String(r.table_name || r.TABLE_NAME || '') === table
    );
    return found ? String(found.engine || found.ENGINE || '') : '';
  };

  for (const name of REQUIRED_TABLES) {
    if (engineOf(name) !== 'InnoDB') issues.push('TRANSACTION_ENGINE_' + name);
  }

  const ledgerEngine = engineOf('survey_hep_import_ledger');
  if (ledgerEngine && ledgerEngine !== 'InnoDB') {
    issues.push('TRANSACTION_ENGINE_survey_hep_import_ledger');
  }
  const ledgerInstalled = ledgerEngine === 'InnoDB';

  const closeLedgerEngine = engineOf('survey_hep_close_ledger');
  if (closeLedgerEngine && closeLedgerEngine !== 'InnoDB') {
    issues.push('TRANSACTION_ENGINE_survey_hep_close_ledger');
  }
  const closeLedgerInstalled = closeLedgerEngine === 'InnoDB';

  return {
    mode: 'read_only',
    mappingVersion,
    catalogVerified: issues.length === 0,
    ledgerInstalled,
    closeLedgerInstalled,
    readyToWrite: issues.length === 0 && ledgerInstalled,
    readyToClose: issues.length === 0 && ledgerInstalled && closeLedgerInstalled,
    importEnabled: false,
    issues,
    activePpCodes,
    mapping,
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

    const engineTables = [
      ...REQUIRED_TABLES,
      'survey_hep_import_ledger',
      'survey_hep_close_ledger',
    ];
    const enginePlaceholders = engineTables.map(() => '?').join(',');
    const serialPlaceholders = REQUIRED_SERIALS.map(() => '?').join(',');
    const codePlaceholders = ALL_HEP_PP_CODES.map(() => '?').join(',');

    const queries = {
      department: ['SELECT department FROM kskdepartment WHERE depcode=?', [mapping.department]],
      specialty: ['SELECT name FROM spclty WHERE spclty=?', [mapping.specialty]],
      doctor: ['SELECT name, active FROM doctor WHERE code=?', [mapping.doctor]],
      diagnosis: ['SELECT code FROM icd101 WHERE code=?', [mapping.diagnosis]],
      pttype: ['SELECT pttype, isuse, paidst FROM pttype WHERE pttype=?', [mapping.pttype]],
      servicePlaces: [
        'SELECT pp_special_service_place_type_id FROM pp_special_service_place_type WHERE pp_special_service_place_type_id IN (1, 2)',
        [],
      ],
      labs: [
        `SELECT l.lab_items_code, l.lab_items_name, l.lab_items_group, l.active_status, l.icode, l.possible_value, g.lab_items_group_name
         FROM lab_items l
         LEFT JOIN lab_items_group g ON g.lab_items_group_code = l.lab_items_group
         WHERE l.lab_items_code IN (?, ?)`,
        [mapping.hbv.lab, mapping.hcv.lab],
      ],
      fees: [
        'SELECT icode, name, price, income, istatus, paidst, unitcost, billcode, nhso_adp_type_id, nhso_adp_code FROM nondrugitems WHERE icode IN (?, ?)',
        [mapping.hbv.fee, mapping.hcv.fee],
      ],
      ppTypes: [
        `SELECT pp_special_type_id, pp_special_code, is_active FROM pp_special_type WHERE pp_special_code IN (${codePlaceholders})`,
        [...ALL_HEP_PP_CODES],
      ],
      serials: [
        `SELECT name, serial_no FROM serial WHERE name IN (${serialPlaceholders})`,
        [...REQUIRED_SERIALS],
      ],
      engines: [
        `SELECT table_name, engine FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name IN (${enginePlaceholders})`,
        engineTables,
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
      const safe = err && err.code ? `HOSXP_HEP_PREFLIGHT_FAILED (${err.code})` : 'HOSXP_HEP_PREFLIGHT_FAILED';
      console.error(`${safe}: ตรวจการเชื่อมต่อและสิทธิ์อ่านฐานข้อมูล`);
      process.exitCode = 1;
    });
}

module.exports = {
  mappingVersion,
  mapping,
  ALL_HEP_PP_CODES,
  REQUIRED_TABLES,
  REQUIRED_SERIALS,
  verify,
  inspect,
};
