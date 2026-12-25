export const HOSXP_VALID_MOOS = ['1', '2', '3', '4', '5', '6', '7', '8', '14', '18', '19', '20', '21', '22', '23'];

export const HOSXP_TITLE_OPTIONS = ['นาย', 'นาง', 'นางสาว', 'ด.ช.', 'ด.ญ.', 'เด็กชาย', 'เด็กหญิง', 'พระ', 'แม่ชี'];

export const HOSXP_SEX_OPTIONS = [
  { code: '1', label: 'ชาย' },
  { code: '2', label: 'หญิง' },
];

export const HOSXP_TYPE_AREA_OPTIONS = [
  { code: '1', label: '1: มีชื่อในทะเบียนบ้านและอาศัยอยู่จริงในเขต (บัญชี 1)' },
  { code: '3', label: '3: อาศัยอยู่จริงในเขต (ทะเบียนบ้านนอกเขต)' },
  { code: '4', label: '4: นอกเขตรับผิดชอบ / Walk-in (หมู่ 0)' },
];

// Verified active pttype codes in รพ.สต.บ้านโนนสว่าง HOSxP PCU XE
export const HOSXP_PTTYPE_PRESETS = [
  { code: '89', label: '89: บัตรประกันสุขภาพถ้วนหน้า (UC)' },
  { code: '71', label: '71: เด็ก 0 - 12 ปี' },
  { code: '77', label: '77: ผู้สูงอายุ' },
  { code: '72', label: '72: บัตรสวัสดิการ / รายได้น้อย' },
  { code: 'WA', label: 'WA: บัตรทองนอกเขต - Walk-in' },
  { code: 'S1', label: 'S1: ประกันสังคม (ผู้ประกันตน)' },
  { code: 'O1', label: 'O1: ข้าราชการ (กรมบัญชีกลาง)' },
  { code: 'O3', label: 'O3: ผู้รับเบี้ยหวัดบำนาญ' },
  { code: 'O4', label: 'O4: บุคคลในครอบครัว ขรก. (กรมบัญชีกลาง)' },
  { code: 'L1', label: 'L1: ข้าราชการท้องถิ่น' },
  { code: 'L2', label: 'L2: ข้าราชการท้องถิ่น (บุคคลในครอบครัว)' },
  { code: '02', label: '02: ประกันสังคม (เดิม)' },
];

// Verified occupation codes in live HOSxP (aligned with HN 0027461)
export const HOSXP_OCCUPATION_PRESETS = [
  { code: '001', label: '001: ไม่ระบุ' },
  { code: '906', label: '906: นักเรียน' },
  { code: '900', label: '900: นักเรียน / นักศึกษา / แม่บ้าน' },
  { code: '000', label: '000: (-)' },
];

const MALE_TITLES = new Set(['นาย', 'ด.ช.', 'ด.ช', 'เด็กชาย', 'พระ']);
const FEMALE_TITLES = new Set(['นาง', 'นางสาว', 'น.ส.', 'ด.ญ.', 'ด.ญ', 'เด็กหญิง', 'แม่ชี']);

export function cleanCidDigits(raw) {
  return String(raw ?? '').replace(/\D/g, '');
}

export function isValidThaiCid(raw) {
  const cid = cleanCidDigits(raw);
  if (!/^\d{13}$/.test(cid)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(cid[i]) * (13 - i);
  }
  return (11 - (sum % 11)) % 10 === Number(cid[12]);
}

export function maskCidForAudit(raw) {
  const cid = cleanCidDigits(raw);
  if (!/^\d{13}$/.test(cid)) return '****';
  return `${cid[0]}-xxxx-xxxxx-xx-${cid[12]}`;
}

export function normalizeMoo(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return '';
  const num = Number(digits);
  if (!Number.isInteger(num) || num <= 0) return '';
  return String(num);
}

export function inferSexFromTitle(title) {
  const t = String(title || '').trim();
  if (MALE_TITLES.has(t)) return '1';
  if (FEMALE_TITLES.has(t)) return '2';
  return '';
}

