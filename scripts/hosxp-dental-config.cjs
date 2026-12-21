// Verified live clinic defaults for รพ.สต.บ้านโนนสว่าง HOSxP PCU XE dental writes.
const POLICY_VERSION = 'dental-visit-20261221';

const REQUIRED_SERIALS = Object.freeze([
  'ovst_diag_id',
  'ovst_seq_id',
  'dental_care_id',
  'dtmain_id',
  'pp_special_id',
  'person_screen_head_id',
  'person_screen_result_id',
]);

const CORE_DTTM_CODES = Object.freeze([
  '000167',
  '000165',
  '000159',
  '000160',
  '000164',
  '000051',
  '000170',
  '000174',
  '000179',
]);

const ORAL_PP_SPECIAL_CODES = Object.freeze([
  '1B1260',
  '1B1261',
  '1B1262',
  '1B1263',
  '1B1264',
]);

// Account 1 / person_screen oral screening mapping verified in live HOSxP
const PERSON_SCREEN_DENTAL = Object.freeze({
  age3: Object.freeze({
    typeId: 3,
    screenId: 10, // ตรวจรักษาฟันเด็กอายุ 3 ปี (1=ปกติ, 2=ฟันผุ)
  }),
  age12: Object.freeze({
    typeId: 4,
    screenId: 11, // ตรวจรักษาฟันเด็กอายุ 12 ปี (1=ปกติ, 2=ฟันผุ)
    treatedScreenId: 12, // ได้รับการตรวจรักษาฟัน (1=ฟันผุได้รับการรักษา, 2=ฟันผุไม่รับการรักษา)
  }),
});

const DEFAULT_MAPPING = Object.freeze({
  department: '005', // ฝ่ายทันตสาธารณสุข
  specialty: '11', // ทันตกรรม
  doctor: '0013', // นันทิยา พรมเกตุ (เจ้าพนักงานทันตสาธารณสุข)
  staff: 'survey-dental',
  destHospcode: '05080',
  pttypeFallback: '89',
  pttypePolicy: 'patient_or_fallback',
  chiefComplaint: 'ตรวจสุขภาพช่องปาก',
  diagnosis: 'Z012',
  existingVisitPolicy: 'attach_same_day',
});

function resolveConfig(envCfg = {}) {
  const mapping = {
    ...DEFAULT_MAPPING,
    ...(envCfg.HOSXP_DENTAL_DEPARTMENT ? { department: String(envCfg.HOSXP_DENTAL_DEPARTMENT).trim() } : {}),
    ...(envCfg.HOSXP_DENTAL_SPECIALTY ? { specialty: String(envCfg.HOSXP_DENTAL_SPECIALTY).trim() } : {}),
    ...(envCfg.HOSXP_DENTAL_DOCTOR ? { doctor: String(envCfg.HOSXP_DENTAL_DOCTOR).trim() } : {}),
    ...(envCfg.HOSXP_DENTAL_STAFF ? { staff: String(envCfg.HOSXP_DENTAL_STAFF).trim() } : {}),
    ...(envCfg.HOSXP_DEST_HOSPCODE ? { destHospcode: String(envCfg.HOSXP_DEST_HOSPCODE).trim() } : {}),
    ...(envCfg.HOSXP_DENTAL_PTTYPE_FALLBACK ? { pttypeFallback: String(envCfg.HOSXP_DENTAL_PTTYPE_FALLBACK).trim() } : {}),
  };
  return {
    policyVersion: POLICY_VERSION,
    mapping,
    requiredSerials: REQUIRED_SERIALS,
    coreDttmCodes: CORE_DTTM_CODES,
    oralPpSpecialCodes: ORAL_PP_SPECIAL_CODES,
    personScreenDental: PERSON_SCREEN_DENTAL,
  };
}

module.exports = {
  POLICY_VERSION,
  REQUIRED_SERIALS,
  CORE_DTTM_CODES,
  ORAL_PP_SPECIAL_CODES,
  PERSON_SCREEN_DENTAL,
  DEFAULT_MAPPING,
  resolveConfig,
};
