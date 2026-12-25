export const VERIFICATION_METHODS = {
  SMARTCARD_LOCAL: 'smartcard_local',
  SMARTCARD_REMOTE: 'smartcard_remote',
  MOBILE_LAST4_DOB: 'mobile_last4_dob',
  MOBILE_CID13: 'mobile_cid13',
};

const ALLOWED_METHOD_VALUES = new Set(Object.values(VERIFICATION_METHODS));

export const VERIFICATION_METHOD_LABELS = {
  [VERIFICATION_METHODS.SMARTCARD_LOCAL]: 'อ่านบัตรจาก PC เครื่องนี้',
  [VERIFICATION_METHODS.SMARTCARD_REMOTE]: 'อ่านบัตรผ่านจุดกลาง',
  [VERIFICATION_METHODS.MOBILE_LAST4_DOB]: 'ยืนยันบนมือถือ (4 หลักท้าย + วันเกิด พ.ศ.)',
  [VERIFICATION_METHODS.MOBILE_CID13]: 'ยืนยันบนมือถือ (เลขบัตร 13 หลัก)',
};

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

function buildValidIsoDate(ceYear, month, day) {
  if (!Number.isInteger(ceYear) || !Number.isInteger(month) || !Number.isInteger(day)) return '';
  if (ceYear < 1900 || ceYear > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return '';
  const dt = new Date(Date.UTC(ceYear, month - 1, day));
  if (dt.getUTCFullYear() !== ceYear || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return '';
  }
  return `${String(ceYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function normalizeBirthDateToIso(raw) {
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

export function thaiPartsToIsoDate({ day, month, yearBe } = {}) {
  const dStr = String(day ?? '').replace(/\D/g, '');
  const mStr = String(month ?? '').replace(/\D/g, '');
  const yStr = String(yearBe ?? '').replace(/\D/g, '');
  if (!dStr || !mStr || yStr.length !== 4) return '';

  const dNum = Number(dStr);
  const mNum = Number(mStr);
  const yNum = Number(yStr);

  let ceYear = 0;
  if (yNum >= 2400) {
    ceYear = yNum - 543;
  } else if (yNum >= 1900 && yNum <= 2100) {
    ceYear = yNum;
  } else {
    return '';
  }

  return buildValidIsoDate(ceYear, mNum, dNum);
}

export function extractCidFromScanText(rawText) {
  const text = String(rawText ?? '');
  if (!text) return '';

  // 1. Check separated digit runs (e.g., "1-1007-00000-01-4" or spaces between groups)
  const separatedMatches = text.match(/\d[\d\s-]{11,22}\d/g) || [];
  for (const chunk of separatedMatches) {
    const digits = cleanCidDigits(chunk);
    if (digits.length === 13 && isValidThaiCid(digits)) {
      return digits;
    }
    if (digits.length > 13) {
      for (let i = 0; i <= digits.length - 13; i += 1) {
        const candidate = digits.slice(i, i + 13);
        if (isValidThaiCid(candidate)) return candidate;
      }
    }
  }

  // 2. Fallback: contiguous digit runs >= 13 digits
  const digitRuns = text.match(/\d{13,}/g) || [];
  for (const run of digitRuns) {
    for (let i = 0; i <= run.length - 13; i += 1) {
      const candidate = run.slice(i, i + 13);
      if (isValidThaiCid(candidate)) return candidate;
    }
  }

  return '';
}

export function verifyMobileLast4AndDob({
  personCid,
  personBirthDate,
  last4,
  day,
  month,
  yearBe,
  isoBirthDate,
  sawPhysicalCard,
} = {}) {
  if (sawPhysicalCard !== true) {
    return {
      ok: false,
      code: 'PHYSICAL_CARD_ATTESTATION_REQUIRED',
      error: 'กรุณาติ๊กยืนยันว่าตรวจบัตรประชาชนตัวจริงต่อหน้าผู้รับบริการแล้ว',
    };
  }

  const cleanLast4 = cleanCidDigits(last4);
  if (!/^\d{4}$/.test(cleanLast4)) {
    return {
      ok: false,
      code: 'INVALID_LAST4',
      error: 'กรุณากรอกเลขท้ายบัตรประชาชน 4 หลัก',
    };
  }

  const inputIso = isoBirthDate
    ? normalizeBirthDateToIso(isoBirthDate)
    : thaiPartsToIsoDate({ day, month, yearBe });
  if (!inputIso) {
    return {
      ok: false,
      code: 'INVALID_BIRTH_DATE',
      error: 'กรุณากรอกวัน/เดือน/ปีเกิด (พ.ศ.) ให้ครบถ้วนและถูกต้อง',
    };
  }

  const expectedIso = normalizeBirthDateToIso(personBirthDate);
  if (!expectedIso) {
    return {
      ok: false,
      code: 'MISSING_PERSON_BIRTH_DATE',
      error: 'ไม่พบข้อมูลวันเกิดในทะเบียน กรุณาใช้วิธีกรอก/สแกนเลขบัตร 13 หลักแทน',
    };
  }

  const expectedCid = cleanCidDigits(personCid);
  if (!/^\d{13}$/.test(expectedCid) || expectedCid.slice(-4) !== cleanLast4 || expectedIso !== inputIso) {
    return {
      ok: false,
      code: 'MOBILE_IDENTITY_MISMATCH',
      error: 'เลขท้าย 4 หลักหรือวันเกิดไม่ตรงกับผู้รับบริการที่เลือก กรุณาตรวจสอบบัตรอีกครั้ง',
    };
  }

  return {
    ok: true,
    method: VERIFICATION_METHODS.MOBILE_LAST4_DOB,
    last4: cleanLast4,
    birthDate: inputIso,
  };
}

export function verifyMobileCid13({ personCid, inputCid, sawPhysicalCard } = {}) {
  if (sawPhysicalCard !== true) {
    return {
      ok: false,
      code: 'PHYSICAL_CARD_ATTESTATION_REQUIRED',
      error: 'กรุณาติ๊กยืนยันว่าตรวจบัตรประชาชนตัวจริงต่อหน้าผู้รับบริการแล้ว',
    };
  }

  const cleanInput = cleanCidDigits(inputCid);
  if (!isValidThaiCid(cleanInput)) {
    return {
      ok: false,
      code: 'INVALID_CID13',
      error: 'เลขบัตรประชาชน 13 หลักไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง',
    };
  }

  const expectedCid = cleanCidDigits(personCid);
  if (!/^\d{13}$/.test(expectedCid) || expectedCid !== cleanInput) {
    return {
      ok: false,
      code: 'MOBILE_IDENTITY_MISMATCH',
      error: 'เลขบัตรประชาชน 13 หลักไม่ตรงกับผู้รับบริการที่เลือก',
    };
  }

  return {
    ok: true,
    method: VERIFICATION_METHODS.MOBILE_CID13,
    cid: cleanInput,
  };
}

export function normalizeVerificationPayload(raw) {
  if (!raw || typeof raw !== 'object') {
    return {
      ok: true,
      verification: {
        method: VERIFICATION_METHODS.SMARTCARD_LOCAL,
        stationId: '',
        stationLabel: '',
        last4: '',
        birthDate: '',
        sawPhysicalCard: false,
      },
    };
  }

  const method = String(raw.method || '').trim();
  if (!ALLOWED_METHOD_VALUES.has(method)) {
    return {
      ok: false,
      error: 'รูปแบบการยืนยันตัวตนไม่ถูกต้อง',
    };
  }

  const stationId = String(raw.stationId || '').trim().slice(0, 64);
  const stationLabel = String(raw.stationLabel || '').trim().slice(0, 80);
  const last4 = cleanCidDigits(raw.last4).slice(0, 4);
  const birthDate = raw.birthDate ? normalizeBirthDateToIso(raw.birthDate) : '';
  const sawPhysicalCard = raw.sawPhysicalCard === true;

  return {
    ok: true,
    verification: {
      method,
      stationId,
      stationLabel,
      last4,
      birthDate,
      sawPhysicalCard,
    },
  };
}

export function buildCloseIdentityAuditDetails({
  kpi,
  intentId,
  vn,
  personId,
  cardCid,
  verification,
  verifiedAt,
} = {}) {
  const method = verification?.method || VERIFICATION_METHODS.SMARTCARD_LOCAL;
  return {
    kpi: String(kpi || 'FOBT').trim(),
    intentId: String(intentId || '').trim(),
    vn: String(vn || '').trim(),
    personId: String(personId || '').trim(),
    verificationMethod: method,
    verificationLabel: VERIFICATION_METHOD_LABELS[method] || method,
    stationId: String(verification?.stationId || '').trim().slice(0, 64),
    stationLabel: String(verification?.stationLabel || '').trim().slice(0, 80),
    sawPhysicalCard: verification?.sawPhysicalCard === true,
    maskedCid: maskCidForAudit(cardCid),
    verifiedAt: String(verifiedAt || new Date().toISOString()),
  };
}

export function shouldAutoPollReadiness(readiness, kpi) {
  if (!readiness || readiness.error) {
    return { active: false, reason: '' };
  }
  const detail = readiness.statusDetail;
  if (!detail) {
    return { active: false, reason: '' };
  }
  if (detail.intent) {
    if (['pending', 'reserved', 'confirmed'].includes(detail.intent.state)) {
      return { active: true, reason: 'intent' };
    }
    return { active: false, reason: '' };
  }
  if (kpi === 'HEP' && detail.hasTodayHep && detail.isApproved && !detail.isImported) {
    return { active: true, reason: 'vn' };
  }
  if (kpi === 'THAI_MED' && detail.hasTodayService && detail.isApproved && !detail.isImported) {
    return { active: true, reason: 'vn' };
  }
  if (
    kpi === 'FOBT' &&
    detail.hasTodayFit &&
    detail.isApproved &&
    detail.isPrepared &&
    !detail.isImported
  ) {
    return { active: true, reason: 'vn' };
  }
  return { active: false, reason: '' };
}
