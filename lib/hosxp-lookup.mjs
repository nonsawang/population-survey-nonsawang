export const HOSXP_VALID_MOOS = ['1', '2', '3', '4', '5', '6', '7', '8', '14', '18', '19', '20', '21', '22', '23'];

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

function buildValidIsoDate(ceYear, month, day) {
  if (!Number.isInteger(ceYear) || !Number.isInteger(month) || !Number.isInteger(day)) return '';
  if (ceYear < 1900 || ceYear > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return '';
  const dt = new Date(Date.UTC(ceYear, month - 1, day));
  if (dt.getUTCFullYear() !== ceYear || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return '';
  }
  return `${String(ceYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function normalizeBirthDate(raw) {
  if (!raw) return '';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return buildValidIsoDate(raw.getUTCFullYear(), raw.getUTCMonth() + 1, raw.getUTCDate());
  }
  const s = String(raw).trim();
  if (!s) return '';

  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const rawYear = Number(isoMatch[1]);
    const ceYear = rawYear > 2400 ? rawYear - 543 : rawYear;
    return buildValidIsoDate(ceYear, Number(isoMatch[2]), Number(isoMatch[3]));
  }

  const compactMatch = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compactMatch) {
    const rawYear = Number(compactMatch[1]);
    const ceYear = rawYear > 2400 ? rawYear - 543 : rawYear;
    return buildValidIsoDate(ceYear, Number(compactMatch[2]), Number(compactMatch[3]));
  }

  return '';
}

export function normalizeHosxpCandidate(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const cid = cleanCidDigits(raw.cid);
  if (!isValidThaiCid(cid)) return null;

  const fname = String(raw.fname || '').trim().slice(0, 100);
  if (!fname) return null;

  const source = raw.source === 'patient_only' ? 'patient_only' : 'person';
  const hn = String(raw.hn || '').trim().slice(0, 20);
  const rawPid = String(raw.hosxpPersonId || '').trim();
  const hosxpPersonId = /^\d+$/.test(rawPid) ? rawPid : '';
  const title = String(raw.title || '').trim().slice(0, 50);
  const lname = String(raw.lname || '').trim().slice(0, 100);
  const rawSex = String(raw.sex || '').trim();
  const sex = rawSex === '1' || rawSex === '2' ? rawSex : '';
  const birthDate = normalizeBirthDate(raw.birthDate);
  const house = String(raw.house || '').trim().slice(0, 100);
  const moo = normalizeMoo(raw.moo);
  const villageName = String(raw.villageName || '').trim().slice(0, 120);
  const rawType = String(raw.houseRegistTypeId ?? '').trim();
  const houseRegistTypeId = ['1', '2', '3', '4', '5'].includes(rawType) ? rawType : '';
  const rawDischarge = String(raw.personDischargeId ?? '').trim();
  const personDischargeId = /^[1-9]$/.test(rawDischarge) ? rawDischarge : '9';
  const death = String(raw.death || '').trim().toUpperCase() === 'Y' ? 'Y' : 'N';
  const pttype = String(raw.pttype || '').trim().slice(0, 20);
  const duplicatePersonCount = Math.max(0, Number(raw.duplicatePersonCount) || 0);
  const duplicatePatientCount = Math.max(0, Number(raw.duplicatePatientCount) || 0);

  const inArea =
    source === 'person' &&
    ['1', '3'].includes(houseRegistTypeId) &&
    HOSXP_VALID_MOOS.includes(moo);

  const defaultResidencyType = inArea ? houseRegistTypeId : '4';

  return {
    source,
    cid,
    hn,
    hosxpPersonId,
    title,
    fname,
    lname,
    sex,
    birthDate,
    house,
    moo,
    villageName,
    houseRegistTypeId,
    personDischargeId,
    death,
    pttype,
    duplicatePersonCount,
    duplicatePatientCount,
    inArea,
    defaultResidencyType,
  };
}

export function formatTypeAreaLabel(houseRegistTypeId, source) {
  if (source === 'patient_only') {
    return 'Walk-in (มีเฉพาะเวชระเบียน patient)';
  }
  switch (String(houseRegistTypeId || '').trim()) {
    case '1':
      return 'TypeArea 1 • มีชื่อในทะเบียนบ้านและอยู่จริง';
    case '2':
      return 'TypeArea 2 • มีชื่อในทะเบียนบ้านแต่ไม่อยู่จริง';
    case '3':
      return 'TypeArea 3 • มาอาศัยอยู่จริง (ทะเบียนบ้านนอกเขต)';
    case '4':
      return 'TypeArea 4 • อยู่นอกเขตรับผิดชอบ / Walk-in';
    case '5':
      return 'TypeArea 5 • อาศัยชั่วคราว';
    default:
      return 'บัญชี 1 (ไม่ระบุ TypeArea)';
  }
}

export function buildPopulationInsertPayload(candidate, overrides = {}) {
  const norm = normalizeHosxpCandidate(candidate);
  if (!norm) {
    throw new Error('INVALID_HOSXP_CANDIDATE');
  }
  const personId = String(overrides.personId || '').trim();
  if (!personId) {
    throw new Error('PERSON_ID_REQUIRED');
  }

  const rawResidency = String(overrides.residencyType ?? norm.defaultResidencyType).trim();
  const residencyType = ['1', '3', '4'].includes(rawResidency) ? rawResidency : norm.defaultResidencyType;

  const isInAreaChoice = residencyType === '1' || residencyType === '3';
  const resolvedMooRaw = overrides.moo !== undefined ? overrides.moo : norm.moo;
  const resolvedMooNorm = normalizeMoo(resolvedMooRaw);
  const moo = isInAreaChoice
    ? resolvedMooNorm
    : resolvedMooNorm || (String(resolvedMooRaw || '').trim() || '-');

  if (isInAreaChoice && !HOSXP_VALID_MOOS.includes(moo)) {
    throw new Error('INVALID_MOO_FOR_IN_AREA');
  }

  const house = String(overrides.house !== undefined ? overrides.house : norm.house).trim().slice(0, 100) || '-';
  const vhv = String(overrides.vhv !== undefined ? overrides.vhv : '-').trim().slice(0, 100) || '-';

  return {
    person_id: personId,
    cid: norm.cid,
    title: norm.title,
    fname: norm.fname,
    lname: norm.lname,
    birth_date: norm.birthDate || null,
    house,
    moo,
    relation: 'ผู้อาศัย',
    residency_type: residencyType,
    person_discharge_id: norm.personDischargeId,
    status_model_version: 1,
    status: norm.death === 'Y' ? 'เสียชีวิต' : 'Active',
    chronic: '-',
    vhv,
    updated_at: new Date().toISOString(),
  };
}