export function inferDefaultPttype(age, residencyType = '3') {
  if (String(residencyType || '').trim() === '4') return 'WA';
  const n = Number(age);
  if (Number.isFinite(n) && n >= 0) {
    if (n <= 12) return '71';
    if (n >= 60) return '77';
  }
  return '89';
}

export function inferDefaultOccupation(age) {
  const n = Number(age);
  if (Number.isFinite(n) && n >= 4 && n <= 22) return '906';
  return '001';
}

function isValidIsoDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function ageFromIso(iso, todayIso) {
  if (!isValidIsoDate(iso)) return null;
  const [by, bm, bd] = iso.split('-').map(Number);
  const [ty, tm, td] = todayIso.split('-').map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age >= 0 && age <= 150 ? age : null;
}

function currentBangkokIso() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function validateNewPersonRegistration(raw = {}, { todayIso = currentBangkokIso() } = {}) {
  const cid = cleanCidDigits(raw.cid);
  if (!isValidThaiCid(cid)) {
    return { ok: false, error: 'เลขบัตรประชาชน 13 หลักไม่ถูกต้อง' };
  }

  const title = String(raw.title || '').trim().slice(0, 50);
  const fname = String(raw.fname || '').trim().slice(0, 100);
  const lname = String(raw.lname || '').trim().slice(0, 100);
  if (!fname || !lname) {
    return { ok: false, error: 'กรุณากรอกชื่อและนามสกุลให้ครบถ้วน' };
  }

  const birthDate = String(raw.birthDate ?? raw.birth_date ?? '').trim().slice(0, 10);
  if (!isValidIsoDate(birthDate) || birthDate < '1900-01-01' || birthDate > todayIso) {
    return { ok: false, error: 'วันเกิดไม่ถูกต้อง (ต้องไม่เกินวันนี้)' };
  }

  const rawResidency = String(raw.residencyType ?? raw.residency_type ?? '3').trim();
  const residencyType = ['1', '3', '4'].includes(rawResidency) ? rawResidency : '3';
  const isInArea = residencyType === '1' || residencyType === '3';

  const rawSex = String(raw.sex || '').trim();
  const sex = rawSex === '1' || rawSex === '2' ? rawSex : inferSexFromTitle(title);
  if (!sex) {
    return { ok: false, error: 'กรุณาเลือกเพศ (ชาย / หญิง)' };
  }

  const age = ageFromIso(birthDate, todayIso);
  const pttype = String(raw.pttype || inferDefaultPttype(age, residencyType)).trim().toUpperCase().slice(0, 10);
  if (!pttype) {
    return { ok: false, error: 'กรุณาเลือกสิทธิการรักษา (pttype)' };
  }

  const hospmainRaw = String(raw.hospmain || '').replace(/\D/g, '');
  if (hospmainRaw && hospmainRaw.length !== 5) {
    return { ok: false, error: 'รหัสสถานพยาบาลหลัก (hospmain) ต้องเป็นตัวเลข 5 หลัก' };
  }

  const occupation = String(raw.occupation || inferDefaultOccupation(age)).trim().slice(0, 10) || '001';

  let moo = '';
  let house = '';
  let vhv = '-';
  if (isInArea) {
    moo = normalizeMoo(raw.moo);
    if (!HOSXP_VALID_MOOS.includes(moo)) {
      return { ok: false, error: 'กรุณาเลือกหมู่บ้านในเขตรับผิดชอบ' };
    }
    house = String(raw.house || '').trim().slice(0, 100);
    if (!house || house === '-') {
      return { ok: false, error: 'กรุณากรอกบ้านเลขที่' };
    }
    vhv = String(raw.vhv || '-').trim().slice(0, 100) || '-';
  } else {
    moo = normalizeMoo(raw.moo) || '-';
    house = String(raw.house || '').trim().slice(0, 100) || '-';
    vhv = '-';
  }

  return {
    ok: true,
    data: {
      cid,
      title,
      fname,
      lname,
      birthDate,
      sex,
      residencyType,
      pttype,
      hospmain: hospmainRaw,
      occupation,
      moo,
      house,
      vhv,
      allowCreateNewHouse: isInArea && raw.allowCreateNewHouse === true,
    },
  };
}

