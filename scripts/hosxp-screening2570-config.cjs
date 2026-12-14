const rawConfig = require('../config/hosxp-screening2570.json');

const ALL_HOSXP_PP_CODES = Object.freeze([
  '1B0030', '1B0031',
  '1B0210', '1B0211', '1B0280', '1B0281',
  '1B1140', '1B1141', '1B1142',
  '1B1200', '1B1201', '1B1213', '1B1220', '1B1221',
  '1B1240', '1B1241', '1B1242', '1B1243', '1B1244', '1B1245',
  '1B1250', '1B1251', '1B1252', '1B1253', '1B1254', '1B1255', '1B1256', '1B1257', '1B1258',
  '1B1260', '1B1261', '1B1270', '1B1271', '1B1280', '1B1281', '1B1282', '1B1284', '1B1285',
  '1B501', '1B502', '1B503', '1B504', '1B505', '1B506', '1B509',
  '1B51', '1B52', '1B530', '1B531', '1B532',
  '1B600', '1B601', '1B602', '1B603', '1B604', '1B610', '1B611', '1B612',
  '1K10', '1K11', '1K12',
]);

const SMOKING_SUB_CODES = new Set([
  '1B501', '1B502', '1B503', '1B504', '1B505', '1B506', '1B509',
]);

function normalizePpCodesForHosxp(codes = []) {
  const unique = Array.from(
    new Set((Array.isArray(codes) ? codes : []).map((c) => String(c || '').trim()).filter(Boolean))
  );
  const mappedNotes = [];
  if (!unique.includes('1B50')) {
    return { hosxpCodes: unique, mappedNotes };
  }
  const hasSmokingSub = unique.some((c) => SMOKING_SUB_CODES.has(c));
  const hosxpCodes = [];
  if (hasSmokingSub) {
    for (const c of unique) {
      if (c !== '1B50') hosxpCodes.push(c);
    }
    mappedNotes.push('ตัดหัวข้อ 1B50 (ใช้รหัสย่อย HOSxP แทน)');
  } else {
    for (const c of unique) {
      const next = c === '1B50' ? '1B509' : c;
      if (!hosxpCodes.includes(next)) hosxpCodes.push(next);
    }
    mappedNotes.push('แปลง 1B50 → 1B509 (สูบบุหรี่ ไม่ระบุรายละเอียด)');
  }
  return { hosxpCodes, mappedNotes };
}

function validateConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') throw new Error('SCREENING2570_CONFIG_INVALID');
  if (typeof cfg.mappingVersion !== 'string' || !cfg.mappingVersion.trim()) {
    throw new Error('SCREENING2570_CONFIG_INVALID');
  }
  if (!Number.isSafeInteger(cfg.fiscalYear) || cfg.fiscalYear < 2560) {
    throw new Error('SCREENING2570_CONFIG_INVALID');
  }
  const isoRe = /^\d{4}-\d{2}-\d{2}$/;
  if (!isoRe.test(cfg.fiscalStart || '') || !isoRe.test(cfg.fiscalEnd || '') || cfg.fiscalStart >= cfg.fiscalEnd) {
    throw new Error('SCREENING2570_CONFIG_INVALID');
  }
  const m = cfg.mapping;
  if (!m || typeof m !== 'object') throw new Error('SCREENING2570_CONFIG_INVALID');

  const reqStr = [
    'department',
    'departmentName',
    'specialty',
    'specialtyName',
    'doctor',
    'doctorName',
    'diagnosis',
    'pttypeFallback',
    'destHospcode',
    'chiefComplaint',
  ];
  for (const k of reqStr) {
    if (typeof m[k] !== 'string' || !m[k].trim()) {
      throw new Error('SCREENING2570_CONFIG_INVALID');
    }
  }
  if (!Number.isSafeInteger(m.servicePlaceTypeId) || ![1, 2].includes(m.servicePlaceTypeId)) {
    throw new Error('SCREENING2570_CONFIG_INVALID');
  }
  if (typeof m.writeFbs !== 'boolean') {
    throw new Error('SCREENING2570_CONFIG_INVALID');
  }
  if (typeof m.writeDmht !== 'boolean') {
    throw new Error('SCREENING2570_CONFIG_INVALID');
  }
  if (!['patient_or_fallback', 'fixed_fallback'].includes(m.pttypePolicy)) {
    throw new Error('SCREENING2570_CONFIG_INVALID');
  }
  if (!['new_visit_strict', 'attach_existing_vn'].includes(m.existingVisitPolicy)) {
    throw new Error('SCREENING2570_CONFIG_INVALID');
  }
  if (!['skip_existing_codes', 'strict_fail'].includes(m.duplicatePpPolicy)) {
    throw new Error('SCREENING2570_CONFIG_INVALID');
  }
  return {
    mappingVersion: cfg.mappingVersion.trim(),
    fiscalYear: cfg.fiscalYear,
    fiscalStart: cfg.fiscalStart,
    fiscalEnd: cfg.fiscalEnd,
    mapping: Object.freeze({ ...m }),
  };
}

const validated = validateConfig(rawConfig);

module.exports = {
  ...validated,
  ALL_HOSXP_PP_CODES,
  normalizePpCodesForHosxp,
  validateConfig,
};
