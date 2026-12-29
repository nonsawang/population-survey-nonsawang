// Outreach Thai Traditional Medicine Engine & Live HOSxP PCU XE Master Mapping
// Verified against รพ.สต.บ้านโนนสว่าง HOSxP visit HN 0020117 (VN 691224160322, 2026-12-24).

export const THAI_MED_HOSXP_META = Object.freeze({
  doctorCode: '0020',
  doctorName: 'ผาณิต พรมเกตุ (แพทย์แผนไทย)',
  healthMedDoctorId: 5,
  depcode: '014',
  specialty: '01',
});

export const THAI_MED_PLACES = Object.freeze([
  { code: 'N', label: 'นอกสถานบริการ (ออกหน่วย)', short: 'นอกสถานที่' },
  { code: 'Y', label: 'ในสถานบริการ (รพ.สต.)', short: 'ใน รพ.สต.' },
]);

export const THAI_MED_PROVIDERS = Object.freeze([
  { id: 9, name: 'นางสาวสุพิตร คมกล้า', short: 'สุพิตร' },
  { id: 6, name: 'นางสาวผาณิต พรมเกตุ', short: 'ผาณิต' },
  { id: 10, name: 'นางสาวเพ็ญจันทร์ ธนานันท์', short: 'เพ็ญจันทร์' },
]);

export const THAI_MED_OPD_FEE = Object.freeze({
  icode: '3000976',
  name: 'ค่าบริการผู้ป่วยนอก ในเวลาราชการ',
  price: 100,
});

export const THAI_MED_SERVICE_RESULTS = Object.freeze([
  { id: 3, name: 'ดีขึ้น' },
  { id: 1, name: 'นัดต่อเนื่อง' },
  { id: 2, name: 'หาย' },
  { id: 4, name: 'ส่งต่อ' },
  { id: 5, name: 'อื่นๆ' },
]);

// Mapped from top live diagnoses & organs in รพ.สต.บ้านโนนสว่าง HOSxP (including HN 0020117)
export const THAI_MED_BODY_ZONES = Object.freeze([
  {
    key: 'shoulder',
    label: 'บ่า / ไหล่',
    cc: 'ปวดบ่า/ไหล่',
    icd10Primary: 'M6261',
    icd10ThaiMed: 'U7502',
    organId: 30,
    organName: 'ไหล่, บ่า',
    cx: 100,
    cy: 64,
  },
  {
    key: 'arm',
    label: 'แขน / มือ',
    cc: 'ปวดแขน',
    icd10Primary: 'M6263',
    icd10ThaiMed: 'U7503',
    organId: 33,
    organName: 'แขน (ระหว่างข้อศอกกับข้อมือ)',
    cx: 56,
    cy: 118,
  },
  {
    key: 'back',
    label: 'หลัง',
    cc: 'ปวดหลัง',
    icd10Primary: 'M545',
    icd10ThaiMed: 'U7501',
    organId: 29,
    organName: 'หลัง',
    cx: 100,
    cy: 104,
  },
  {
    key: 'hip',
    label: 'สะโพก / เอว',
    cc: 'ปวดเอว/สะโพก',
    icd10Primary: 'M545',
    icd10ThaiMed: 'U7501',
    organId: 38,
    organName: 'สะโพก, เอว',
    cx: 100,
    cy: 142,
  },
  {
    key: 'knee',
    label: 'หัวเข่า',
    cc: 'ปวดเข่า',
    icd10Primary: 'M171',
    icd10ThaiMed: 'U5753',
    organId: 40,
    organName: 'หัวเข่า',
    cx: 84,
    cy: 204,
  },
  {
    key: 'leg',
    label: 'ขา / น่อง',
    cc: 'ปวดขา/น่อง',
    icd10Primary: 'M6266',
    icd10ThaiMed: 'U7506',
    organId: 41,
    organName: 'ขา, น่อง (ระหว่างหัวเข่ากับข้อเท้า)',
    cx: 116,
    cy: 238,
  },
  {
    key: 'foot',
    label: 'เท้า',
    cc: 'ปวดเท้า',
    icd10Primary: 'M6266',
    icd10ThaiMed: 'U7506',
    organId: 43,
    organName: 'เท้า (ไม่รวมนิ้วเท้า)',
    cx: 116,
    cy: 274,
  },
  {
    key: 'whole_body',
    label: 'ทั่วร่างกาย',
    cc: 'ปวดเมื่อยกล้ามเนื้อ',
    icd10Primary: 'M626',
    icd10ThaiMed: 'U7505',
    organId: 46,
    organName: 'ทั่วร่างกาย',
    cx: 144,
    cy: 118,
  },
]);