export function evaluateNewPersonQueueReadiness({
  person = {},
  profile = {},
  houseExistsInHosxp = false,
  similarHouses = [],
  linked = false,
} = {}) {
  const blockers = [];
  const cid = cleanCidDigits(person.cid);
  const residencyType = String(profile.residencyType || person.residency_type || '3').trim();
  const isInArea = residencyType === '1' || residencyType === '3';
  const sex = String(profile.sex || inferSexFromTitle(person.title) || '').trim();
  const pttype = String(profile.pttype || '').trim();
  const birthDate = String(person.birth_date || '').trim().slice(0, 10);
  const moo = normalizeMoo(person.moo);
  const house = String(person.house || '').trim();

  if (!isValidThaiCid(cid)) {
    blockers.push({ code: 'INVALID_CID', message: 'เลขบัตรประชาชน 13 หลักไม่ครบหรือไม่ถูกต้อง' });
  }
  if (!String(person.fname || '').trim() || !String(person.lname || '').trim()) {
    blockers.push({ code: 'MISSING_NAME', message: 'ชื่อหรือนามสกุลไม่ครบถ้วน' });
  }
  if (!isValidIsoDate(birthDate)) {
    blockers.push({ code: 'INVALID_BIRTH_DATE', message: 'ยังไม่ระบุวันเกิดหรือรูปแบบไม่ถูกต้อง' });
  }
  if (sex !== '1' && sex !== '2') {
    blockers.push({ code: 'MISSING_SEX', message: 'กรุณาระบุเพศ (ชาย/หญิง)' });
  }
  if (!pttype) {
    blockers.push({ code: 'MISSING_PTTYPE', message: 'กรุณาระบุสิทธิการรักษา (pttype)' });
  }
  if (!['1', '3', '4'].includes(residencyType)) {
    blockers.push({ code: 'INVALID_TYPE_AREA', message: 'กรุณาระบุประเภทประชากร (TypeArea 1, 3 หรือ 4)' });
  }

  let needsNewHouseConfirm = false;
  if (isInArea) {
    if (!HOSXP_VALID_MOOS.includes(moo) || !house || house === '-') {
      blockers.push({ code: 'MISSING_IN_AREA_ADDRESS', message: 'คนในเขตต้องระบุหมู่บ้านและบ้านเลขที่ให้ครบ' });
    } else if (!houseExistsInHosxp && profile.allowCreateNewHouse !== true) {
      needsNewHouseConfirm = true;
      blockers.push({
        code: 'NEW_HOUSE_CONFIRMATION_REQUIRED',
        message: 'ไม่พบบ้านเลขที่นี้ใน HOSxP — กรุณาตรวจบ้านใกล้เคียง หรือติ๊กยืนยันว่าเป็นบ้านปลูกใหม่จริง',
      });
    }
  }

  return {
    readyToApprove: !linked && blockers.length === 0,
    blockers,
    needsNewHouseConfirm,
    hasSimilarHouses: Array.isArray(similarHouses) && similarHouses.length > 0,
  };
}

export function buildSafeProfileAuditDetails({ data, source = 'manual', allowCreateNewHouse = false }) {
  return {
    sex: data.sex,
    pttype: data.pttype,
    hospmain: data.hospmain || '',
    occupation: data.occupation || '001',
    residencyType: data.residencyType,
    allowCreateNewHouse: Boolean(allowCreateNewHouse),
    source: String(source || 'manual').slice(0, 40),
    maskedCid: maskCidForAudit(data.cid),
    updatedAt: new Date().toISOString(),
  };
}
