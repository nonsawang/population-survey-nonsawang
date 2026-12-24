// Verified live clinic defaults for รพ.สต.บ้านโนนสว่าง HOSxP PCU XE dental writes.
// Aligned with live reference visit HN 0006140 (VN 691224135751) on 2026-12-24 (24/12/2569).
const POLICY_VERSION = 'dental-visit-20261224';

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

// Live dtmain behavior verified against VN 691224135751 & VN 691224145339.
const DTTM_BEHAVIOR = Object.freeze({
  '000167': Object.freeze({ icd9: '8931', icdMode: 'primary', ttcode: '01' }),
  '000165': Object.freeze({ icd9: '8931', icdMode: 'primary', ttcode: '01' }),
  '000159': Object.freeze({ icd9: '8931', icdMode: 'primary', ttcode: '01' }),
  '000160': Object.freeze({ icd9: '8931', icdMode: 'primary', ttcode: '01' }),
  '000164': Object.freeze({ icd9: '8931', icdMode: 'primary', ttcode: '01' }),
  '000051': Object.freeze({ icd9: '8931', icdMode: 'primary', ttcode: '01' }),
  '000170': Object.freeze({ icd9: '8931', icdMode: 'primary', ttcode: '01' }),
  '000174': Object.freeze({ icd9: '9654', icdMode: 'fluoride', defaultIcd: 'K020', ttcode: '01' }),
  '000179': Object.freeze({ icd9: '9654', icdMode: 'fluoride', defaultIcd: 'K020', ttcode: '01' }),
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
  chiefComplaintOutreach: 'ออกหน่วยตรวจสุขภาพช่องปากในชุมชน',
  diagnosis: 'Z012',
  opdServiceIcode: '3000976', // ค่าบริการผู้ป่วยนอก ในเวลาราชการ (100 บาท, income=12 -> inc14)
  includeOpdServiceFee: true,
  existingVisitPolicy: 'attach_same_day_dental',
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
    ...(envCfg.HOSXP_DENTAL_OPD_SERVICE_ICODE ? { opdServiceIcode: String(envCfg.HOSXP_DENTAL_OPD_SERVICE_ICODE).trim() } : {}),
    ...(envCfg.HOSXP_DENTAL_INCLUDE_OPD_FEE === 'false' ? { includeOpdServiceFee: false } : {}),
  };
  return {
    policyVersion: POLICY_VERSION,
    mapping,
    requiredSerials: REQUIRED_SERIALS,
    coreDttmCodes: CORE_DTTM_CODES,
    dttmBehavior: DTTM_BEHAVIOR,
    oralPpSpecialCodes: ORAL_PP_SPECIAL_CODES,
    personScreenDental: PERSON_SCREEN_DENTAL,
  };
}

module.exports = {
  POLICY_VERSION,
  REQUIRED_SERIALS,
  CORE_DTTM_CODES,
  DTTM_BEHAVIOR,
  ORAL_PP_SPECIAL_CODES,
  PERSON_SCREEN_DENTAL,
  DEFAULT_MAPPING,
  resolveConfig,
};