// Verified live health_med_operation_item codes
export const THAI_MED_OPERATIONS = Object.freeze([
  { key: '63:3903052', itemId: 63, typeId: 2, group: 'therapy', exclusiveGroup: 'massage_compress', name: 'นวดและประคบสมุนไพร (สิทธิ UC)', short: 'นวด+ประคบ (UC)', icode: '3903052', price: 250, defaultMinutes: 60 },
  { key: '63:3905558', itemId: 63, typeId: 2, group: 'therapy', exclusiveGroup: 'massage_compress', name: 'ค่านวดและประคบสมุนไพร (เบิกตรงกรมบัญชีกลาง, อปท.)', short: 'นวด+ประคบ (เบิกตรง/อปท.)', icode: '3905558', price: 250, defaultMinutes: 60 },
  { key: '33:3001160', itemId: 33, typeId: 2, group: 'therapy', name: 'นวดเพื่อการรักษา', short: 'นวดรักษา', icode: '3001160', price: 150, defaultMinutes: 60 },
  { key: '37:3001162', itemId: 37, typeId: 2, group: 'therapy', name: 'ประคบด้วยสมุนไพร', short: 'ประคบสมุนไพร', icode: '3001162', price: 50, defaultMinutes: 30 },
  { key: '26:3001161', itemId: 26, typeId: 2, group: 'therapy', name: 'อบไอน้ำสมุนไพร', short: 'อบไอน้ำ', icode: '3001161', price: 50, defaultMinutes: 30 },
  { key: '56', itemId: 56, typeId: 3, group: 'promote', name: 'บริหารร่างกายด้วยท่าฤๅษีดัดตน', short: 'ฤๅษีดัดตน', icode: '', price: 0, defaultMinutes: 15 },
  { key: '57', itemId: 57, typeId: 3, group: 'promote', name: 'การนั่งสมาธิ', short: 'นั่งสมาธิ', icode: '', price: 0, defaultMinutes: 15 },
  { key: '58', itemId: 58, typeId: 3, group: 'promote', name: 'แนะนำอาหารสุขภาพ', short: 'อาหารสุขภาพ', icode: '', price: 0, defaultMinutes: 15 },
  { key: '7', itemId: 7, typeId: 1, group: 'postpartum', name: 'ทับหม้อเกลือ (หลังคลอด)', short: 'ทับหม้อเกลือ', icode: '', price: 0, defaultMinutes: 60 },
  { key: '8', itemId: 8, typeId: 1, group: 'postpartum', name: 'นวดหญิงหลังคลอด', short: 'นวดหลังคลอด', icode: '', price: 0, defaultMinutes: 60 },
  { key: '11', itemId: 11, typeId: 1, group: 'postpartum', name: 'อบไอน้ำสมุนไพร (หลังคลอด)', short: 'อบสมุนไพรหลังคลอด', icode: '', price: 0, defaultMinutes: 30 },
]);

export function resolveThaiMedOperation(sel) {
  if (!sel || typeof sel !== 'object') return null;
  const key = String(sel.key || '').trim();
  if (key) {
    const byKey = THAI_MED_OPERATIONS.find((o) => o.key === key);
    if (byKey) return byKey;
  }
  const icode = String(sel.icode || '').trim();
  const itemId = Number(sel.itemId);
  if (icode) {
    const byPair = THAI_MED_OPERATIONS.find((o) => o.itemId === itemId && o.icode === icode);
    if (byPair) return byPair;
    const byIcode = THAI_MED_OPERATIONS.find((o) => o.icode === icode);
    if (byIcode) return byIcode;
  }
  if (Number.isFinite(itemId)) {
    return THAI_MED_OPERATIONS.find((o) => o.itemId === itemId) || null;
  }
  return null;
}

// Standard NHSO / OFC / LGO NED drug reason codes (DRUGREMARK) for E114 prevention
export const THAI_MED_NED_REASONS = Object.freeze([
  { code: 'EA', label: 'EA — เกิดอาการไม่พึงประสงค์จากการใช้ยาหลัก' },
  { code: 'EB', label: 'EB — มีข้อบ่งชี้ทางการแพทย์เฉพาะโรค' },
  { code: 'EC', label: 'EC — ใช้ยาในบัญชีหลักไม่ได้ผลหรือคุมอาการไม่ได้' },
  { code: 'ED', label: 'ED — มีความจำเป็นต้องใช้ยานอกบัญชีตามแนวทางรักษา' },
  { code: 'EE', label: 'EE — ผู้ป่วยมีข้อห้ามใช้ยาในบัญชีหลัก' },
  { code: 'EF', label: 'EF — ไม่สามารถใช้ยาหลักได้ด้วยเหตุผลอื่น' },
]);

const VALID_NED_REASON_CODES = new Set(THAI_MED_NED_REASONS.map((r) => r.code));

export function normalizeNedReason(raw) {
  const code = String(raw || '').trim().toUpperCase();
  return VALID_NED_REASON_CODES.has(code) ? code : '';
}

