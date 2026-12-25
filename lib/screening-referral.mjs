// A4 Referral / Appointment Slip Engine for abnormal FIT Test & Hepatitis B/C screening
// Matched to รพ.สต.บ้านโนนสว่าง (05080) -> รพ.ร้อยเอ็ด (10708) official paper forms.

const THAI_DIGITS = ['๐', '๑', '๒', '๓', '๔', '๕', '๖', '๗', '๘', '๙'];
const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];
const THAI_WEEKDAYS = [
  'วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ',
  'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์',
];

export const FIT_REFERRAL_DEFAULTS = Object.freeze({
  appointmentTime: '๐๘.๓๐-๐๙.๐๐ น.',
  clinicLocation: 'ศัลยกรรม ชั้น ๓ อาคารเฉลิมพระเกียรติจุฬาภรณ์',
  registrationNote: '(ยื่นเอกสารที่เวชระเบียน ชั้น ๓ เบอร์ ๓๐)',
  reason: 'เพื่อประเมินและจองคิวส่องกล้องลำไส้ใหญ่',
  contactPhone: '๐๔๓-๕๑๘๒๐๐ ต่อ ๗๓๐๗',
  defaultChronic: 'ปฏิเสธ',
  defaultMedications: 'ไม่มี',
});

export const HEP_REFERRAL_DEFAULTS = Object.freeze({
  appointmentTime: '๐๘.๐๐-๑๒.๐๐ น.',
  clinicLocation: 'โรงพยาบาลร้อยเอ็ด',
  responsibleName: 'นายกฤตพล วิศิษฏ์ศิลป์',
  responsiblePhone: '๐๙๖-๖๓๗๔๙๙๓',
  defaultPreviousDoctor: '',
});

export const FIT_MEDICATION_PRESETS = Object.freeze([
  'ไม่มี',
  'ยาลดความดันโลหิต',
  'ยาเบาหวาน',
  'ยาละลายลิ่มเลือด (Aspirin/Warfarin)',
]);

export const HEP_PREVIOUS_DOCTOR_PRESETS = Object.freeze(['อ.วิจัก']);

export function toThaiDigits(value) {
  return String(value ?? '').replace(/[0-9]/g, (d) => THAI_DIGITS[Number(d)]);
}

export function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function maskCidForReferralAudit(cid) {
  const digits = String(cid ?? '').replace(/\D/g, '');
  if (!/^\d{13}$/.test(digits)) return '****';
  return `${digits[0]}-xxxx-xxxxx-xx-${digits[12]}`;
}

function parseIsoDateParts(isoDate) {
  const s = String(isoDate ?? '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const utc = new Date(Date.UTC(y, m - 1, d));
  if (utc.getUTCFullYear() !== y || utc.getUTCMonth() !== m - 1 || utc.getUTCDate() !== d) {
    return null;
  }
  return { y, m, d, weekday: utc.getUTCDay() };
}

export function formatThaiShortDateBE(isoDate, { thaiDigits = true } = {}) {
  const p = parseIsoDateParts(isoDate);
  if (!p) return '';
  const text = `${p.d} ${THAI_MONTHS_SHORT[p.m - 1]} ${p.y + 543}`;
  return thaiDigits ? toThaiDigits(text) : text;
}

export function formatThaiWeekdayDateBE(isoDate, { thaiDigits = true } = {}) {
  const p = parseIsoDateParts(isoDate);
  if (!p) return 'วันอังคาร';
  const text = `${THAI_WEEKDAYS[p.weekday]}ที่ ${p.d} ${THAI_MONTHS_SHORT[p.m - 1]} ${p.y + 543}`;
  return thaiDigits ? toThaiDigits(text) : text;
}

export function nextTuesdayIso(fromDate = new Date()) {
  const bangkokIso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(fromDate);
  const p = parseIsoDateParts(bangkokIso);
  if (!p) return bangkokIso;
  const utc = new Date(Date.UTC(p.y, p.m - 1, p.d));
  const diff = (2 - p.weekday + 7) % 7 || 7; // next upcoming Tuesday (always 1-7 days ahead)
  utc.setUTCDate(utc.getUTCDate() + diff);
  return utc.toISOString().slice(0, 10);
}

export function generateReferralRefNo(type, now = new Date()) {
  const kind = String(type || 'FIT').toUpperCase() === 'HEP' ? 'HEP' : 'FIT';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((x) => [x.type, x.value])
  );
  const yearNum = Number(parts.year);
  const monthNum = Number(parts.month);
  const fiscalYearBE = (monthNum >= 10 ? yearNum + 1 : yearNum) + 543;
  return `REF-${kind}-${fiscalYearBE}-${parts.month}${parts.day}${parts.hour}${parts.minute}`;
}

