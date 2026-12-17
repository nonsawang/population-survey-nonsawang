import { inferPersonProfile } from './health-screening-2570.mjs';
import {
  cleanCidDigits,
  isValidThaiCid,
  formatDateBE,
  escapeHtml,
  escapeCsvCell,
} from './screening-2570-hosxp.mjs';

export const FIT_HOSXP_MAPPING = Object.freeze({
  diagnosis: 'Z121',
  pttype: 'PP',
  labCode: 10214,
  labName: 'FIT Test (FOBT)',
  feeCode: '3905544',
  billCode: '31209',
  price: 60,
  ppNegative: '1B0060',
  ppPositive: '1B0061',
});

export const FIT_QUEUE_STATUS_LABELS = Object.freeze({
  pending_review: 'รออนุมัติ / เตรียมส่ง',
  approved_only: 'อนุมัติแล้ว — รอเตรียมส่ง LAN',
  queued_for_lan: 'เตรียมแล้ว — รอ LAN นำเข้า',
  imported: 'นำเข้า HOSxP แล้ว',
  blocked_temp_person: 'รอขึ้นทะเบียน HOSxP (P-...)',
  invalid_cid: 'เลขบัตร 13 หลักไม่ถูกต้อง',
  legacy_no_history: 'ผลเดิม (ไม่มีประวัติส่ง LAN)',
});

export function normalizeFitResult(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'ปกติ' || s === 'negative' || s === 'neg' || s === 'ลบ') return 'ปกติ';
  if (s === 'ผิดปกติ' || s === 'positive' || s === 'pos' || s === 'บวก') return 'ผิดปกติ';
  return '';
}

export function buildFitHosxpCodes(result = '') {
  const norm = normalizeFitResult(result);
  const labResult = norm === 'ปกติ' ? 'Negative' : norm === 'ผิดปกติ' ? 'Positive' : '';
  const ppCode =
    labResult === 'Negative'
      ? FIT_HOSXP_MAPPING.ppNegative
      : labResult === 'Positive'
      ? FIT_HOSXP_MAPPING.ppPositive
      : '';

  return {
    diagnosis: FIT_HOSXP_MAPPING.diagnosis,
    pttype: FIT_HOSXP_MAPPING.pttype,
    labCode: FIT_HOSXP_MAPPING.labCode,
    feeCode: FIT_HOSXP_MAPPING.feeCode,
    labResult,
    ppCode,
    estimatedPrice: labResult ? FIT_HOSXP_MAPPING.price : 0,
    hasPositive: labResult === 'Positive',
  };
}

export function assessFitScreeningForHosxp({
  person = {},
  historyRow = null,
  reviewRow = null,
  prepRow = null,
  importRow = null,
  closeIntentRow = null,
  submissionRow = null,
} = {}) {
  const personId = String(person.personId || person.person_id || historyRow?.person_id || '').trim();
  const cid = cleanCidDigits(person.cid || '');
  const title = String(person.title || '').trim();
  const fname = String(person.fname || '').trim();
  const lname = String(person.lname || '').trim();
  const fullname =
    String(person.fullname || '').trim() || `${title}${fname} ${lname}`.trim() || '-';
  const birthDate = String(person.birthDate || person.birth_date || '').trim();
  const profile = inferPersonProfile({ ...person, title, fullname, birthDate });

  const screenResult = normalizeFitResult(
    historyRow?.result || person.fobt_screen || person.fobtScreen || ''
  );
  const screenDate = String(
    historyRow?.screen_date || prepRow?.screen_date || person.fobt_date || person.fobtDate || ''
  )
    .trim()
    .slice(0, 10);

  const isTempPerson = personId.startsWith('P-');
  const hasValidCid = isValidThaiCid(cid);

  let queueStatus = 'pending_review';
  if (isTempPerson) {
    queueStatus = 'blocked_temp_person';
  } else if (!hasValidCid) {
    queueStatus = 'invalid_cid';
  } else if (importRow?.import_status === 'imported' && importRow?.vn) {
    queueStatus = 'imported';
  } else if (prepRow?.id) {
    queueStatus = 'queued_for_lan';
  } else if (reviewRow?.history_id) {
    queueStatus = 'approved_only';
  } else if (!historyRow?.id) {
    queueStatus = 'legacy_no_history';
  }

  const hosxp = buildFitHosxpCodes(screenResult);
  const vn = String(importRow?.vn || closeIntentRow?.vn || submissionRow?.visit_number || '').trim();
  const authenCode = String(submissionRow?.authen_code || '').trim();
  const closeState =
    submissionRow?.state === 'confirmed'
      ? closeIntentRow?.state === 'written'
        ? 'written'
        : 'confirmed'
      : String(closeIntentRow?.state || submissionRow?.state || '').trim();

  const isClosedRights =
    closeIntentRow?.state === 'written' ||
    submissionRow?.state === 'confirmed' ||
    importRow?.claim_checks?.auth === true;
  const hasInvoice = importRow?.claim_checks?.invoice === true;

  const closeInfo =
    closeIntentRow || submissionRow
      ? {
          id: closeIntentRow?.id || '',
          state: closeState,
          vn,
          authenCode,
          seq: submissionRow?.seq ? String(submissionRow.seq) : '',
          updatedAt: submissionRow?.updated_at || closeIntentRow?.requested_at || null,
        }
      : null;

  return {
    personId,
    cid: cid || String(person.cid || '').trim() || '-',
    hasValidCid,
    isTempPerson,
    title,
    fname,
    lname,
    fullname,
    birthDate,
    age: profile.age,
    moo: String(person.moo || '').trim(),
    house: String(person.house || '').trim(),
    vhv: String(person.vhv || '').trim() || 'ไม่ระบุ',
    historyId: historyRow?.id || '',
    source: historyRow?.source || (historyRow ? 'app' : 'legacy'),
    recordedAt: historyRow?.recorded_at || null,
    approvedAt: reviewRow?.approved_at || null,
    preparedAt: prepRow?.prepared_at || null,
    screenResult,
    screenDate,
    hasPositive: hosxp.hasPositive,
    hosxp,
    queueStatus,
    vn,
    labOrderNumber: importRow?.lab_order_number || null,
    importedAt: importRow?.imported_at || null,
    claimStatus: importRow?.claim_status || '',
    claimChecks: importRow?.claim_checks || null,
    closeInfo,
    isClosedRights,
    hasInvoice,
  };
}

