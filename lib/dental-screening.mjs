// Full-age Dental Screening Engine & Live HOSxP PCU XE Master Mapping
// Verified against รพ.สต.บ้านโนนสว่าง HOSxP tables: dental_care, dtmain, dttm, pp_special_type.

export const PERMANENT_UPPER = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28'];
export const PERMANENT_LOWER = ['48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
export const DECIDUOUS_UPPER = ['55', '54', '53', '52', '51', '61', '62', '63', '64', '65'];
export const DECIDUOUS_LOWER = ['85', '84', '83', '82', '81', '71', '72', '73', '74', '75'];

export const ALL_PERMANENT_TEETH = [...PERMANENT_UPPER, ...PERMANENT_LOWER];
export const ALL_DECIDUOUS_TEETH = [...DECIDUOUS_UPPER, ...DECIDUOUS_LOWER];
export const PERMANENT_SET = new Set(ALL_PERMANENT_TEETH);
export const DECIDUOUS_SET = new Set(ALL_DECIDUOUS_TEETH);

export const POSTERIOR_OCCLUSION_PAIRS = [
  ['17', '47'],
  ['16', '46'],
  ['15', '45'],
  ['14', '44'],
  ['24', '34'],
  ['25', '35'],
  ['26', '36'],
  ['27', '37'],
];

export const TOOTH_STATUSES = [
  { code: 'S', shortLabel: 'ฟันดี', label: 'ฟันดี / ปกติ (0)', fillColor: '#ffffff', strokeColor: '#64748b', textColor: '#0f172a', badgeText: '' },
  { code: 'D', shortLabel: 'ฟันผุ', label: 'ฟันผุ (D/d)', fillColor: '#fee2e2', strokeColor: '#dc2626', textColor: '#b91c1c', badgeText: 'D' },
  { code: 'F', shortLabel: 'ฟันอุด', label: 'ฟันอุด (F/f)', fillColor: '#dbeafe', strokeColor: '#2563eb', textColor: '#1d4ed8', badgeText: 'F' },
  { code: 'M', shortLabel: 'ถอนจากผุ', label: 'ถอนจากฟันผุ (M/m)', fillColor: '#1f2937', strokeColor: '#111827', textColor: '#ffffff', badgeText: 'M' },
  { code: 'E', shortLabel: 'ไม่มี/ถอนอื่น', label: 'ถอนเหตุอื่น / ไม่มีฟัน (E)', fillColor: '#e2e8f0', strokeColor: '#475569', textColor: '#334155', badgeText: 'X' },
  { code: 'R', shortLabel: 'รากฟันเหลือ', label: 'รากฟันเหลือ / ต้องถอน (R)', fillColor: '#ffedd5', strokeColor: '#ea580c', textColor: '#c2410c', badgeText: 'R' },
  { code: 'C', shortLabel: 'ครอบ/สะพาน', label: 'ฟันครอบ / สะพานฟัน (C)', fillColor: '#f3e8ff', strokeColor: '#7c3aed', textColor: '#6d28d9', badgeText: 'C' },
  { code: 'L', shortLabel: 'เคลือบแล้ว', label: 'เคลือบหลุมร่องฟันแล้ว (Sealant)', fillColor: '#dcfce7', strokeColor: '#16a34a', textColor: '#15803d', badgeText: 'L' },
  { code: 'N', shortLabel: 'ควรเคลือบ', label: 'ควรเคลือบหลุมร่องฟัน (Need Sealant)', fillColor: '#fef3c7', strokeColor: '#d97706', textColor: '#b45309', badgeText: 'S!' },
  { code: 'U', shortLabel: 'ยังไม่ขึ้น', label: 'ฟันยังไม่ขึ้น (U)', fillColor: '#f1f5f9', strokeColor: '#cbd5e1', textColor: '#94a3b8', badgeText: 'U' },
];

export const TOOTH_STATUS_MAP = Object.fromEntries(TOOTH_STATUSES.map((s) => [s.code, s]));

export const DENTAL_CARE_TYPES = [
  { id: 1, name: 'กลุ่มหญิงตั้งครรภ์' },
  { id: 2, name: 'กลุ่มเด็กก่อนวัยเรียน (อายุ 0-5 ปี)' },
  { id: 3, name: 'กลุ่มเด็กวัยเรียน (อายุ 6-12 ปี)' },
  { id: 4, name: 'กลุ่มผู้สูงอายุ (อายุ 60 ปีขึ้นไป)' },
  { id: 5, name: 'กลุ่มอื่นๆ (นอกเหนือจาก 4 กลุ่มแรก)' },
];

export const DENTAL_SERVICE_PLACES = [
  { id: 1, name: 'ในสถานบริการ' },
  { id: 2, name: 'นอกสถานบริการ' },
];

export const DENTAL_GUM_TYPES = [
  { id: 0, short: 'ปกติ', name: 'ปกติ', color: '#10b981', bg: '#dcfce7' },
  { id: 1, short: 'เลือดออก', name: 'เหงือกอักเสบ', color: '#eab308', bg: '#fef9c3' },
  { id: 2, short: 'หินน้ำลาย', name: 'มีหินน้ำลายชัดเจน', color: '#f97316', bg: '#ffedd5' },
  { id: 3, short: 'ร่องลึก 4-5', name: 'ปริทันต์อักเสบหรือมีฟันโยก', color: '#ef4444', bg: '#fee2e2' },
  { id: 4, short: 'ร่องลึก ≥6', name: 'มีร่องลึกปริทันต์ 6 มม. หรือมากกว่า', color: '#991b1b', bg: '#fecaca' },
  { id: 5, short: 'หินน้ำลาย+เลือด', name: 'มีหินน้ำลายและมีเลือดออกหลังตรวจ', color: '#d97706', bg: '#fef3c7' },
  { id: 9, short: 'ไม่มีฟัน/ข้าม', name: 'ไม่มีฟันหรือตรวจไม่ได้', color: '#94a3b8', bg: '#f1f5f9' },
];

export const DENTAL_GUM_MAP = Object.fromEntries(DENTAL_GUM_TYPES.map((g) => [g.id, g]));

export const DENTAL_NPROSTHESIS_TYPES = [
  { id: 4, name: 'ไม่ต้องใส่ฟันเทียม' },
  { id: 1, name: 'ต้องใส่ฟันเทียมบนและล่าง' },
  { id: 2, name: 'ต้องใส่ฟันเทียมบน' },
  { id: 3, name: 'ต้องใส่ฟันเทียมล่าง' },
];

export const DENTURE_TYPES = [
  { id: 0, name: 'ไม่ได้ใส่ฟันเทียม' },
  { id: 1, name: 'ฟันเทียมทั้งปาก' },
  { id: 2, name: 'ฟันเทียมทั้งปากเฉพาะขากรรไกรบน' },
  { id: 3, name: 'ฟันเทียมทั้งปากเฉพาะขากรรไกรล่าง' },
  { id: 4, name: 'ฟันปลอมบางส่วน' },
  { id: 5, name: 'ฟันปลอมบางส่วนขากรรไกรบน' },
  { id: 6, name: 'ฟันปลอมบางส่วนขากรรไกรล่าง' },
  { id: 7, name: 'ฟันปลอมทั้งปากแบบทับราก' },
  { id: 8, name: 'ฟันปลอมบางส่วนแบบทับราก' },
];

export const DENTAL_SCHOOL_TYPES = [
  { id: 1, name: 'ศูนย์พัฒนาเด็กเล็ก หรืออนุบาล' },
  { id: 2, name: 'ประถมศึกษารัฐบาล' },
  { id: 3, name: 'ประถมศึกษาเทศบาล' },
  { id: 4, name: 'ประถมศึกษาท้องถิ่น' },
  { id: 6, name: 'ประถมศึกษาเอกชน' },
  { id: 7, name: 'มัธยมศึกษารัฐบาล' },
  { id: 8, name: 'มัธยมศึกษาเทศบาล' },
  { id: 9, name: 'มัธยมศึกษาเอกชน' },
];

export const DENTAL_SCHOOL_CLASSES = [
  { id: 1, name: 'ศพด. ชั้นที่ 1-3' },
  { id: 2, name: 'ประถมศึกษา ชั้นที่ 1-6' },
  { id: 3, name: 'มัธยมศึกษา ชั้นที่ 1-6' },
];

// Real live dttm codes used at รพ.สต.บ้านโนนสว่าง
export const HOSXP_DTTM_PRESETS = [
  { code: '000167', name: 'ตรวจฟันและวางแผนการรักษาทั้งปาก', icd10tm: '2330011', icode: '3003014', group: 'exam' },
  { code: '000165', name: 'ตรวจฟัน (WCC เด็ก 0-5 ปี)', icd10tm: '2330011', icode: '3003012', group: 'exam' },
  { code: '000159', name: 'อนุบาล - ออกหน่วยตรวจฟัน', icd10tm: '2330011', icode: '3003006', group: 'exam' },
  { code: '000160', name: 'ประถมศึกษา - ออกหน่วยตรวจฟัน', icd10tm: '2330011', icode: '3003007', group: 'exam' },
  { code: '000164', name: 'ตรวจฟัน (ANC หญิงตั้งครรภ์)', icd10tm: '2330011', icode: '3003011', group: 'exam' },
  { code: '000051', name: 'ให้ทันตสุขศึกษา', icd10tm: '2338610', icode: '3003000', group: 'edu' },
  { code: '000170', name: 'การให้คำปรึกษาด้านโภชนาการ (ทันตสุขศึกษา)', icd10tm: '2338620', icode: '3003017', group: 'edu' },
  { code: '000174', name: 'เคลือบฟลูออไรด์ - เด็ก', icd10tm: '2377020', icode: '3003021', group: 'prevent' },
  { code: '000179', name: 'เคลือบฟลูออไรด์ - ผู้ใหญ่', icd10tm: '2387020', icode: '3003026', group: 'prevent' },
];

export const PP_SPECIAL_ORAL_OPTIONS = [
  { code: '1B1260', label: '1B1260 พฤติกรรมสุขภาพช่องปากผู้สูงอายุเหมาะสม' },
  { code: '1B1261', label: '1B1261 พฤติกรรมไม่เหมาะสม และแนะนำให้ความรู้' },
  { code: '1B1262', label: '1B1262 ตรวจช่องปากผู้สูงอายุ พบภาวะผิดปกติ' },
  { code: '1B1263', label: '1B1263 พบภาวะผิดปกติ ได้จัดทำ Care Plan' },
  { code: '1B1264', label: '1B1264 พบภาวะผิดปกติ จัดทำ Care Plan + โปรแกรมส่งเสริมฯ' },
];

// Verified from live HOSxP opdscreen_advice_item & opdscreen.advice1..advice8
export const HOSXP_ADVICE_OPTIONS = [
  { key: 'advice1', label: 'การใช้ยา' },
  { key: 'advice2', label: 'การปฏิบัติตัวให้เหมาะสมกับโรค' },
  { key: 'advice3', label: 'การรับประทานอาหาร' },
  { key: 'advice4', label: 'การมาตรวจตามนัด' },
  { key: 'advice5', label: 'การออกกำลังกาย' },
  { key: 'advice6', label: 'การป้องกันภาวะแทรกซ้อน' },
  { key: 'advice8', label: 'ผิดปกติมาพบแพทย์' },
];

export const DENTAL_CARE_TEXT_PRESETS = [
  'แนะนำแปรงฟันวันละ 2 ครั้งด้วยยาสีฟันฟลูออไรด์',
  'ลดอาหารหวานและขนมขบเคี้ยว',
  'ใช้ไหมขัดฟันทำความสะอาดซอกฟัน',
  'พบทันตแพทย์ตรวจสุขภาพช่องปากทุก 6 เดือน',
];

export function createDefaultAdviceFlags() {
  return {
    advice1: 'N',
    advice2: 'N',
    advice3: 'Y',
    advice4: 'N',
    advice5: 'N',
    advice6: 'N',
    advice7: 'N',
    advice8: 'N',
  };
}

export function normalizeAdviceFlags(raw) {
  if (!raw || typeof raw !== 'object') {
    return createDefaultAdviceFlags();
  }
  const out = {};
  for (const key of ['advice1', 'advice2', 'advice3', 'advice4', 'advice5', 'advice6', 'advice7', 'advice8']) {
    const val = raw[key];
    out[key] = val === 'Y' || val === true ? 'Y' : 'N';
  }
  return out;
}

export const DENTITION_MODES = [
  { key: 'deciduous', label: 'ฟันน้ำนม (20 ซี่)', short: 'น้ำนม 20' },
  { key: 'mixed', label: 'ฟันชุดผสม (32+20 ซี่)', short: 'ชุดผสม' },
  { key: 'permanent', label: 'ฟันแท้ (32 ซี่)', short: 'แท้ 32' },
];

export function defaultDentitionMode(age) {
  const n = Number(age);
  if (!Number.isFinite(n)) return 'permanent';
  if (n <= 5) return 'deciduous';
  if (n <= 12) return 'mixed';
  return 'permanent';
}

export function inferDentalCareTypeId(age, isPregnant = false) {
  if (isPregnant) return 1;
  const n = Number(age);
  if (!Number.isFinite(n)) return 5;
  if (n <= 5) return 2;
  if (n <= 12) return 3;
  if (n >= 60) return 4;
  return 5;
}

export function defaultDtmainCodes(dentalCareTypeId, servicePlaceTypeId = 1) {
  const type = Number(dentalCareTypeId);
  const place = Number(servicePlaceTypeId);
  const codes = [];
  if (type === 1) codes.push('000164');
  else if (type === 2) codes.push(place === 2 ? '000159' : '000165');
  else if (type === 3) codes.push(place === 2 ? '000160' : '000167');
  else if (type === 4) {
    codes.push('000167', '000051', '000170');
    return codes;
  }
  else codes.push('000167');
  codes.push('000051');
  return codes;
}

export function createDefaultTeethMap(mode = 'permanent') {
  const map = {};
  if (mode === 'deciduous' || mode === 'mixed') {
    for (const t of ALL_DECIDUOUS_TEETH) map[t] = 'S';
  }
  if (mode === 'permanent' || mode === 'mixed') {
    for (const t of ALL_PERMANENT_TEETH) map[t] = 'S';
  }
  return map;
}

export function createDefaultGumSextants() {
  return { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0 };
}

export function normalizeTeethMap(raw, mode = 'permanent') {
  const out = createDefaultTeethMap(mode);
  if (!raw || typeof raw !== 'object') return out;
  const validCodes = new Set(TOOTH_STATUSES.map((s) => s.code));
  for (const [tooth, code] of Object.entries(raw)) {
    if (!PERMANENT_SET.has(tooth) && !DECIDUOUS_SET.has(tooth)) continue;
    const upper = String(code || 'S').toUpperCase();
    out[tooth] = validCodes.has(upper) ? upper : 'S';
  }
  return out;
}

export function normalizeGumSextants(raw) {
  const out = createDefaultGumSextants();
  if (!raw || typeof raw !== 'object') return out;
  const validIds = new Set(DENTAL_GUM_TYPES.map((g) => g.id));
  for (const k of ['1', '2', '3', '4', '5', '6']) {
    const val = Number(raw[k]);
    out[k] = validIds.has(val) ? val : 0;
  }
  return out;
}

function isToothPresent(status) {
  return ['S', 'D', 'F', 'R', 'C', 'L', 'N'].includes(status);
}

function isNaturalFunctionalTooth(status) {
  // Natural tooth present in mouth (including filled, crown, sealant, decayed — excluding root-tip R, extracted M/E, unerupted U)
  return ['S', 'D', 'F', 'C', 'L', 'N'].includes(status);
}

export function computeDentalSummary({
  teethMap = {},
  gumSextants = {},
  dentitionMode = 'permanent',
  age = 0,
  dentalCareTypeId = 5,
  overrides = {},
} = {}) {
  const teeth = normalizeTeethMap(teethMap, dentitionMode);
  const gums = normalizeGumSextants(gumSextants);
  const checkPermanent = dentitionMode === 'permanent' || dentitionMode === 'mixed';
  const checkDeciduous = dentitionMode === 'deciduous' || dentitionMode === 'mixed';

  let pteeth = 0;
  let pcaries = 0;
  let pfilling = 0;
  let pextract = 0;
  const pCariesList = [];
  const pExtractList = [];
  const sealantList = [];

  if (checkPermanent) {
    for (const t of ALL_PERMANENT_TEETH) {
      const st = teeth[t] || 'S';
      if (isToothPresent(st)) pteeth += 1;
      if (st === 'D') {
        pcaries += 1;
        pCariesList.push(t);
      } else if (st === 'F' || st === 'C') {
        pfilling += 1;
      } else if (st === 'M') {
        pextract += 1;
      } else if (st === 'R') {
        pcaries += 1;
        pExtractList.push(t);
      } else if (st === 'N') {
        sealantList.push(t);
      }
    }
  }

  let dteeth = 0;
  let dcaries = 0;
  let dfilling = 0;
  let dextract = 0;
  const dCariesList = [];
  const dExtractList = [];

  if (checkDeciduous) {
    for (const t of ALL_DECIDUOUS_TEETH) {
      const st = teeth[t] || 'S';
      if (isToothPresent(st)) dteeth += 1;
      if (st === 'D') {
        dcaries += 1;
        dCariesList.push(t);
      } else if (st === 'F' || st === 'C') {
        dfilling += 1;
      } else if (st === 'M') {
        dextract += 1;
      } else if (st === 'R') {
        dcaries += 1;
        dExtractList.push(t);
      }
    }
  }

  // Posterior occlusion pairs (natural-to-natural)
  let permanentPerma = 0;
  if (checkPermanent) {
    for (const [upper, lower] of POSTERIOR_OCCLUSION_PAIRS) {
      if (isNaturalFunctionalTooth(teeth[upper] || 'S') && isNaturalFunctionalTooth(teeth[lower] || 'S')) {
        permanentPerma += 1;
      }
    }
  }

  // Gum sextant worst score (ignore 9 unless all are 9)
  const gumValues = ['1', '2', '3', '4', '5', '6'].map((k) => Number(gums[k] ?? 0));
  const examinedGums = gumValues.filter((v) => v !== 9);
  const gumSeverityOrder = [0, 1, 2, 5, 3, 4];
  let gumResult = 9;
  if (examinedGums.length > 0) {
    gumResult = examinedGums.reduce((worst, cur) =>
      gumSeverityOrder.indexOf(cur) > gumSeverityOrder.indexOf(worst) ? cur : worst
    , examinedGums[0]);
  }

  const autoNeedScaling = gumValues.some((v) => [2, 3, 4, 5].includes(v)) ? 'Y' : 'N';
  const autoNeedFluoride = pcaries + dcaries > 0 || Number(age) <= 12 ? 'Y' : 'N';

  const needFluoride = overrides.needFluoride === 'Y' || overrides.needFluoride === 'N' ? overrides.needFluoride : autoNeedFluoride;
  const needScaling = overrides.needScaling === 'Y' || overrides.needScaling === 'N' ? overrides.needScaling : autoNeedScaling;
  const permanentProst = Number.isFinite(Number(overrides.permanentProst)) ? Math.max(0, Math.min(8, Number(overrides.permanentProst))) : 0;
  const prosthesisProst = Number.isFinite(Number(overrides.prosthesisProst)) ? Math.max(0, Math.min(8, Number(overrides.prosthesisProst))) : 0;
  const dentureTypeId = Number.isFinite(Number(overrides.dentureTypeId)) ? Number(overrides.dentureTypeId) : 0;

  let autoNprosthesisId = 4;
  if (checkPermanent) {
    const upperPresent = PERMANENT_UPPER.filter((t) => isNaturalFunctionalTooth(teeth[t] || 'S')).length;
    const lowerPresent = PERMANENT_LOWER.filter((t) => isNaturalFunctionalTooth(teeth[t] || 'S')).length;
    const needUpper = upperPresent < 6 && dentureTypeId === 0;
    const needLower = lowerPresent < 6 && dentureTypeId === 0;
    if (needUpper && needLower) autoNprosthesisId = 1;
    else if (needUpper) autoNprosthesisId = 2;
    else if (needLower) autoNprosthesisId = 3;
  }
  const nprosthesisId = [1, 2, 3, 4].includes(Number(overrides.nprosthesisId))
    ? Number(overrides.nprosthesisId)
    : autoNprosthesisId;

  const icd10Set = new Set(['Z012']);
  if (pcaries > 0 || dcaries > 0 || needFluoride === 'Y') icd10Set.add('K020');
  if (pExtractList.length > 0 || dExtractList.length > 0) icd10Set.add('K083');
  if (gumResult === 1) icd10Set.add('K051');
  if (gumResult === 2 || gumResult === 5) icd10Set.add('K036');
  if (gumResult === 3 || gumResult === 4) icd10Set.add('K053');
  if (checkPermanent && pteeth === 0) icd10Set.add('K081');

  const hasIssue =
    pcaries > 0 ||
    dcaries > 0 ||
    pExtractList.length > 0 ||
    dExtractList.length > 0 ||
    [1, 2, 3, 4, 5].includes(gumResult) ||
    (Number(age) >= 60 && pteeth < 20);

  let ppSpecialCodes = [];
  if (Array.isArray(overrides.ppSpecialCodes)) {
    ppSpecialCodes = overrides.ppSpecialCodes.filter((c) => PP_SPECIAL_ORAL_OPTIONS.some((o) => o.code === c));
  } else if (Number(dentalCareTypeId) === 4 || Number(age) >= 60) {
    ppSpecialCodes = [hasIssue ? '1B1262' : '1B1260'];
  }

  const changedTeeth = Object.entries(teeth)
    .filter(([, code]) => code && code !== 'S')
    .map(([tooth, code]) => `${tooth}:${code}`);

  const totalOcclusion = permanentPerma + permanentProst + prosthesisProst;
  const adviceFlags = normalizeAdviceFlags(overrides.adviceFlags);
  const overallStatus = hasIssue ? 'พบปัญหาช่องปาก' : 'ปกติ';

  return {
    dentitionMode,
    pteeth,
    pcaries,
    pfilling,
    pextract,
    dmftTotal: pcaries + pfilling + pextract,
    dteeth,
    dcaries,
    dfilling,
    dextract,
    dmftDeciduousTotal: dcaries + dfilling + dextract,
    permanentPerma,
    permanentProst,
    prosthesisProst,
    totalOcclusion,
    gumResult,
    gumSextants: gums,
    needFluoride,
    needScaling,
    needSealant: sealantList.length,
    needSealantTc: sealantList.join(','),
    needPfilling: pCariesList.length,
    needPfillingTc: pCariesList.join(','),
    needDfilling: dCariesList.length,
    needDfillingTc: dCariesList.join(','),
    needPextract: pExtractList.length,
    needPextractTc: pExtractList.join(','),
    needDextract: dExtractList.length,
    needDextractTc: dExtractList.join(','),
    nprosthesisId,
    dentureTypeId,
    elderlyHas20Teeth: Number(age) >= 60 ? pteeth >= 20 : null,
    elderlyHas4Occlusion: Number(age) >= 60 ? totalOcclusion >= 4 : null,
    icd10Codes: Array.from(icd10Set),
    ppSpecialCodes,
    adviceFlags,
    teethCodeSummary: changedTeeth.join(',').slice(0, 240),
    overallStatus,
  };
}

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function computeOcclusionPairs(teethMap = {}, dentitionMode = 'permanent') {
  if (dentitionMode === 'deciduous') return [];
  const teeth = normalizeTeethMap(teethMap, dentitionMode);
  return POSTERIOR_OCCLUSION_PAIRS.map(([upper, lower]) => ({
    upper,
    lower,
    matched:
      isNaturalFunctionalTooth(teeth[upper] || 'S') &&
      isNaturalFunctionalTooth(teeth[lower] || 'S'),
  }));
}

function printCrownPath(anatomyType) {
  if (anatomyType === 'molar') {
    return 'M -12 -7 C -12 -13 -5 -14 0 -12 C 5 -14 12 -13 12 -7 C 13 -2 13 2 12 7 C 12 13 5 14 0 12 C -5 14 -12 13 -12 7 C -13 2 -13 -2 -12 -7 Z';
  }
  if (anatomyType === 'premolar') {
    return 'M -10 -5 C -10 -12 -4 -13 0 -12 C 4 -13 10 -12 10 -5 C 11 0 11 2 10 6 C 10 12 4 13 0 12 C -4 13 -10 12 -10 6 C -11 2 -11 0 -10 -5 Z';
  }
  if (anatomyType === 'canine') {
    return 'M 0 -14 C 5 -12 10 -6 9 3 C 8 10 4 13 0 13 C -4 13 -8 10 -9 3 C -10 -6 -5 -12 0 -14 Z';
  }
  return 'M -9 -10 C -9 -12 -6 -13 0 -13 C 6 -13 9 -12 9 -10 L 8 7 C 8 11 5 13 0 13 C -5 13 -8 11 -8 7 Z';
}

function renderPrintToothSvg(tooth, statusCode, cx, cy, scale = 0.92, labelPos = 'top') {
  const isDeciduous = DECIDUOUS_SET.has(tooth);
  const anatomy = getToothAnatomyType(tooth);
  const path = printCrownPath(anatomy);

  let fill = isDeciduous ? '#fffbeb' : '#ffffff';
  let stroke = isDeciduous ? '#ca8a04' : '#64748b';
  let strokeWidth = 1.6;
  let dash = '';
  let opacity = 1;

  if (statusCode === 'D') {
    fill = '#fee2e2'; stroke = '#dc2626'; strokeWidth = 2;
  } else if (statusCode === 'F') {
    fill = '#dbeafe'; stroke = '#2563eb'; strokeWidth = 2;
  } else if (statusCode === 'M') {
    fill = '#1e293b'; stroke = '#0f172a'; strokeWidth = 1.9;
  } else if (statusCode === 'E') {
    fill = '#f1f5f9'; stroke = '#64748b'; strokeWidth = 1.5; dash = ' stroke-dasharray="3 2"'; opacity = 0.78;
  } else if (statusCode === 'R') {
    fill = '#ffedd5'; stroke = '#ea580c'; strokeWidth = 2;
  } else if (statusCode === 'C') {
    fill = '#f3e8ff'; stroke = '#7c3aed'; strokeWidth = 2.6;
  } else if (statusCode === 'L') {
    fill = '#dcfce7'; stroke = '#16a34a'; strokeWidth = 2;
  } else if (statusCode === 'N') {
    fill = '#fef3c7'; stroke = '#d97706'; strokeWidth = 1.9; dash = ' stroke-dasharray="3.5 2"';
  } else if (statusCode === 'U') {
    fill = '#f8fafc'; stroke = '#cbd5e1'; strokeWidth = 1.4; dash = ' stroke-dasharray="3 2.5"'; opacity = 0.72;
  }

  let overlay = '';
  if (statusCode === 'D') {
    overlay = '<circle cx="0" cy="0" r="6" fill="#dc2626" opacity="0.24" />';
  } else if (statusCode === 'F') {
    overlay = '<rect x="-6.5" y="-3.8" width="13" height="7.6" rx="3" fill="#2563eb" opacity="0.28" />';
  } else if (statusCode === 'L') {
    overlay = '<g stroke="#16a34a" stroke-width="2.4" opacity="0.45" stroke-linecap="round"><path d="M -6.5 0 L 6.5 0" /><path d="M 0 -6 L 0 6" /></g>';
  } else if (statusCode === 'R') {
    overlay = '<path d="M -7.5 -2 L -3.5 3 L 0 -3 L 3.5 3 L 7.5 -2" fill="none" stroke="#ea580c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.55" />';
  } else if (statusCode === 'C') {
    overlay = `<path d="${path}" fill="none" stroke="#c4b5fd" stroke-width="1.2" transform="scale(0.76)" />`;
  } else if (statusCode === 'M' || statusCode === 'E') {
    const xCol = statusCode === 'M' ? '#ffffff' : '#475569';
    overlay = `<g stroke="${xCol}" stroke-width="${statusCode === 'M' ? '2.5' : '2.1'}" stroke-linecap="round"><path d="M -6.5 -6.5 L 6.5 6.5" /><path d="M 6.5 -6.5 L -6.5 6.5" /></g>`;
  }

  const badge = TOOTH_STATUS_MAP[statusCode]?.badgeText || '';
  const textEl = badge && statusCode !== 'M' && statusCode !== 'E'
    ? `<text x="0" y="3.8" text-anchor="middle" font-size="${badge.length > 1 ? 8.5 : 10.5}" font-weight="800" fill="${escapeHtml(TOOTH_STATUS_MAP[statusCode]?.textColor || '#0f172a')}">${escapeHtml(badge)}</text>`
    : '';

  const labelY = labelPos === 'top' ? cy - 17 * scale - 4 : cy + 17 * scale + 11;
  const labelColor = isDeciduous ? '#92400e' : '#334155';

  return `<g opacity="${opacity}">`
    + `<text x="${cx}" y="${labelY.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="${labelColor}">${escapeHtml(tooth)}</text>`
    + `<g transform="translate(${cx}, ${cy}) scale(${scale})">`
    + `<path d="${path}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"${dash} stroke-linejoin="round" />`
    + overlay
    + textEl
    + '</g></g>';
}

export function buildDentalPrintSvg({ teethMap = {}, gumSextants = {}, dentitionMode = 'permanent' } = {}) {
  const safeMode = ['deciduous', 'mixed', 'permanent'].includes(dentitionMode) ? dentitionMode : 'permanent';
  const teeth = normalizeTeethMap(teethMap, safeMode);
  const gums = normalizeGumSextants(gumSextants);
  const showPermanent = safeMode === 'permanent' || safeMode === 'mixed';
  const showDeciduous = safeMode === 'deciduous' || safeMode === 'mixed';

  const parts = [];
  let y = 14;

  const drawGumStrip = (ids, yTop) => {
    const centers = [120, 340, 560];
    const names = { '1': 'บนขวา', '2': 'บนหน้า', '3': 'บนซ้าย', '6': 'ล่างขวา', '5': 'ล่างหน้า', '4': 'ล่างซ้าย' };
    ids.forEach((id, i) => {
      const val = Number(gums[id] ?? 0);
      const gm = DENTAL_GUM_MAP[val] || DENTAL_GUM_MAP[0];
      const cx = centers[i];
      parts.push(
        `<rect x="${cx - 95}" y="${yTop}" width="190" height="22" rx="11" fill="${gm.bg}" stroke="${gm.color}" stroke-width="1" />`
        + `<circle cx="${cx - 72}" cy="${yTop + 11}" r="4.5" fill="${gm.color}" />`
        + `<text x="${cx + 2}" y="${yTop + 14.5}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0f172a">S${id} ${names[id]}: ${val} (${escapeHtml(gm.short)})</text>`
      );
    });
  };

  // Top gum strip S1-S3
  drawGumStrip(['1', '2', '3'], y);
  y += 40;

  const drawRow = (list, yCenter, scale, labelPos, startX = 68, step = 36, midGap = 20) => {
    const half = Math.floor(list.length / 2);
    list.forEach((tooth, idx) => {
      const extra = idx >= half ? midGap : 0;
      const cx = startX + idx * step + extra;
      parts.push(renderPrintToothSvg(tooth, teeth[tooth] || 'S', cx, yCenter, scale, labelPos));
    });
  };

  if (showPermanent) {
    drawRow(PERMANENT_UPPER, y + 20, 0.98, 'top', 58, 36.5, 16);
    y += 50;
  }

  if (showDeciduous) {
    parts.push(`<rect x="115" y="${y}" width="450" height="54" rx="10" fill="#fffbeb" stroke="#fde68a" stroke-width="1" />`);
    drawRow(DECIDUOUS_UPPER, y + 32, 0.92, 'top', 148, 40, 24);
    y += 62;
  }

  // Midline label bar
  const occPairs = showPermanent ? computeOcclusionPairs(teeth, safeMode) : [];
  const occCount = occPairs.filter((p) => p.matched).length;
  parts.push(
    `<line x1="340" y1="42" x2="340" y2="${y + (showDeciduous ? 58 : 0) + (showPermanent ? 48 : 0)}" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="4 3" />`
    + `<text x="20" y="${y + 12}" font-size="10" font-weight="700" fill="#64748b">ขวา (R)</text>`
    + `<text x="660" y="${y + 12}" text-anchor="end" font-size="10" font-weight="700" fill="#64748b">ซ้าย (L)</text>`
    + (showPermanent
      ? `<text x="340" y="${y + 12}" text-anchor="middle" font-size="10" font-weight="700" fill="#0f766e">คู่สบฟันหลัง ${occCount} / 8 คู่</text>`
      : '')
  );
  y += 22;

  if (showDeciduous) {
    parts.push(`<rect x="115" y="${y}" width="450" height="54" rx="10" fill="#fffbeb" stroke="#fde68a" stroke-width="1" />`);
    drawRow(DECIDUOUS_LOWER, y + 20, 0.92, 'bottom', 148, 40, 24);
    y += 62;
  }

  if (showPermanent) {
    drawRow(PERMANENT_LOWER, y + 18, 0.98, 'bottom', 58, 36.5, 16);
    y += 56;
  }

  // Bottom gum strip S6-S4
  drawGumStrip(['6', '5', '4'], y);
  y += 32;

  // Compact legend row
  const legendItems = [
    { label: 'ปกติ', fill: '#ffffff', stroke: '#64748b' },
    { label: 'D ผุ', fill: '#fee2e2', stroke: '#dc2626' },
    { label: 'F อุด', fill: '#dbeafe', stroke: '#2563eb' },
    { label: 'M ถอน(ผุ)', fill: '#1e293b', stroke: '#0f172a' },
    { label: 'E ไม่มี', fill: '#f1f5f9', stroke: '#64748b' },
    { label: 'R รากฟัน', fill: '#ffedd5', stroke: '#ea580c' },
    { label: 'C ครอบ', fill: '#f3e8ff', stroke: '#7c3aed' },
    { label: 'L เคลือบแล้ว', fill: '#dcfce7', stroke: '#16a34a' },
    { label: 'S! ควรเคลือบ', fill: '#fef3c7', stroke: '#d97706' },
    { label: 'U ยังไม่ขึ้น', fill: '#f8fafc', stroke: '#cbd5e1' },
  ];
  legendItems.forEach((item, i) => {
    const lx = 26 + i * 64;
    parts.push(
      `<circle cx="${lx}" cy="${y + 8}" r="4.5" fill="${item.fill}" stroke="${item.stroke}" stroke-width="1.3" />`
      + `<text x="${lx + 8}" y="${y + 11.5}" font-size="9" font-weight="600" fill="#334155">${item.label}</text>`
    );
  });
  const totalHeight = y + 26;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 ${totalHeight}" width="100%" style="display:block;max-width:680px;margin:0 auto;font-family:'Sarabun','TH Sarabun New',sans-serif;">${parts.join('')}</svg>`;
}

export function buildDentalPrintHtml({ person, record, summary }) {
  const s = summary || record?.summary || {};
  const careTypeName = DENTAL_CARE_TYPES.find((t) => t.id === Number(record?.dental_care_type_id))?.name || '-';
  const placeName = DENTAL_SERVICE_PLACES.find((t) => t.id === Number(record?.service_place_type_id))?.name || '-';
  const gumName = DENTAL_GUM_MAP[Number(s.gumResult)]?.name || 'ปกติ';
  const prosName = DENTAL_NPROSTHESIS_TYPES.find((p) => p.id === Number(s.nprosthesisId))?.name || 'ไม่ต้องใส่ฟันเทียม';
  const odontogramSvg = buildDentalPrintSvg({
    teethMap: record?.teeth_map || {},
    gumSextants: record?.gum_sextants || s.gumSextants || {},
    dentitionMode: record?.dentition_mode || s.dentitionMode || 'permanent',
  });

  const needs = [];
  if (s.needPfilling > 0) needs.push(`อุดฟันแท้ ${s.needPfilling} ซี่ (${escapeHtml(s.needPfillingTc)})`);
  if (s.needDfilling > 0) needs.push(`อุดฟันน้ำนม ${s.needDfilling} ซี่ (${escapeHtml(s.needDfillingTc)})`);
  if (s.needPextract > 0) needs.push(`ถอนฟันแท้/รากฟัน ${s.needPextract} ซี่ (${escapeHtml(s.needPextractTc)})`);
  if (s.needDextract > 0) needs.push(`ถอนฟันน้ำนม/รากฟัน ${s.needDextract} ซี่ (${escapeHtml(s.needDextractTc)})`);
  if (s.needSealant > 0) needs.push(`เคลือบหลุมร่องฟัน ${s.needSealant} ซี่ (${escapeHtml(s.needSealantTc)})`);
  if (s.needScaling === 'Y') needs.push('ขูดหินน้ำลาย');
  if (s.needFluoride === 'Y') needs.push('เคลือบฟลูออไรด์');
  if (Number(s.nprosthesisId) !== 4) needs.push(escapeHtml(prosName));

  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>ใบแจ้งผลตรวจสุขภาพช่องปาก - ${escapeHtml(person?.name || '')}</title>
<style>
  body { font-family: 'Sarabun', 'TH Sarabun New', sans-serif; margin: 20px; color: #0f172a; font-size: 14px; }
  .box { border: 1px solid #cbd5e1; border-radius: 10px; padding: 14px; margin-bottom: 12px; }
  h1 { font-size: 20px; margin: 0 0 4px; color: #0f766e; }
  h2 { font-size: 15px; margin: 0 0 8px; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
  th { background: #f1f5f9; }
  .badge { display: inline-block; padding: 2px 10px; border-radius: 999px; font-weight: bold; }
  .ok { background: #dcfce7; color: #166534; }
  .warn { background: #fee2e2; color: #991b1b; }
  @media print { button { display: none; } body { margin: 10px; -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
</style>
</head>
<body>
  <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px;">
    <div>
      <h1>ใบแจ้งผลตรวจสุขภาพช่องปาก (รพ.สต.บ้านโนนสว่าง)</h1>
      <div>วันที่ตรวจ: <strong>${escapeHtml(record?.screen_date || '-')}</strong> • สถานที่: ${escapeHtml(placeName)}</div>
    </div>
    <button onclick="window.print()" style="padding:8px 16px;font-weight:bold;cursor:pointer;">🖨️ พิมพ์เอกสาร</button>
  </div>

  <div class="box">
    <h2>ข้อมูลผู้รับบริการ</h2>
    <div>ชื่อ-สกุล: <strong>${escapeHtml(person?.name || '-')}</strong> • อายุ: <strong>${escapeHtml(person?.age ?? '-')} ปี</strong></div>
    <div>ที่อยู่: บ้านเลขที่ ${escapeHtml(person?.house || '-')} หมู่ ${escapeHtml(person?.moo || '-')} • กลุ่มเป้าหมาย: ${escapeHtml(careTypeName)}</div>
    <div style="margin-top:6px;">ผลการตรวจโดยรวม:
      <span class="badge ${s.overallStatus === 'ปกติ' ? 'ok' : 'warn'}">${escapeHtml(s.overallStatus || 'ปกติ')}</span>
    </div>
  </div>

  <div class="box">
    <h2>ผังฟันและสภาวะเหงือก (Odontogram)</h2>
    ${odontogramSvg}
  </div>

  <div class="box">
    <h2>สรุปดัชนีสุขภาพช่องปาก</h2>
    <table>
      <tr>
        <th>ฟันแท้คงเหลือ</th><td>${escapeHtml(s.pteeth ?? 0)} ซี่</td>
        <th>ดัชนี DMFT (ฟันแท้)</th><td>ผุ ${escapeHtml(s.pcaries ?? 0)} / ถอน ${escapeHtml(s.pextract ?? 0)} / อุด ${escapeHtml(s.pfilling ?? 0)} (รวม ${escapeHtml(s.dmftTotal ?? 0)})</td>
      </tr>
      <tr>
        <th>ฟันน้ำนมคงเหลือ</th><td>${escapeHtml(s.dteeth ?? 0)} ซี่</td>
        <th>ดัชนี dmft (ฟันน้ำนม)</th><td>ผุ ${escapeHtml(s.dcaries ?? 0)} / ถอน ${escapeHtml(s.dextract ?? 0)} / อุด ${escapeHtml(s.dfilling ?? 0)} (รวม ${escapeHtml(s.dmftDeciduousTotal ?? 0)})</td>
      </tr>
      <tr>
        <th>คู่สบฟันหลัง</th><td>${escapeHtml(s.totalOcclusion ?? 0)} คู่สบ</td>
        <th>สภาวะเหงือกสูงสุด</th><td>${escapeHtml(gumName)}</td>
      </tr>
    </table>
  </div>

  <div class="box">
    <h2>ความจำเป็นในการรับบริการทันตกรรมเพิ่มเติม</h2>
    ${needs.length > 0 ? `<ul>${needs.map((n) => `<li>${n}</li>`).join('')}</ul>` : '<div>ไม่พบรายการที่จำเป็นต้องรักษาเร่งด่วน แนะนำตรวจสุขภาพช่องปากซ้ำทุก 6 เดือน</div>'}
    ${record?.care_text ? `<div style="margin-top:8px;"><strong>คำแนะนำ/หมายเหตุ:</strong> ${escapeHtml(record.care_text)}</div>` : ''}
    ${record?.treatment_plan ? `<div style="margin-top:4px;"><strong>แผนการรักษา:</strong> ${escapeHtml(record.treatment_plan)}</div>` : ''}
  </div>

  <div style="margin-top:24px;display:flex;justify-content:space-between;">
    <div>ผู้ตรวจ: ${escapeHtml(record?.recorded_by || '........................................')}</div>
    <div>ลงชื่อผู้รับบริการ/ผู้ปกครอง: ........................................</div>
  </div>
</body>
</html>`;
}

function safeCsvCell(value) {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildDentalQueueCsv(items = []) {
  const headers = [
    'person_id',
    'name',
    'age',
    'moo',
    'house',
    'screen_date',
    'care_type',
    'overall_status',
    'pteeth',
    'dmft',
    'dteeth',
    'dmft_deciduous',
    'gum_result',
    'dtmain_codes',
    'icd10_codes',
    'pp_special_codes',
    'hosxp_sync_status',
    'hosxp_vn',
  ];
  const lines = [headers.join(',')];
  for (const item of items) {
    const s = item.summary || {};
    const careTypeName =
      DENTAL_CARE_TYPES.find((t) => t.id === Number(item.dental_care_type_id))?.name || '';
    const row = [
      item.person_id,
      item.name || '',
      item.age ?? '',
      item.moo || '',
      item.house || '',
      item.screen_date || '',
      careTypeName,
      item.overall_status || '',
      s.pteeth ?? 0,
      s.dmftTotal ?? 0,
      s.dteeth ?? 0,
      s.dmftDeciduousTotal ?? 0,
      s.gumResult ?? 0,
      Array.isArray(item.dtmain_codes) ? item.dtmain_codes.join('|') : '',
      Array.isArray(item.icd10_codes) ? item.icd10_codes.join('|') : '',
      Array.isArray(item.pp_special_codes) ? item.pp_special_codes.join('|') : '',
      item.hosxp_sync_status || 'draft',
      item.hosxp_vn || '',
    ];
    lines.push(row.map(safeCsvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

export const WISDOM_TEETH = ['18', '28', '38', '48'];
export const FIRST_PERMANENT_MOLARS = ['16', '26', '36', '46'];

export const DENTAL_ODONTOGRAM_PRESETS = [
  { key: 'no_wisdom', label: 'ไม่มีฟันคุด (28 ซี่)', description: 'ตั้งซี่ 18, 28, 38, 48 เป็นยังไม่ขึ้น (U)' },
  { key: 'edentulous', label: 'ไม่มีฟันทั้งปาก', description: 'ตั้งทุกซี่เป็นไม่มีฟัน (E) และเหงือก S1–S6 = 9' },
  { key: 'child_6y', label: 'เด็ก 6 ปี (ชุดผสม)', description: 'ฟันน้ำนม 20 ซี่ + กรามแท้ซี่ที่ 1 (16,26,36,46) ซี่แท้อื่นยังไม่ขึ้น' },
  { key: 'child_12y', label: 'เด็ก 12 ปี (28 ซี่)', description: 'ฟันแท้ครบ 28 ซี่ (ยกเว้นฟันคุด 18,28,38,48)' },
];

export function getToothAnatomyType(tooth) {
  const t = String(tooth ?? '').trim();
  const last = t.slice(-1);
  if (DECIDUOUS_SET.has(t)) {
    if (last === '4' || last === '5') return 'molar';
    if (last === '3') return 'canine';
    return 'incisor';
  }
  if (PERMANENT_SET.has(t)) {
    if (last === '6' || last === '7' || last === '8') return 'molar';
    if (last === '4' || last === '5') return 'premolar';
    if (last === '3') return 'canine';
    return 'incisor';
  }
  return 'incisor';
}

export function applyDentalPreset(presetKey, { teethMap = {}, gumSextants = {}, mode = 'permanent' } = {}) {
  const safeMode = ['deciduous', 'mixed', 'permanent'].includes(mode) ? mode : 'permanent';
  const normGums = normalizeGumSextants(gumSextants);

  if (presetKey === 'no_wisdom') {
    const nextTeeth = normalizeTeethMap(teethMap, safeMode);
    if (safeMode === 'permanent' || safeMode === 'mixed') {
      for (const w of WISDOM_TEETH) nextTeeth[w] = 'U';
    }
    return { mode: safeMode, teethMap: nextTeeth, gumSextants: normGums };
  }

  if (presetKey === 'edentulous') {
    const nextTeeth = {};
    if (safeMode === 'deciduous' || safeMode === 'mixed') {
      for (const t of ALL_DECIDUOUS_TEETH) nextTeeth[t] = 'E';
    }
    if (safeMode === 'permanent' || safeMode === 'mixed') {
      for (const t of ALL_PERMANENT_TEETH) nextTeeth[t] = 'E';
    }
    return {
      mode: safeMode,
      teethMap: nextTeeth,
      gumSextants: { '1': 9, '2': 9, '3': 9, '4': 9, '5': 9, '6': 9 },
    };
  }

  if (presetKey === 'child_6y') {
    const nextTeeth = createDefaultTeethMap('mixed');
    for (const t of ALL_PERMANENT_TEETH) nextTeeth[t] = 'U';
    for (const m of FIRST_PERMANENT_MOLARS) nextTeeth[m] = 'S';
    for (const d of ALL_DECIDUOUS_TEETH) nextTeeth[d] = 'S';
    return { mode: 'mixed', teethMap: nextTeeth, gumSextants: normGums };
  }

  if (presetKey === 'child_12y') {
    const nextTeeth = createDefaultTeethMap('permanent');
    for (const w of WISDOM_TEETH) nextTeeth[w] = 'U';
    return { mode: 'permanent', teethMap: nextTeeth, gumSextants: normGums };
  }

  return {
    mode: safeMode,
    teethMap: normalizeTeethMap(teethMap, safeMode),
    gumSextants: normGums,
  };
}