function dottedField(text, minWidthPx = 80) {
  return `<span class="dot-val" style="min-width:${minWidthPx}px;">${escapeHtml(text)}</span>`;
}

export function buildFitReferralPrintHtml(payload = {}) {
  const name = String(payload.fullname || payload.name || '-').trim();
  const ageText = payload.age !== null && payload.age !== undefined && payload.age !== ''
    ? toThaiDigits(String(payload.age))
    : '........';
  const houseText = payload.house && payload.house !== '-' ? toThaiDigits(String(payload.house)) : '........';
  const mooText = payload.moo && payload.moo !== '-' ? toThaiDigits(String(payload.moo)) : '....';
  const chronic = String(payload.chronic || '').trim() || FIT_REFERRAL_DEFAULTS.defaultChronic;
  const medications = String(payload.medications || '').trim() || FIT_REFERRAL_DEFAULTS.defaultMedications;
  const apptDateText = payload.appointmentDate
    ? formatThaiShortDateBE(payload.appointmentDate, { thaiDigits: true })
    : '................................';
  const apptTime = toThaiDigits(payload.appointmentTime || FIT_REFERRAL_DEFAULTS.appointmentTime);
  const clinicLocation = payload.clinicLocation || FIT_REFERRAL_DEFAULTS.clinicLocation;
  const registrationNote = payload.registrationNote || FIT_REFERRAL_DEFAULTS.registrationNote;
  const reason = payload.reason || FIT_REFERRAL_DEFAULTS.reason;
  const contactPhone = toThaiDigits(payload.contactPhone || FIT_REFERRAL_DEFAULTS.contactPhone);
  const refNo = String(payload.refNo || '').trim();

  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>บัตรนัด Fit Test Positive - ${escapeHtml(name)}</title>
<style>
  @page { size: A4 portrait; margin: 22mm 20mm; }
  * { box-sizing: border-box; }
  body {
    font-family: 'TH Sarabun New', 'Sarabun', 'Noto Sans Thai', sans-serif;
    color: #000;
    font-size: 18pt;
    line-height: 1.55;
    margin: 0;
    padding: 20px 28px;
    background: #fff;
  }
  .toolbar {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-bottom: 14px;
  }
  .toolbar button {
    font-family: inherit;
    font-size: 13pt;
    padding: 6px 18px;
    border: 1px solid #0f766e;
    background: #0f766e;
    color: #fff;
    border-radius: 6px;
    cursor: pointer;
    font-weight: 700;
  }
  .sheet {
    max-width: 720px;
    margin: 0 auto;
    position: relative;
  }
  .ref-no {
    text-align: right;
    font-size: 11pt;
    color: #475569;
    margin-bottom: 6px;
  }
  .title-wrap {
    text-align: center;
    margin: 12px 0 32px;
  }
  .title-main {
    font-size: 20pt;
    font-weight: 700;
    margin: 0;
  }
  .title-sub {
    font-size: 19pt;
    font-weight: 700;
    margin: 2px 0 0;
  }
  .line {
    margin: 6px 0;
  }
  .dot-val {
    display: inline-block;
    border-bottom: 1.3px dotted #000;
    padding: 0 8px 0;
    line-height: 1.2;
    text-align: center;
  }
  .dot-full {
    display: inline-block;
    border-bottom: 1.3px dotted #000;
    padding: 0 8px 0;
    min-width: 440px;
    line-height: 1.2;
  }
  .gap-md { margin-top: 26px; }
  .indent-clinic { padding-left: 78px; }
  .prep-title {
    margin-top: 28px;
    text-decoration: underline;
    font-weight: 700;
  }
  .prep-list {
    margin: 6px 0 0;
    padding-left: 34px;
    list-style: none;
  }
  .prep-list li {
    margin-bottom: 4px;
    text-indent: -18px;
    padding-left: 18px;
  }
  .footer {
    margin-top: 34px;
  }
  @media print {
    body { padding: 0; }
    .toolbar { display: none; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <button type="button" onclick="window.print()">🖨️ พิมพ์บัตรนัด (A4)</button>
  </div>
  <div class="sheet">
    ${refNo ? `<div class="ref-no">เลขที่อ้างอิง: ${escapeHtml(refNo)}</div>` : ''}
    <div class="title-wrap">
      <h1 class="title-main">บัตรนัดผู้ป่วยโครงการคัดกรองมะเร็งลำไส้ใหญ่ไส้ตรง</h1>
      <div class="title-sub">กลุ่ม Fit Test Positive อำเภอเมืองร้อยเอ็ด</div>
    </div>

    <div class="line">
      ชื่อ ${dottedField(name, 190)} อายุ ${dottedField(ageText, 52)} ปี ที่อยู่ ${dottedField(houseText, 64)} ม.${dottedField(mooText, 40)} ต.เหนือเมือง อ.เมือง จ.ร้อยเอ็ด
    </div>
    <div class="line">
      โรคประจำตัว <span class="dot-full" style="min-width:500px;">${escapeHtml(chronic)}</span>
    </div>
    <div class="line">
      ยาที่ได้รับ <span class="dot-full" style="min-width:518px;">${escapeHtml(medications)}</span>
    </div>

    <div class="line gap-md">
      วันที่นัดให้มา ${dottedField(apptDateText, 175)} เวลา ${escapeHtml(apptTime)}
    </div>
    <div class="line">
      ห้องตรวจ : ${escapeHtml(clinicLocation)}
    </div>
    <div class="line indent-clinic">
      ${escapeHtml(registrationNote)}
    </div>
    <div class="line">
      เหตุที่นัด : ${escapeHtml(reason)}
    </div>

    <div class="prep-title">การปฏิบัติตัว</div>
    <ol class="prep-list">
      <li>๑. งดน้ำและอาหารก่อนมาตรวจ ๖-๘ ชั่วโมง (ยกเว้นยาลดความดันโลหิต ยากันชัก ให้กินยาตามปกติเดิมดื่มน้ำตามเล็กน้อย)</li>
      <li>๒. นำยาโรคประจำตัวมาด้วย</li>
      <li>๓. นำบัตรประชาชนมาเพื่อยืนยันตัวตน</li>
    </ol>

    <div class="footer">
      หากมีข้อสงสัย ติดต่อสอบถาม โทร. ${escapeHtml(contactPhone)}
    </div>
  </div>
</body>
</html>`;
}

export function buildHepReferralPrintHtml(payload = {}) {
  const name = String(payload.fullname || payload.name || '-').trim();
  const houseText = payload.house && payload.house !== '-' ? toThaiDigits(String(payload.house)) : '........';
  const mooText = payload.moo && payload.moo !== '-' ? toThaiDigits(String(payload.moo)) : '....';
  const patientPhone = String(payload.patientPhone || '').trim();
  const phoneDisplay = patientPhone ? toThaiDigits(patientPhone) : '................................';
  const apptDateDisplay =
    payload.genericTuesday === true || !payload.appointmentDate
      ? 'วันอังคาร'
      : formatThaiWeekdayDateBE(payload.appointmentDate, { thaiDigits: true });
  const apptTime = toThaiDigits(payload.appointmentTime || HEP_REFERRAL_DEFAULTS.appointmentTime);
  const clinicLocation = payload.clinicLocation || HEP_REFERRAL_DEFAULTS.clinicLocation;
  const hbvPositive = Boolean(payload.hbvPositive);
  const hcvPositive = Boolean(payload.hcvPositive);
  const responsibleName = payload.responsibleName || HEP_REFERRAL_DEFAULTS.responsibleName;
  const responsiblePhone = toThaiDigits(payload.responsiblePhone || HEP_REFERRAL_DEFAULTS.responsiblePhone);
  const previousDoctor = String(payload.previousDoctor || '').trim();
  const refNo = String(payload.refNo || '').trim();

  const hbvMark = hbvPositive ? '<span class="chk-mark">✓</span>' : '<span class="chk-blank"></span>';
  const hcvMark = hcvPositive ? '<span class="chk-mark">✓</span>' : '<span class="chk-blank"></span>';

  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>ใบนัดคลินิกไวรัสตับอักเสบบี/ซี - ${escapeHtml(name)}</title>
<style>
  @page { size: A4 portrait; margin: 22mm 22mm; }
  * { box-sizing: border-box; }
  body {
    font-family: 'TH Sarabun New', 'Sarabun', 'Noto Sans Thai', sans-serif;
    color: #000;
    font-size: 18pt;
    line-height: 1.55;
    margin: 0;
    padding: 20px 30px;
    background: #fff;
  }
  .toolbar {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-bottom: 14px;
  }
  .toolbar button {
    font-family: inherit;
    font-size: 13pt;
    padding: 6px 18px;
    border: 1px solid #0f766e;
    background: #0f766e;
    color: #fff;
    border-radius: 6px;
    cursor: pointer;
    font-weight: 700;
  }
  .sheet {
    max-width: 680px;
    margin: 0 auto;
  }
  .ref-no {
    text-align: right;
    font-size: 11pt;
    color: #475569;
    margin-bottom: 4px;
  }
  .header-title {
    font-size: 20pt;
    font-weight: 700;
    margin: 0;
  }
  .header-sub {
    font-size: 18pt;
    margin: 0;
  }
  .divider {
    border: none;
    border-top: 1.5px solid #000;
    margin: 12px 0 10px;
  }
  .line { margin: 4px 0; }
  .dot-val {
    display: inline-block;
    border-bottom: 1.3px dotted #000;
    padding: 0 10px 0;
    line-height: 1.18;
    text-align: center;
  }
  .indent { padding-left: 58px; }
  .chk-row {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 4px 0;
  }
  .chk-mark {
    display: inline-block;
    width: 68px;
    text-align: center;
    border-bottom: 1.3px dotted #000;
    font-weight: 700;
    font-size: 18pt;
    line-height: 1.1;
  }
  .chk-blank {
    display: inline-block;
    width: 68px;
    border-bottom: 1.3px dotted #000;
    height: 18px;
  }
  .section-gap { margin-top: 10px; }
  .footer-note {
    margin-top: 14px;
    font-weight: 700;
  }
  @media print {
    body { padding: 0; }
    .toolbar { display: none; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <button type="button" onclick="window.print()">🖨️ พิมพ์ใบนัด (A4)</button>
  </div>
  <div class="sheet">
    ${refNo ? `<div class="ref-no">เลขที่อ้างอิง: ${escapeHtml(refNo)}</div>` : ''}
    <h1 class="header-title">ใบนัดคลินิกตรวจคัดกรองไวรัสตับอักเสบบี/ซี</h1>
    <div class="header-sub">รพ.สต.บ้านโนนสว่าง ต.เหนือเมือง อ.เมือง จ.ร้อยเอ็ด</div>
    <hr class="divider" />

    <div class="line">ชื่อ <strong>${escapeHtml(name)}</strong></div>
    <div class="line">บ้านเลขที่ ${dottedField(houseText, 78)} หมู่ที่ ${dottedField(mooText, 64)} ตำบลเหนือเมือง</div>
    <div class="line">อำเภอเมืองร้อยเอ็ด จังหวัดร้อยเอ็ด</div>
    <div class="line">โทร.${escapeHtml(phoneDisplay)}</div>

    <div class="line">นัดมา ${escapeHtml(apptDateDisplay)} เวลา ${escapeHtml(apptTime)}</div>
    <div class="line">สถานที่นัด ${escapeHtml(clinicLocation)}</div>

    <div class="line section-gap">ข้อปฏิบัติตัว</div>
    <div class="line indent">๑. ยื่นบัตรประชาชนตึกจุฬาภรณ์ชั้น ๑ ตรวจคัดกรอง</div>
    <div class="line indent">๒. จะได้ขึ้นตรวจชั้น ๒ ห้อง ๒๕๗</div>

    <div class="line section-gap">ผลตรวจ</div>
    <div class="chk-row">${hbvMark}<span>๑.เจาะปลายนิ้วคัดกรองไวรัสตับอักเสบบี ${hbvPositive ? '<strong>+</strong>' : '+'}</span></div>
    <div class="chk-row">${hcvMark}<span>๒.เจาะปลายนิ้วคัดกรองไวรัสตับอักเสบซี ${hcvPositive ? '<strong>+</strong>' : '+'}</span></div>

    <div class="line section-gap">ผู้รับผิดชอบงาน ${escapeHtml(responsibleName)}</div>
    <div class="line">โทร. ${escapeHtml(responsiblePhone)}</div>
    ${previousDoctor ? `<div class="line">เคสเดิม ${escapeHtml(previousDoctor)}</div>` : ''}

    <div class="footer-note">*** หากมีอาการผิดปกติ สามารถมาก่อนเวลานัดได้ ***</div>
  </div>
</body>
</html>`;
}

export function buildReferralCopyText(payload = {}) {
  const type = String(payload.type || 'FIT').toUpperCase() === 'HEP' ? 'HEP' : 'FIT';
  const name = String(payload.fullname || payload.name || '-').trim();
  const maskedCid = maskCidForReferralAudit(payload.cid);
  const house = payload.house && payload.house !== '-' ? payload.house : '-';
  const moo = payload.moo && payload.moo !== '-' ? payload.moo : '-';
  const refNo = String(payload.refNo || '').trim();

  if (type === 'HEP') {
    const posList = [];
    if (payload.hbvPositive) posList.push('HBV (HBsAg) Positive');
    if (payload.hcvPositive) posList.push('HCV (Anti-HCV) Positive');
    const apptDateText =
      payload.genericTuesday === true || !payload.appointmentDate
        ? 'วันอังคาร'
        : formatThaiWeekdayDateBE(payload.appointmentDate, { thaiDigits: false });
    const lines = [
      `[ใบนัดคลินิกไวรัสตับอักเสบบี/ซี — รพ.สต.บ้านโนนสว่าง]`,
      refNo ? `เลขอ้างอิง: ${refNo}` : null,
      `ชื่อ-สกุล: ${name} (CID: ${maskedCid})`,
      `ที่อยู่: บ้านเลขที่ ${house} ม.${moo} ต.เหนือเมือง อ.เมือง จ.ร้อยเอ็ด`,
      payload.patientPhone ? `โทรผู้ป่วย: ${payload.patientPhone}` : null,
      `ผลตรวจ: ${posList.length ? posList.join(' + ') : 'ผิดปกติ'}`,
      `นัดมา: ${apptDateText} เวลา ${payload.appointmentTime || '08.00-12.00 น.'}`,
      `สถานที่นัด: ${payload.clinicLocation || HEP_REFERRAL_DEFAULTS.clinicLocation} (ตึกจุฬาภรณ์ ชั้น 1 -> ชั้น 2 ห้อง 257)`,
      payload.previousDoctor ? `เคสเดิม: ${payload.previousDoctor}` : null,
      `ผู้รับผิดชอบ: ${payload.responsibleName || HEP_REFERRAL_DEFAULTS.responsibleName} (${payload.responsiblePhone || '096-6374993'})`,
    ].filter(Boolean);
    return lines.join('\n');
  }

  const apptDateText = payload.appointmentDate
    ? formatThaiShortDateBE(payload.appointmentDate, { thaiDigits: false })
    : 'ตามนัดหมาย';
  const lines = [
    `[บัตรนัด FIT Test Positive — รพ.สต.บ้านโนนสว่าง]`,
    refNo ? `เลขอ้างอิง: ${refNo}` : null,
    `ชื่อ-สกุล: ${name} อายุ ${payload.age ?? '-'} ปี (CID: ${maskedCid})`,
    `ที่อยู่: บ้านเลขที่ ${house} ม.${moo} ต.เหนือเมือง อ.เมือง จ.ร้อยเอ็ด`,
    `โรคประจำตัว: ${String(payload.chronic || '').trim() || 'ปฏิเสธ'}`,
    `ยาที่ได้รับ: ${String(payload.medications || '').trim() || 'ไม่มี'}`,
    `นัดมา: ${apptDateText} เวลา ${payload.appointmentTime || '08.30-09.00 น.'}`,
    `สถานที่: ${payload.clinicLocation || FIT_REFERRAL_DEFAULTS.clinicLocation}`,
    `เหตุที่นัด: ${payload.reason || FIT_REFERRAL_DEFAULTS.reason}`,
    `ติดต่อ: ${payload.contactPhone || '043-518200 ต่อ 7307'}`,
  ].filter(Boolean);
  return lines.join('\n');
}

export function buildReferralAuditDetails({
  type,
  refNo,
  personId,
  cid,
  appointmentDate = '',
  appointmentTime = '',
  hbvPositive = false,
  hcvPositive = false,
  hasChronic = false,
  hasMedications = false,
  previousDoctor = '',
  screenDate = '',
} = {}) {
  const safeType = String(type || 'FIT').toUpperCase() === 'HEP' ? 'HEP' : 'FIT';
  return {
    type: safeType,
    refNo: String(refNo || '').trim().slice(0, 40),
    personId: String(personId || '').trim().slice(0, 64),
    maskedCid: maskCidForReferralAudit(cid),
    screenDate: String(screenDate || '').trim().slice(0, 10),
    appointmentDate: String(appointmentDate || '').trim().slice(0, 10),
    appointmentTime: String(appointmentTime || '').trim().slice(0, 40),
    ...(safeType === 'HEP'
      ? {
          hbvPositive: Boolean(hbvPositive),
          hcvPositive: Boolean(hcvPositive),
          previousDoctor: String(previousDoctor || '').trim().slice(0, 60),
        }
      : {
          hasChronic: Boolean(hasChronic),
          hasMedications: Boolean(hasMedications),
        }),
    issuedAt: new Date().toISOString(),
  };
}