// Verified live stocked herbal drugs from HOSxP `drugitems` (istatus = 'Y', income = '03')
// Entries with nedClaimControl: true have sks_claim_control_type_id = 1 in HOSxP (may trigger E114 on OFC/LGO claims)
export const THAI_MED_HERBAL_DRUGS = Object.freeze([
  { icode: '1660112', name: 'ครีมไพล (ไพลรีนิกซ์ 30 กรัม)', short: 'ครีมไพล', unit: 'หลอด', unitPrice: 40, defaultQty: 1, drugusage: '0151', usageText: 'ทานวดบริเวณที่ปวด', nedClaimControl: false },
  { icode: '1900186', name: 'ไพลครีม (30 กรัม)', short: 'ไพลครีม', unit: 'หลอด', unitPrice: 40, defaultQty: 1, drugusage: '0030', usageText: 'นวดเฉพาะที่', nedClaimControl: true },
  { icode: '1800508', name: 'น้ำมันไพล (แพทย์แผนไทย 20 ml)', short: 'น้ำมันไพล', unit: 'ขวด', unitPrice: 30, defaultQty: 1, drugusage: '0151', usageText: 'ทานวดบริเวณที่ปวด', nedClaimControl: true },
  { icode: '1800515', name: 'เถาวัลย์เปรียง (เจนิสต้า)', short: 'เถาวัลย์เปรียง', unit: 'แคปซูล', unitPrice: 3.75, defaultQty: 20, drugusage: '0247', usageText: '1 เม็ด x 3 หลังอาหาร', nedClaimControl: true },
  { icode: '1650192', name: 'ยาสหัสธารา (500 mg)', short: 'ยาสหัสธารา', unit: 'แคปซูล', unitPrice: 1.5, defaultQty: 30, drugusage: '0254', usageText: '3 เม็ด x 3 ก่อนอาหาร', nedClaimControl: false },
  { icode: '1900180', name: 'ขมิ้นชัน (500 mg)', short: 'ขมิ้นชัน', unit: 'แคปซูล', unitPrice: 1.5, defaultQty: 20, drugusage: '0015', usageText: '2 เม็ด x 4 หลังอาหาร', nedClaimControl: true },
  { icode: '1800488', name: 'ใบมะขามแขก (450 mg)', short: 'ใบมะขามแขก', unit: 'แคปซูล', unitPrice: 1.5, defaultQty: 20, drugusage: '0028', usageText: '2 เม็ด ก่อนนอน', nedClaimControl: true },
  { icode: '1900371', name: 'ยาแก้ไอมะขามป้อม (120 ml)', short: 'ยาแก้ไอมะขามป้อม', unit: 'ขวด', unitPrice: 25, defaultQty: 1, drugusage: '0375', usageText: 'จิบเวลาไอ', nedClaimControl: false },
  { icode: '1800513', name: 'ยาประสะไพล', short: 'ยาประสะไพล', unit: 'แคปซูล', unitPrice: 1.5, defaultQty: 20, drugusage: '0301', usageText: '2 เม็ด x 3 ก่อนอาหาร', nedClaimControl: true },
  { icode: '1900369', name: 'ยาฟ้าทะลายโจร (เคเอ็มพี)', short: 'ฟ้าทะลายโจร', unit: 'แคปซูล', unitPrice: 2, defaultQty: 20, drugusage: '0031', usageText: '2 เม็ด x 3 หลังอาหาร', nedClaimControl: false },
]);

export function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function maskCidForThaiMed(cid) {
  const digits = String(cid ?? '').replace(/\D/g, '');
  if (!/^\d{13}$/.test(digits)) return '****';
  return `${digits[0]}-xxxx-xxxxx-xx-${digits[12]}`;
}

export const THAI_MED_SERVICE_KINDS = Object.freeze([
  { key: 'massage', icon: '💆', label: 'หัตถการนวด / ประคบ / อบสมุนไพร', short: 'หัตถการนวด' },
  { key: 'herbal', icon: '🌿', label: 'จ่ายยาสมุนไพรแพทย์แผนไทย', short: 'จ่ายยาสมุนไพร' },
]);

export const THAI_MED_HERBAL_PRESETS = Object.freeze([
  { key: 'muscle', label: 'ปวดเมื่อยกล้ามเนื้อ', cc: 'ปวดเมื่อยกล้ามเนื้อ', icd10Primary: 'M626', icd10ThaiMed: 'U7505', organId: 46 },
  { key: 'cough', label: 'ไอ / เจ็บคอ', cc: 'ไอ เจ็บคอ', icd10Primary: 'R05', icd10ThaiMed: 'U69', organId: 46 },
  { key: 'cold', label: 'หวัด / คัดจมูก', cc: 'เป็นหวัด คัดจมูก', icd10Primary: 'J00', icd10ThaiMed: 'U69', organId: 46 },
  { key: 'dyspepsia', label: 'ท้องอืด / จุกเสียด', cc: 'ท้องอืด จุกเสียด', icd10Primary: 'K30', icd10ThaiMed: 'U71', organId: 46 },
  { key: 'constipation', label: 'ท้องผูก', cc: 'ท้องผูก', icd10Primary: 'K590', icd10ThaiMed: 'U71', organId: 46 },
  { key: 'fatigue', label: 'วิงเวียน / อ่อนเพลีย', cc: 'วิงเวียน อ่อนเพลีย', icd10Primary: 'R42', icd10ThaiMed: 'U778', organId: 46 },
]);

export function normalizeThaiMedServiceKind(raw, fallbackRecord = null) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'herbal') return 'herbal';
  if (s === 'massage') return 'massage';
  if (fallbackRecord && typeof fallbackRecord === 'object') {
    const ops = Array.isArray(fallbackRecord.operations) ? fallbackRecord.operations : [];
    const drugs = Array.isArray(fallbackRecord.herbalDrugs) ? fallbackRecord.herbalDrugs : [];
    if (ops.length === 0 && drugs.length > 0) return 'herbal';
  }
  return 'massage';
}

