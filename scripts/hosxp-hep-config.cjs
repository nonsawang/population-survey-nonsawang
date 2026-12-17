const rawConfig = require('../config/hosxp-hep.json');

const ALL_HEP_PP_CODES = Object.freeze(['1B0100', '1B0101', '1B0110', '1B0111']);

function normalizeVirusResult(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return '';
  if (
    ['negative', 'neg', 'non-reactive', 'nonreactive', 'ปกติ', 'ลบ', 'ไม่พบเชื้อ', '0', 'false', 'n'].includes(s)
  ) {
    return 'negative';
  }
  if (
    ['positive', 'pos', 'reactive', 'ผิดปกติ', 'บวก', 'พบเชื้อ', '1', 'true', 'p', 'y'].includes(s)
  ) {
    return 'positive';
  }
  return '';
}

function validateVirusSpec(spec, expectedVirus) {
  if (!spec || typeof spec !== 'object') throw new Error('HEP_CONFIG_INVALID');
  if (spec.virus !== expectedVirus) throw new Error('HEP_CONFIG_INVALID');
  if (!Number.isSafeInteger(spec.lab) || spec.lab <= 0) throw new Error('HEP_CONFIG_INVALID');
  for (const key of ['fee', 'billcode', 'adpCode', 'income', 'ppPositive', 'ppNegative']) {
    if (typeof spec[key] !== 'string' || !spec[key].trim()) {
      throw new Error('HEP_CONFIG_INVALID');
    }
  }
  if (!Number.isSafeInteger(spec.adpType) || spec.adpType <= 0) throw new Error('HEP_CONFIG_INVALID');
  if (!Number.isFinite(Number(spec.price)) || Number(spec.price) <= 0) throw new Error('HEP_CONFIG_INVALID');
  return Object.freeze({
    virus: spec.virus,
    lab: spec.lab,
    fee: spec.fee.trim(),
    billcode: spec.billcode.trim(),
    adpType: spec.adpType,
    adpCode: spec.adpCode.trim(),
    income: spec.income.trim(),
    price: Number(spec.price),
    ppPositive: spec.ppPositive.trim(),
    ppNegative: spec.ppNegative.trim(),
  });
}

function validateConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') throw new Error('HEP_CONFIG_INVALID');
  if (typeof cfg.mappingVersion !== 'string' || !cfg.mappingVersion.trim()) {
    throw new Error('HEP_CONFIG_INVALID');
  }
  const m = cfg.mapping;
  if (!m || typeof m !== 'object') throw new Error('HEP_CONFIG_INVALID');
  const reqStr = [
    'department',
    'departmentName',
    'specialty',
    'specialtyName',
    'doctor',
    'doctorName',
    'diagnosis',
    'pttype',
    'destHospcode',
    'chiefComplaint',
  ];
  for (const key of reqStr) {
    if (typeof m[key] !== 'string' || !m[key].trim()) {
      throw new Error('HEP_CONFIG_INVALID');
    }
  }
  if (!Number.isSafeInteger(m.defaultServicePlaceTypeId) || ![1, 2].includes(m.defaultServicePlaceTypeId)) {
    throw new Error('HEP_CONFIG_INVALID');
  }
  const hbv = validateVirusSpec(m.hbv, 'HBV');
  const hcv = validateVirusSpec(m.hcv, 'HCV');

  return Object.freeze({
    mappingVersion: cfg.mappingVersion.trim(),
    mapping: Object.freeze({
      department: m.department.trim(),
      departmentName: m.departmentName.trim(),
      specialty: m.specialty.trim(),
      specialtyName: m.specialtyName.trim(),
      doctor: m.doctor.trim(),
      doctorName: m.doctorName.trim(),
      diagnosis: m.diagnosis.trim(),
      pttype: m.pttype.trim(),
      destHospcode: m.destHospcode.trim(),
      defaultServicePlaceTypeId: m.defaultServicePlaceTypeId,
      chiefComplaint: m.chiefComplaint.trim(),
      hbv,
      hcv,
    }),
  });
}

const validated = validateConfig(rawConfig);

function buildRequestedViruses({ hbvResult = '', hcvResult = '' } = {}, cfg = validated) {
  const m = cfg?.mapping || validated.mapping;
  const requested = [];
  const pairs = [
    [normalizeVirusResult(hbvResult), m.hbv],
    [normalizeVirusResult(hcvResult), m.hcv],
  ];
  for (const [norm, spec] of pairs) {
    if (!norm) continue;
    const isPos = norm === 'positive';
    requested.push({
      virus: spec.virus,
      result: norm,
      labResult: isPos ? 'Positive' : 'Negative',
      lab: spec.lab,
      fee: spec.fee,
      billcode: spec.billcode,
      adpType: spec.adpType,
      adpCode: spec.adpCode,
      income: spec.income,
      price: spec.price,
      ppCode: isPos ? spec.ppPositive : spec.ppNegative,
    });
  }
  return requested;
}

module.exports = {
  mappingVersion: validated.mappingVersion,
  mapping: validated.mapping,
  ALL_HEP_PP_CODES,
  normalizeVirusResult,
  buildRequestedViruses,
  validateConfig,
};