function safeCsvCell(val) {
  const str = String(val ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return escapeCsvCell(neutralized);
}

export function buildFitHosxpCsv(items = []) {
  const headers = [
    'person_id (HOSxP)',
    'เลขบัตรประชาชน 13 หลัก',
    'ชื่อ-นามสกุล',
    'อายุ (ปี)',
    'หมู่',
    'บ้านเลขที่',
    'วันที่คัดกรอง (พ.ศ.)',
    'ผล FIT Test',
    'Lab Result',
    'รหัส Lab / ค่าบริการ / ราคา',
    'รหัส PP Special (1B...)',
    'สถานะคิว HOSxP',
    'VN HOSxP',
    'ใบแล็บ',
    'สถานะปิดสิทธิ์ สปสช.',
    'Authen Code',
    'การเงิน (Invoice)',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const item of items) {
    const cid = cleanCidDigits(item?.cid);
    lines.push(
      [
        safeCsvCell(item?.personId || ''),
        escapeCsvCell(cid ? `="${cid}"` : ''),
        safeCsvCell(item?.fullname || ''),
        safeCsvCell(item?.age ?? ''),
        safeCsvCell(item?.moo || ''),
        safeCsvCell(item?.house || ''),
        safeCsvCell(formatDateBE(item?.screenDate)),
        safeCsvCell(item?.screenResult || ''),
        safeCsvCell(item?.hosxp?.labResult || ''),
        safeCsvCell(
          item?.hosxp?.labResult
            ? `${item.hosxp.labCode} / ${item.hosxp.feeCode} (${item.hosxp.estimatedPrice} บ.)`
            : ''
        ),
        safeCsvCell(item?.hosxp?.ppCode || ''),
        safeCsvCell(FIT_QUEUE_STATUS_LABELS[item?.queueStatus] || item?.queueStatus || ''),
        safeCsvCell(item?.vn || ''),
        safeCsvCell(item?.labOrderNumber ?? ''),
        safeCsvCell(
          item?.isClosedRights ? 'ปิดสิทธิ์แล้ว' : item?.closeInfo?.state || 'ยังไม่ปิดสิทธิ์'
        ),
        safeCsvCell(item?.closeInfo?.authenCode || ''),
        safeCsvCell(item?.hasInvoice ? 'ออกใบแจ้งหนี้แล้ว' : 'ยังไม่ปิดการเงิน'),
      ].join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n');
}

export function buildFitHosxpPrintHtml({
  items = [],
  moo = '',
  filterLabel = '',
  generatedAt = new Date(),
} = {}) {
  const dateLabel =
    generatedAt instanceof Date && !Number.isNaN(generatedAt.getTime())
      ? generatedAt.toLocaleDateString('th-TH', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        })
      : String(generatedAt || '');

  const metaParts = [
    moo ? `หมู่ที่ ${moo}` : 'ทุกหมู่บ้าน',
    filterLabel || 'ทุกรายการ',
    `ทั้งหมด ${items.length} คน`,
    `พิมพ์เมื่อ ${dateLabel}`,
  ]
    .map(escapeHtml)
    .join(' • ');

  const rowsHtml = items.length
    ? items
        .map((item, idx) => {
          const resHtml =
            item?.hasPositive
              ? '<strong style="color:#b91c1c">ผิดปกติ (Positive)</strong><br><small style="color:#b91c1c;font-weight:700">⚠ นัดส่องกล้องยืนยัน</small>'
              : item?.screenResult === 'ปกติ'
              ? 'ปกติ (Negative)'
              : '-';
          const codesStr = item?.hosxp?.ppCode
            ? `Dx: ${FIT_HOSXP_MAPPING.diagnosis} | Lab: ${FIT_HOSXP_MAPPING.labCode} | PP: ${item.hosxp.ppCode} (${FIT_HOSXP_MAPPING.price} บ.)`
            : '-';
          const statusLabel =
            FIT_QUEUE_STATUS_LABELS[item?.queueStatus] || item?.queueStatus || '-';
          const rightStr = item?.isClosedRights
            ? `ปิดสิทธิ์แล้ว${item?.closeInfo?.authenCode ? ` (${item.closeInfo.authenCode})` : ''}`
            : 'รอปิดสิทธิ์';

          return `<tr>
            <td style="text-align:center">${idx + 1}</td>
            <td>
              <strong>${escapeHtml(item?.personId || '')}</strong><br>
              <span style="font-family:monospace">${escapeHtml(item?.cid || '-')}</span>
            </td>
            <td>
              <strong>${escapeHtml(item?.fullname || '-')}</strong> (${escapeHtml(item?.age ?? '-')} ปี)<br>
              <small>บ้าน ${escapeHtml(item?.house || '-')} ม.${escapeHtml(item?.moo || '-')} • ตรวจ ${escapeHtml(formatDateBE(item?.screenDate) || '-')}</small>
            </td>
            <td>${resHtml}</td>
            <td style="font-family:monospace;font-size:11px;max-width:230px;word-break:break-word">${escapeHtml(codesStr)}</td>
            <td>
              ${escapeHtml(statusLabel)}
              ${item?.vn ? `<br><small>VN: ${escapeHtml(item.vn)}</small>` : ''}
              <br><small>${escapeHtml(rightStr)}</small>
            </td>
            <td style="min-width:120px">
              &#9744; นำเข้า HOSxP แล้ว<br>
              &#9744; ปิดสิทธิ์ / การเงินแล้ว<br>
              <small>VN: ___________</small>
            </td>
          </tr>`;
        })
        .join('')
    : '<tr><td colspan="7" style="text-align:center;padding:20px;color:#666">ไม่มีรายการตามเงื่อนไขที่เลือก</td></tr>';

  return `<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="utf-8">
<title>ใบงานคัดกรอง FIT Test เข้า HOSxP</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  body { font-family: 'Sarabun', 'TH SarabunPSK', sans-serif; font-size: 13px; color: #111; margin: 0; }
  h1 { font-size: 17px; margin: 0 0 4px; }
  .meta { font-size: 12px; color: #444; margin-bottom: 10px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 7px; vertical-align: top; text-align: left; }
  th { background: #fff7ed; font-weight: 700; font-size: 12px; }
  .noprint { margin-bottom: 12px; }
  @media print { .noprint { display: none; } }
</style>
</head>
<body>
  <div class="noprint">
    <button onclick="window.print()" style="padding:8px 16px;font-size:14px;cursor:pointer;">🖨️ พิมพ์ใบงาน A4</button>
  </div>
  <h1>ใบงานตรวจสอบและส่งออกคัดกรองมะเร็งลำไส้ใหญ่ (FIT Test → HOSxP)</h1>
  <div class="meta">${metaParts}</div>
  <table>
    <thead>
      <tr>
        <th style="width:30px;text-align:center">ที่</th>
        <th style="width:125px">person_id / CID</th>
        <th>ผู้รับบริการ / ที่อยู่ / วันตรวจ</th>
        <th style="width:115px">ผล FIT Test</th>
        <th>ชุดรหัส HOSxP</th>
        <th style="width:140px">สถานะคิว &amp; ปิดสิทธิ์</th>
        <th>เช็กงาน</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`;
}