export function createDefaultThaiMedDraft({ providerId = 9, serviceKind = 'massage' } = {}) {
  const kind = normalizeThaiMedServiceKind(serviceKind);
  const defaultZone = kind === 'herbal'
    ? THAI_MED_BODY_ZONES.find((z) => z.key === 'whole_body') || THAI_MED_BODY_ZONES[0]
    : THAI_MED_BODY_ZONES[0];
  return {
    serviceKind: kind,
    inHospcodeService: 'N', // Default: นอกสถานบริการ (ออกหน่วย)
    bodyZoneKey: defaultZone.key,
    cc: defaultZone.cc,
    icd10Primary: defaultZone.icd10Primary,
    icd10ThaiMed: defaultZone.icd10ThaiMed,
    organId: defaultZone.organId,
    providerId: THAI_MED_PROVIDERS.some((p) => p.id === Number(providerId)) ? Number(providerId) : 9,
    resultId: 3, // ดีขึ้น
    includeOpdFee: false,
    operations: kind === 'massage' ? [{ key: '63:3903052', itemId: 63, icode: '3903052', minutes: 60 }] : [],
    herbalDrugs: [],
    vitals: {
      bps: '',
      bpd: '',
      pulse: '',
      temperature: '37',
      rr: '20',
      bw: '',
      height: '',
      waist: '',
      smokingTypeId: 1,
      drinkingTypeId: 1,
    },
    redFlags: {
      hasOpenWound: false,
      hasFracture: false,
    },
    note: '',
    nextAppointmentDate: '',
  };
}

export function evaluateThaiMedSafety({
  bps = '',
  bpd = '',
  temperature = '',
  hasOpenWound = false,
  hasFracture = false,
} = {}) {
  const warnings = [];
  const bpsNum = Number(bps);
  const bpdNum = Number(bpd);
  const tempNum = Number(temperature);

  if (
    (Number.isFinite(bpsNum) && bpsNum >= 160) ||
    (Number.isFinite(bpdNum) && bpdNum >= 100)
  ) {
    warnings.push(`ความดันโลหิตสูง (${bps || '-'}/${bpd || '-'} mmHg) — ควรระวัง/งดการนวดและประคบร้อน`);
  }
  if (Number.isFinite(tempNum) && tempNum >= 38.0) {
    warnings.push(`มีไข้ (${tempNum.toFixed(1)} °C) — ข้อห้ามการนวดและอบสมุนไพร`);
  }
  if (hasOpenWound) {
    warnings.push('มีแผลเปิดหรือการอักเสบเฉียบพลัน — หลีกเลี่ยงบริเวณที่มีแผล');
  }
  if (hasFracture) {
    warnings.push('สงสัยกระดูกหัก/เคลื่อน — ห้ามนวดและส่งพบแพทย์');
  }

  return {
    hasRedFlag: warnings.length > 0,
    warnings,
  };
}

export function computeThaiMedSummary(draft = {}) {
  const serviceKind = normalizeThaiMedServiceKind(draft.serviceKind, draft);
  const vitals = draft.vitals || {};
  const bw = Number(vitals.bw);
  const ht = Number(vitals.height);
  const bmi =
    Number.isFinite(bw) && bw > 0 && Number.isFinite(ht) && ht > 0
      ? Number((bw / Math.pow(ht / 100, 2)).toFixed(3))
      : null;

  const operations = [];
  if (serviceKind === 'massage') {
    const opIndexByKey = new Map();
    const opIndexByExclusive = new Map();
    for (const sel of Array.isArray(draft.operations) ? draft.operations : []) {
      const master = resolveThaiMedOperation(sel);
      if (!master) continue;
      const rawMin = Number(sel?.minutes);
      const minutes =
        Number.isFinite(rawMin) && rawMin > 0 ? Math.min(240, Math.round(rawMin)) : master.defaultMinutes;
      const entry = {
        ...master,
        minutes,
      };
      if (opIndexByKey.has(master.key)) {
        operations[opIndexByKey.get(master.key)] = entry;
        continue;
      }
      if (master.exclusiveGroup && opIndexByExclusive.has(master.exclusiveGroup)) {
        const replaceIdx = opIndexByExclusive.get(master.exclusiveGroup);
        const prevKey = operations[replaceIdx].key;
        opIndexByKey.delete(prevKey);
        operations[replaceIdx] = entry;
        opIndexByKey.set(master.key, replaceIdx);
        continue;
      }
      const idx = operations.length;
      operations.push(entry);
      opIndexByKey.set(master.key, idx);
      if (master.exclusiveGroup) {
        opIndexByExclusive.set(master.exclusiveGroup, idx);
      }
    }
  }

  let operationTotal = 0;
  let totalMinutes = 0;
  let hasPromote = false;
  let hasTherapy = false;
  for (const op of operations) {
    operationTotal += op.price;
    totalMinutes += op.minutes;
    if (op.group === 'promote') hasPromote = true;
    if (op.group === 'therapy') hasTherapy = true;
  }

  const drugByIcode = new Map(THAI_MED_HERBAL_DRUGS.map((d) => [d.icode, d]));
  const herbalDrugs = [];
  let drugTotal = 0;

  if (serviceKind === 'herbal') {
    for (const sel of Array.isArray(draft.herbalDrugs) ? draft.herbalDrugs : []) {
      const master = drugByIcode.get(String(sel?.icode || '').trim());
      if (!master) continue;
      const rawQty = Number(sel?.qty);
      const qty = Number.isFinite(rawQty) && rawQty >= 1 ? Math.min(200, Math.round(rawQty)) : master.defaultQty;
      const subtotal = Number((master.unitPrice * qty).toFixed(2));
      herbalDrugs.push({
        ...master,
        qty,
        nedReason: normalizeNedReason(sel?.nedReason),
        subtotal,
      });
      drugTotal += subtotal;
    }
    drugTotal = Number(drugTotal.toFixed(2));
  }

  const opdFee = 0;
  const grandTotal = Number((operationTotal + drugTotal).toFixed(2));

  const icd10Primary = String(draft.icd10Primary || '').trim().toUpperCase();
  let icd10ThaiMed = String(draft.icd10ThaiMed || '').trim().toUpperCase();
  if (!icd10ThaiMed && hasPromote) {
    icd10ThaiMed = 'U778';
  }
  const icd10Codes = [...new Set([icd10Primary, icd10ThaiMed].filter(Boolean))];

  const serviceText =
    serviceKind === 'herbal'
      ? herbalDrugs.length
        ? `จ่ายยาสมุนไพร: ${herbalDrugs.map((d) => `${d.short} x${d.qty}`).join(', ')}`
        : 'จ่ายยาสมุนไพร'
      : operations.map((o) => o.short).join(' + ') || '-';
  const safety = evaluateThaiMedSafety({
    bps: vitals.bps,
    bpd: vitals.bpd,
    temperature: vitals.temperature,
    hasOpenWound: Boolean(draft.redFlags?.hasOpenWound),
    hasFracture: Boolean(draft.redFlags?.hasFracture),
  });

  return {
    serviceKind,
    bmi,
    operations,
    herbalDrugs,
    operationTotal,
    drugTotal,
    opdFee,
    grandTotal,
    totalMinutes,
    hasPromote,
    hasTherapy,
    icd10Primary,
    icd10ThaiMed,
    icd10Codes,
    serviceText,
    safety,
  };
}

