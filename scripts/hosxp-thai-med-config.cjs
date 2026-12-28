const POLICY_VERSION = 'thai-med-20261225';

const REQUIRED_SERIALS = Object.freeze([
  'ovst_diag_id',
  'ovst_seq_id',
  'health_med_queue_id',
  'health_med_service_id',
  'health_med_service_operation_id',
  'health_med_service_treatment_id',
]);

const CORE_OP_ICODES = Object.freeze([
  '3903052',
  '3905558',
  '3001160',
  '3001162',
  '3001161',
  '3000976',
]);

const CORE_HERBAL_ICODES = Object.freeze([
  '1660112',
  '1900186',
  '1800508',
  '1800515',
  '1650192',
  '1900180',
  '1800488',
  '1900371',
  '1800513',
  '1900369',
]);

const DEFAULT_MAPPING = Object.freeze({
  department: '014',
  specialty: '01',
  doctor: '0020',
  healthMedDoctorId: 5,
  pttypeFallback: '89',
  opdServiceIcode: '3000976',
  opdServicePrice: 100,
  staff: 'survey-thai-med',
});

function resolveConfig(envCfg = {}) {
  const hmDocId = Number(envCfg.HOSXP_THAI_MED_DOCTOR_ID || DEFAULT_MAPPING.healthMedDoctorId);
  return {
    policyVersion: POLICY_VERSION,
    requiredSerials: [...REQUIRED_SERIALS],
    coreOpIcodes: [...CORE_OP_ICODES],
    coreHerbalIcodes: [...CORE_HERBAL_ICODES],
    mapping: {
      ...DEFAULT_MAPPING,
      department: String(envCfg.HOSXP_THAI_MED_DEP || DEFAULT_MAPPING.department).trim(),
      specialty: String(envCfg.HOSXP_THAI_MED_SPCLTY || DEFAULT_MAPPING.specialty).trim(),
      doctor: String(envCfg.HOSXP_THAI_MED_DOCTOR || DEFAULT_MAPPING.doctor).trim(),
      healthMedDoctorId: Number.isSafeInteger(hmDocId) && hmDocId > 0 ? hmDocId : DEFAULT_MAPPING.healthMedDoctorId,
      pttypeFallback: String(envCfg.HOSXP_THAI_MED_PTTYPE_FALLBACK || DEFAULT_MAPPING.pttypeFallback).trim(),
      staff: String(envCfg.HOSXP_THAI_MED_STAFF || DEFAULT_MAPPING.staff).trim().slice(0, 25) || DEFAULT_MAPPING.staff,
    },
  };
}

module.exports = {
  POLICY_VERSION,
  REQUIRED_SERIALS,
  CORE_OP_ICODES,
  CORE_HERBAL_ICODES,
  DEFAULT_MAPPING,
  resolveConfig,
};