export function buildThaiMedAuditDetails({
  personId,
  cid,
  screenDate,
  draft,
  summary,
  recordedBy = '',
} = {}) {
  const safePlace = draft?.inHospcodeService === 'Y' ? 'Y' : 'N';
  return {
    personId: String(personId || '').trim().slice(0, 64),
    serviceKind: summary?.serviceKind || normalizeThaiMedServiceKind(draft?.serviceKind, draft),
    maskedCid: maskCidForThaiMed(cid),
    screenDate: String(screenDate || '').trim().slice(0, 10),
    inHospcodeService: safePlace,
    bodyZoneKey: String(draft?.bodyZoneKey || '').trim().slice(0, 32),
    cc: String(draft?.cc || '').trim().slice(0, 200),
    icd10Primary: summary?.icd10Primary || '',
    icd10ThaiMed: summary?.icd10ThaiMed || '',
    organId: Number(draft?.organId || 46),
    providerId: Number(draft?.providerId || 9),
    resultId: Number(draft?.resultId || 3),
    includeOpdFee: false,
    operations: (summary?.operations || []).map((o) => ({
      key: o.key,
      itemId: o.itemId,
      typeId: o.typeId,
      icode: o.icode,
      price: o.price,
      minutes: o.minutes,
    })),
    herbalDrugs: (summary?.herbalDrugs || []).map((d) => ({
      icode: d.icode,
      qty: d.qty,
      unitPrice: d.unitPrice,
      drugusage: d.drugusage,
      nedReason: normalizeNedReason(d.nedReason),
      subtotal: d.subtotal,
    })),
    vitals: {
      bps: String(draft?.vitals?.bps ?? '').trim().slice(0, 6),
      bpd: String(draft?.vitals?.bpd ?? '').trim().slice(0, 6),
      pulse: String(draft?.vitals?.pulse ?? '').trim().slice(0, 6),
      temperature: String(draft?.vitals?.temperature ?? '').trim().slice(0, 6),
      rr: String(draft?.vitals?.rr ?? '').trim().slice(0, 6),
      bw: String(draft?.vitals?.bw ?? '').trim().slice(0, 6),
      height: String(draft?.vitals?.height ?? '').trim().slice(0, 6),
      waist: String(draft?.vitals?.waist ?? '').trim().slice(0, 6),
      smokingTypeId: Number(draft?.vitals?.smokingTypeId || 1),
      drinkingTypeId: Number(draft?.vitals?.drinkingTypeId || 1),
    },
    redFlags: {
      hasOpenWound: Boolean(draft?.redFlags?.hasOpenWound),
      hasFracture: Boolean(draft?.redFlags?.hasFracture),
    },
    operationTotal: Number(summary?.operationTotal || 0),
    drugTotal: Number(summary?.drugTotal || 0),
    opdFee: 0,
    grandTotal: Number(summary?.grandTotal || 0),
    totalMinutes: Number(summary?.totalMinutes || 0),
    serviceText: String(summary?.serviceText || '').slice(0, 200),
    note: String(draft?.note || '').trim().slice(0, 400),
    nextAppointmentDate: String(draft?.nextAppointmentDate || '').trim().slice(0, 10),
    recordedBy: String(recordedBy || '').trim().slice(0, 80),
    updatedAt: new Date().toISOString(),
  };
}

export function buildThaiMedPrintHtml({ person = {}, record = {}, summary = {} } = {}) {
  const s = summary && summary.operations ? summary : computeThaiMedSummary(record);
  const placeLabel =
    record?.inHospcodeService === 'Y'
      ? 'ในสถานบริการ (รพ.สต.บ้านโนนสว่าง)'
      : 'นอกสถานบริการ (ออกหน่วยเชิงรุก)';
  const providerName =
    THAI_MED_PROVIDERS.find((p) => p.id === Number(record?.providerId))?.name || '-';
  const resultName =
    THAI_MED_SERVICE_RESULTS.find((r) => r.id === Number(record?.resultId))?.name || '-';
  const vitals = record?.vitals || {};

  const opRows = (s.operations || [])
    .map(
      (o) =>
        `<tr><td>${escapeHtml(o.name)}</td><td style="text-align:center;">${escapeHtml(o.minutes)} นาที</td><td style="text-align:right;">${escapeHtml(o.price.toFixed(2))}</td></tr>`
    )
    .join('');

  const drugRows = (s.herbalDrugs || [])
    .map(
      (d) =>
        `<tr><td>${escapeHtml(d.name)}<br><small style="color:#475569;">วิธีใช้: ${escapeHtml(d.usageText)}</small></td><td style="text-align:center;">${escapeHtml(d.qty)} ${escapeHtml(d.unit)}</td><td style="text-align:right;">${escapeHtml(d.subtotal.toFixed(2))}</td></tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>ใบสรุปบริการแพทย์แผนไทย - ${escapeHtml(person?.name || '')}</title>
<style>
  @page { size: A4 portrait; margin: 16mm; }
  body { font-family: 'Sarabun', 'TH Sarabun New', sans-serif; color: #0f172a; font-size: 14px; margin: 16px; }
  .box { border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px 14px; margin-bottom: 12px; }
  h1 { font-size: 19px; margin: 0 0 2px; color: #0f766e; }
  h2 { font-size: 15px; margin: 0 0 6px; color: #115e59; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
  th { background: #f0fdfa; }
  @media print { button { display: none; } body { margin: 0; } }
</style>
</head>
<body>
  <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px;">
    <div>
      <h1>ใบสรุปบริการแพทย์แผนไทย (รพ.สต.บ้านโนนสว่าง)</h1>
      <div>วันที่ให้บริการ: <strong>${escapeHtml(record?.screenDate || '-')}</strong> • สถานที่: <strong>${escapeHtml(placeLabel)}</strong></div>
    </div>
    <button onclick="window.print()" style="padding:7px 16px;font-weight:bold;cursor:pointer;">🖨️ พิมพ์เอกสาร</button>
  </div>

  <div class="box">
    <h2>ข้อมูลผู้รับบริการ</h2>
    <div>ชื่อ-สกุล: <strong>${escapeHtml(person?.name || '-')}</strong> • อายุ: <strong>${escapeHtml(person?.age ?? '-')} ปี</strong> • ที่อยู่: บ้าน ${escapeHtml(person?.house || '-')} ม.${escapeHtml(person?.moo || '-')}</div>
    <div>สัญญาณชีพ: BP ${escapeHtml(vitals.bps || '-')}/${escapeHtml(vitals.bpd || '-')} mmHg • ชีพจร ${escapeHtml(vitals.pulse || '-')} • อุณหภูมิ ${escapeHtml(vitals.temperature || '-')} °C • น้ำหนัก ${escapeHtml(vitals.bw || '-')} กก. • ส่วนสูง ${escapeHtml(vitals.height || '-')} ซม.</div>
    <div>อาการสำคัญ: <strong>${escapeHtml(record?.cc || '-')}</strong> • รหัสวินิจฉัย: <strong>${escapeHtml(s.icd10Codes?.join(' / ') || '-')}</strong></div>
  </div>

  <div class="box">
    <h2>รายการหัตถการและยาสมุนไพรที่ได้รับ</h2>
    <table>
      <thead><tr><th>รายการ</th><th style="width:110px;text-align:center;">จำนวน / เวลา</th><th style="width:95px;text-align:right;">ราคา (บาท)</th></tr></thead>
      <tbody>
        ${opRows || '<tr><td colspan="3" style="text-align:center;color:#64748b;">ไม่มีหัตถการ</td></tr>'}
        ${drugRows}
        ${s.opdFee > 0 ? `<tr><td>${escapeHtml(THAI_MED_OPD_FEE.name)}</td><td style="text-align:center;">1 ครั้ง</td><td style="text-align:right;">${escapeHtml(s.opdFee.toFixed(2))}</td></tr>` : ''}
        <tr><th colspan="2" style="text-align:right;">รวมทั้งสิ้น</th><th style="text-align:right;">${escapeHtml(Number(s.grandTotal || 0).toFixed(2))}</th></tr>
      </tbody>
    </table>
    <div style="margin-top:8px;">ผลการรักษา: <strong>${escapeHtml(resultName)}</strong> • ผู้ให้บริการ: <strong>${escapeHtml(providerName)}</strong></div>
    ${record?.note ? `<div style="margin-top:4px;">หมายเหตุ/คำแนะนำ: ${escapeHtml(record.note)}</div>` : ''}
    ${record?.nextAppointmentDate ? `<div style="margin-top:8px;padding:8px;border:1px dashed #0f766e;border-radius:8px;background:#f0fdfa;"><strong>📅 นัดรับบริการต่อเนื่อง:</strong> วันที่ <strong>${escapeHtml(record.nextAppointmentDate)}</strong> (กรุณานำบัตรประชาชนมาด้วย)</div>` : ''}
  </div>

  <div style="margin-top:24px;display:flex;justify-content:space-between;">
    <div>ผู้ให้บริการ: ${escapeHtml(providerName)}</div>
    <div>ลงชื่อผู้รับบริการ: ........................................</div>
  </div>
</body>
</html>`;
}

const THAI_MONTHS_FULL = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

function toThaiDigits(value) {
  return String(value ?? '').replace(/\d/g, (d) => '๐๑๒๓๔๕๖๗๘๙'[Number(d)]);
}

function formatThaiFullDate(rawDate) {
  const s = String(rawDate || '').trim().slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const yCe = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!yCe || mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  return toThaiDigits(`${d} ${THAI_MONTHS_FULL[mo - 1]} ${yCe + 543}`);
}

export function suggestNextThaiMedAppointmentDate(screenDate, days = 7) {
  const s = String(screenDate || '').trim().slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (
    !Number.isFinite(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== mo - 1 ||
    dt.getUTCDate() !== d
  ) {
    return '';
  }
  const offset = Number.isFinite(Number(days)) ? Math.round(Number(days)) : 7;
  dt.setUTCDate(dt.getUTCDate() + offset);
  return dt.toISOString().slice(0, 10);
}

export function parseThaiMedCloseIntentRow(row) {
  if (!row) return null;
  let parsed = row.details;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const personId = String(row.target_id || parsed.personId || '').trim();
  const vn = String(parsed.vn || '').trim();
  const screenDate = String(parsed.screenDate || '').trim().slice(0, 10);
  const awaitingVn = Boolean(parsed.awaitingVn && !vn);
  if (!personId || (!vn && !(awaitingVn && screenDate))) return null;
  return {
    intentId: String(parsed.intentId || '').trim(),
    personId,
    serviceKind: normalizeThaiMedServiceKind(parsed.serviceKind),
    vn,
    awaitingVn,
    screenDate,
    state: String(parsed.state || 'pending').trim(),
    seq: parsed.seq ? String(parsed.seq) : null,
    authenCode: parsed.authenCode ? String(parsed.authenCode).trim() : null,
    totalAmount:
      parsed.totalAmount !== undefined && parsed.totalAmount !== null
        ? Number(parsed.totalAmount)
        : parsed.expectedAmount !== undefined && parsed.expectedAmount !== null
        ? Number(parsed.expectedAmount)
        : null,
    requestedAt: parsed.requestedAt || row.created_at || null,
    updatedAt: parsed.updatedAt || row.created_at || null,
  };
}

export function buildThaiMedAppointmentSlipHtml({ person = {}, record = {}, summary = {} } = {}) {
  const s = summary && summary.operations ? summary : computeThaiMedSummary(record);
  const providerName =
    THAI_MED_PROVIDERS.find((p) => p.id === Number(record?.providerId))?.name || '-';
  const resultName =
    THAI_MED_SERVICE_RESULTS.find((r) => r.id === Number(record?.resultId))?.name || '-';
  const organZone = THAI_MED_BODY_ZONES.find(
    (z) =>
      (record?.bodyZoneKey && z.key === record.bodyZoneKey) ||
      (record?.organId && Number(z.organId) === Number(record.organId))
  );
  const organLabel = organZone ? organZone.organName : '-';
  const serviceDateThai = formatThaiFullDate(record?.screenDate) || escapeHtml(record?.screenDate || '-');
  const nextApptThai = formatThaiFullDate(record?.nextAppointmentDate);
  const maskedCid = person?.maskedCid || maskCidForThaiMed(person?.cid);
  const ageText = person?.age !== null && person?.age !== undefined && person?.age !== ''
    ? `${toThaiDigits(person.age)} ปี`
    : '-';
  const houseText = person?.house ? toThaiDigits(person.house) : '-';
  const mooText = person?.moo ? toThaiDigits(person.moo) : '-';
  const opText = (s.operations || [])
    .map((o) => `${escapeHtml(o.name)} (${escapeHtml(toThaiDigits(o.minutes))} นาที)`)
    .join(' / ');
  const drugText = (s.herbalDrugs || [])
    .map((d) => `${escapeHtml(d.short || d.name)} ${escapeHtml(toThaiDigits(d.qty))} ${escapeHtml(d.unit)}`)
    .join(', ');

  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>ใบนัดรับบริการแพทย์แผนไทยต่อเนื่อง - ${escapeHtml(person?.name || '')}</title>
<style>
  @page { size: A4 portrait; margin: 16mm; }
  body { font-family: 'Sarabun', 'TH Sarabun New', sans-serif; color: #0f172a; font-size: 15px; line-height: 1.55; margin: 18px; }
  .header { text-align: center; border-bottom: 2px solid #0f766e; padding-bottom: 10px; margin-bottom: 14px; }
  .header h1 { font-size: 21px; margin: 0 0 4px; color: #0f766e; }
  .header .sub { font-size: 15px; color: #334155; }
  .box { border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px 16px; margin-bottom: 12px; }
  .appt-box { border: 2px dashed #0f766e; background: #f0fdfa; border-radius: 12px; padding: 14px 18px; margin-bottom: 14px; }
  .appt-date { font-size: 20px; font-weight: bold; color: #115e59; }
  h2 { font-size: 16px; margin: 0 0 6px; color: #115e59; }
  ol { margin: 6px 0 0; padding-left: 22px; }
  ol li { margin-bottom: 4px; }
  .sign-row { margin-top: 32px; display: flex; justify-content: space-between; gap: 24px; }
  .sign-col { flex: 1; text-align: center; }
  @media print { button { display: none; } body { margin: 0; } }
</style>
</head>
<body>
  <div style="text-align:right;margin-bottom:8px;">
    <button onclick="window.print()" style="padding:7px 16px;font-weight:bold;cursor:pointer;">🖨️ พิมพ์ใบนัด (A4)</button>
  </div>

  <div class="header">
    <h1>ใบนัดรับบริการแพทย์แผนไทยต่อเนื่อง</h1>
    <div class="sub">โรงพยาบาลส่งเสริมสุขภาพตำบลบ้านโนนสว่าง ต.เหนือเมือง อ.เมือง จ.ร้อยเอ็ด</div>
  </div>

  <div class="box">
    <h2>ข้อมูลผู้รับบริการ</h2>
    <div>ชื่อ-สกุล: <strong>${escapeHtml(person?.name || '-')}</strong> &nbsp;&nbsp; อายุ: <strong>${escapeHtml(ageText)}</strong></div>
    <div>ที่อยู่: บ้านเลขที่ <strong>${escapeHtml(houseText)}</strong> หมู่ที่ <strong>${escapeHtml(mooText)}</strong> ต.เหนือเมือง อ.เมือง จ.ร้อยเอ็ด</div>
    <div>เลขบัตรประชาชน (ปกปิด): <strong>${escapeHtml(maskedCid)}</strong> &nbsp;&nbsp; วันที่มารับบริการครั้งนี้: <strong>${serviceDateThai}</strong></div>
  </div>

  <div class="appt-box">
    <h2 style="margin-bottom:4px;">กำหนดการนัดหมายครั้งถัดไป</h2>
    <div class="appt-date">
      วันนัด: ${nextApptThai ? escapeHtml(nextApptThai) : '........................................................'}
    </div>
    <div>เวลา: <strong>๐๘.๓๐ – ๑๕.๓๐ น.</strong></div>
    <div>สถานที่: <strong>คลินิกแพทย์แผนไทย รพ.สต.บ้านโนนสว่าง หรือจุดออกหน่วยตามนัดหมาย</strong></div>
  </div>

  <div class="box">
    <h2>สรุปการรักษาครั้งนี้</h2>
    <div>อาการสำคัญ: <strong>${escapeHtml(record?.cc || '-')}</strong> &nbsp;&nbsp; ตำแหน่ง/อวัยวะ: <strong>${escapeHtml(organLabel)}</strong></div>
    <div>หัตถการที่ได้รับ: <strong>${opText || '-'}</strong></div>
    ${drugText ? `<div>ยาสมุนไพรที่ได้รับ: <strong>${drugText}</strong></div>` : ''}
    <div>ผลการรักษา: <strong>${escapeHtml(resultName)}</strong> &nbsp;&nbsp; ผู้ให้บริการ: <strong>${escapeHtml(providerName)}</strong></div>
    ${record?.note ? `<div style="margin-top:4px;">คำแนะนำเพิ่มเติม: <strong>${escapeHtml(record.note)}</strong></div>` : ''}
  </div>

  <div class="box">
    <h2>ข้อปฏิบัติตัวก่อนมารับบริการนวดต่อเนื่อง</h2>
    <ol>
      <li>นำบัตรประชาชนตัวจริงมาแสดงเพื่อตรวจสอบและยืนยันสิทธิ์ทุกครั้ง</li>
      <li>สวมใส่เสื้อผ้าที่หลวมสบาย ระบายอากาศได้ดี สะดวกต่อการนวดและประคบสมุนไพร</li>
      <li>รับประทานอาหารมาก่อนรับบริการอย่างน้อย ๑ ชั่วโมง (ไม่ควรอิ่มจัดหรือท้องว่างเกินไป)</li>
      <li>หากมีอาการไข้ ความดันโลหิตสูง อ่อนเพลีย มีแผลเปิด หรืออักเสบเฉียบพลัน กรุณาแจ้งเจ้าหน้าที่ก่อนรับบริการทุกครั้ง</li>
      <li>หากไม่สะดวกมาตามนัด กรุณาติดต่อแจ้งเจ้าหน้าที่หรือ อสม. ประจำหมู่บ้านเพื่อขอเลื่อนนัด</li>
    </ol>
  </div>

  <div class="sign-row">
    <div class="sign-col">
      <div>ลงชื่อ ....................................................</div>
      <div>( ${escapeHtml(providerName)} )</div>
      <div>ผู้ให้บริการแพทย์แผนไทย</div>
    </div>
    <div class="sign-col">
      <div>ลงชื่อ ....................................................</div>
      <div>( ${escapeHtml(person?.name || 'ผู้รับบริการ')} )</div>
      <div>ผู้รับบริการ / ผู้นำนัด</div>
    </div>
  </div>
</body>
</html>`;
}
