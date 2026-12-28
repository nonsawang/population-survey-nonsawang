import {
  evaluateFullScreening2570,
  createDefaultScreening2570Form,
  inferPersonProfile,
} from './health-screening-2570.mjs';

export function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeCsvCell(val) {
  const s = String(val ?? '').replace(/"/g, '""');
  return `"${s}"`;
}

export function formatDateBE(isoDate) {
  const raw = String(isoDate ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!match) return '';
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!Number.isInteger(y) || y < 1800 || m < 1 || m > 12 || d < 1 || d > 31) return '';
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return '';
  }
  const yBE = y > 2400 ? y : y + 543;
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${yBE}`;
}

export function cleanCidDigits(val) {
  return String(val ?? '')
    .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
    .replace(/\D/g, '');
}

export function isValidThaiCid(val) {
  const cid = cleanCidDigits(val);
  if (!/^\d{13}$/.test(cid)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(cid[i]) * (13 - i);
  }
  return (11 - (sum % 11)) % 10 === Number(cid[12]);
}

function numOrNull(val) {
  if (val === '' || val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function mergeDeepForm(base, incoming) {
  if (!incoming || typeof incoming !== 'object') return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(incoming)) {
    if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      base[k] &&
      typeof base[k] === 'object' &&
      !Array.isArray(base[k])
    ) {
      out[k] = mergeDeepForm(base[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

export function detectScreeningOutliers(formData = {}, age = 40) {
  const warnings = [];
  const ageNum = Number.isFinite(Number(age)) ? Number(age) : 40;
  const s1 = formData?.s1 || {};
  const s2 = formData?.s2 || {};
  const s3 = formData?.s3 || {};

  const w = numOrNull(s1.weightKg);
  if (w !== null) {
    const outOfRange = ageNum >= 15 ? w < 20 || w > 250 : w < 2 || w > 150;
    if (outOfRange) warnings.push('น้ำหนักผิดปกติ');
  }

  const h = numOrNull(s1.heightCm);
  if (h !== null && (h < 45 || h > 230)) {
    warnings.push('ส่วนสูงผิดปกติ');
  }

  const waist = numOrNull(s1.waistCm);
  if (waist !== null && (waist < 30 || waist > 180)) {
    warnings.push('รอบเอวผิดปกติ');
  }

  const sbp1 = numOrNull(s2.sbp1);
  const dbp1 = numOrNull(s2.dbp1);
  const sbp2 = numOrNull(s2.sbp2);
  const dbp2 = numOrNull(s2.dbp2);

  if ((sbp1 !== null && (sbp1 < 60 || sbp1 > 260)) || (sbp2 !== null && (sbp2 < 60 || sbp2 > 260))) {
    warnings.push('ความดันตัวบน (SBP) ผิดปกติ');
  }
  if (
    (dbp1 !== null && (dbp1 < 30 || dbp1 > 160 || (sbp1 !== null && dbp1 >= sbp1))) ||
    (dbp2 !== null && (dbp2 < 30 || dbp2 > 160 || (sbp2 !== null && dbp2 >= sbp2)))
  ) {
    warnings.push('ความดันตัวล่าง (DBP) ผิดปกติ');
  }

  const dtx = numOrNull(s3.dtxMgDl);
  if (dtx !== null && (dtx < 30 || dtx > 600)) {
    warnings.push('ค่าน้ำตาล DTX ผิดปกติ');
  }

  return Array.from(new Set(warnings));
}

export const ALL_SCREENING_2570_HOSXP_PP_CODES = Object.freeze([
  '1B0030', '1B0031',
  '1B0210', '1B0211', '1B0280', '1B0281',
  '1B1140', '1B1141', '1B1142',
  '1B1200', '1B1201', '1B1213', '1B1220', '1B1221',
  '1B1240', '1B1241', '1B1242', '1B1243', '1B1244', '1B1245',
  '1B1250', '1B1251', '1B1252', '1B1253', '1B1254', '1B1255', '1B1256', '1B1257', '1B1258',
  '1B1260', '1B1261', '1B1270', '1B1271', '1B1280', '1B1281', '1B1282', '1B1284', '1B1285',
  '1B501', '1B502', '1B503', '1B504', '1B505', '1B506', '1B509',
  '1B51', '1B52', '1B530', '1B531', '1B532',
  '1B600', '1B601', '1B602', '1B603', '1B604', '1B610', '1B611', '1B612',
  '1K10', '1K11', '1K12',
]);

const SMOKING_SUB_CODES = new Set(['1B501', '1B502', '1B503', '1B504', '1B505', '1B506', '1B509']);

export function normalizePpCodesForHosxp(codes = []) {
  const unique = Array.from(
    new Set((Array.isArray(codes) ? codes : []).map((c) => String(c || '').trim()).filter(Boolean))
  );
  const mappedNotes = [];
  if (!unique.includes('1B50')) {
    return { hosxpCodes: unique, mappedNotes };
  }
  const hasSmokingSub = unique.some((c) => SMOKING_SUB_CODES.has(c));
  const hosxpCodes = [];
  if (hasSmokingSub) {
    for (const c of unique) {
      if (c !== '1B50') hosxpCodes.push(c);
    }
    mappedNotes.push('ตัดหัวข้อ 1B50 (ใช้รหัสย่อย HOSxP แทน)');
  } else {
    for (const c of unique) {
      const next = c === '1B50' ? '1B509' : c;
      if (!hosxpCodes.includes(next)) hosxpCodes.push(next);
    }
    mappedNotes.push('แปลง 1B50 → 1B509 (สูบบุหรี่ ไม่ระบุรายละเอียด)');
  }
  return { hosxpCodes, mappedNotes };
}

export const QUEUE_STATUS_LABELS = {
  ready: 'พร้อมคีย์ HOSxP',
  needs_review: 'ควรตรวจสอบค่า',
  needs_resync: 'แก้ไขหลังคีย์ — คีย์ซ้ำ',
  approved_for_lan: 'อนุมัติแล้ว — รอ LAN ส่ง HOSxP',
  lan_conflict: 'LAN แจ้งชน / ต้องตรวจสอบ',
  synced: 'คีย์ลง HOSxP แล้ว',
  blocked_temp_person: 'รอขึ้นทะเบียน HOSxP (P-...)',
};

export function assessScreening2570ForHosxp({ person = {}, record = {}, syncState = null, linkedHn = '' } = {}) {
  const personId = String(person.personId || person.person_id || record.personId || record.person_id || '').trim();
  const cid = cleanCidDigits(person.cid || '');
  const title = String(person.title || '').trim();
  const fname = String(person.fname || '').trim();
  const lname = String(person.lname || '').trim();
  const fullname =
    String(person.fullname || '').trim() || `${title}${fname} ${lname}`.trim() || '-';
  const birthDate = String(person.birthDate || person.birth_date || '').trim();
  const profile = inferPersonProfile({ ...person, title, fullname, birthDate });
  const age = profile.age;

  const baseForm = createDefaultScreening2570Form(
    { ...person, fullname, birthDate },
    record.screenDate || record.screen_date || ''
  );
  const rawForm = record.formData || record.form_data || {};
  const formData = mergeDeepForm(baseForm, rawForm);
  const evaluation = evaluateFullScreening2570(formData, {
    ...person,
    title,
    fullname,
    birthDate,
    age,
  });

  const recordCodes = Array.isArray(record.ppSpecialCodes || record.pp_special_codes)
    ? record.ppSpecialCodes || record.pp_special_codes
    : [];
  const rawCodes = recordCodes.length > 0 ? recordCodes : evaluation.ppSpecialCodes || [];
  const ppSpecialCodes = Array.from(
    new Set(rawCodes.map((c) => String(c || '').trim()).filter(Boolean))
  );

  const s1 = formData.s1 || {};
  const s2 = formData.s2 || {};
  const s3 = formData.s3 || {};
  const fam = formData.familyChronic || {};

  const weightKg = numOrNull(s1.weightKg);
  const heightCm = numOrNull(s1.heightCm);
  const waistCm = numOrNull(s1.waistCm);
  const sbp1 = numOrNull(s2.sbp1);
  const dbp1 = numOrNull(s2.dbp1);
  const pulse1 = numOrNull(s2.pulse1);
  const sbp2 = numOrNull(s2.sbp2);
  const dbp2 = numOrNull(s2.dbp2);
  const pulse2 = numOrNull(s2.pulse2);
  const dtxMgDl = numOrNull(s3.dtxMgDl);
  const fastingType = s3.fastingType === 'postprandial' ? 'postprandial' : 'fasting';

  const dmht = {
    weightKg,
    heightCm,
    waistCm,
    bmi: evaluation.bmi ?? record.bmi ?? null,
    sbp1,
    dbp1,
    pulse1,
    sbp2,
    dbp2,
    pulse2,
    fastingType,
    fastingLabel: fastingType === 'postprandial' ? 'หลังอาหาร' : 'งดอาหาร 6-8 ชม.',
    dtxMgDl,
    familyDm: Boolean(fam.dm),
    familyHt: Boolean(fam.ht),
    smokingLabel: evaluation.smokingInfo?.label || '-',
    alcoholLabel: evaluation.alcoholInfo?.label || '-',
  };

  const warnings = detectScreeningOutliers(formData, age);
  const cleanLinkedHn = String(linkedHn || '').trim();
  const isTempPerson = personId.startsWith('P-') && !cleanLinkedHn;
  const hasValidCid = isValidThaiCid(cid);
  const has1B = ppSpecialCodes.length > 0;
  const hasNcd35 = age >= 35 && Boolean(sbp1 || dtxMgDl || weightKg);

  const screenDate = String(record.screenDate || record.screen_date || formData.screenDate || '').trim();
  const updatedAt = record.updatedAt || record.updated_at || null;
  const { hosxpCodes: hosxpPpCodes, mappedNotes: hosxpCodeNotes } =
    normalizePpCodesForHosxp(ppSpecialCodes);

  const recMs = Date.parse(updatedAt || '');
  let queueStatus = 'ready';
  if (isTempPerson) {
    queueStatus = 'blocked_temp_person';
  } else if (syncState?.status === 'synced') {
    const syncMs = Date.parse(syncState.syncedAt || '');
    if (Number.isFinite(recMs) && Number.isFinite(syncMs) && recMs > syncMs + 2000) {
      queueStatus = 'needs_resync';
    } else {
      queueStatus = 'synced';
    }
  } else if (syncState?.status === 'approved_for_lan') {
    const approvedMs = Date.parse(syncState.approvedAt || syncState.syncedAt || '');
    if (Number.isFinite(recMs) && Number.isFinite(approvedMs) && recMs > approvedMs + 2000) {
      queueStatus = warnings.length > 0 ? 'needs_review' : 'ready';
    } else {
      queueStatus = 'approved_for_lan';
    }
  } else if (syncState?.status === 'lan_conflict') {
    const conflictMs = Date.parse(syncState.conflictAt || syncState.syncedAt || '');
    if (Number.isFinite(recMs) && Number.isFinite(conflictMs) && recMs > conflictMs + 2000) {
      queueStatus = warnings.length > 0 ? 'needs_review' : 'ready';
    } else {
      queueStatus = 'lan_conflict';
    }
  } else if (warnings.length > 0) {
    queueStatus = 'needs_review';
  }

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
    age,
    moo: String(person.moo ?? record.moo ?? '').trim(),
    house: String(person.house ?? record.house ?? '').trim(),
    vhv: String(person.vhv || '').trim() || 'ไม่ระบุ',
    chronic: person.chronic || '-',
    residencyType: String(person.residencyType ?? person.residency_type ?? ''),
    screenDate,
    updatedAt,
    recordedBy: String(record.recordedBy || record.recorded_by || '').trim(),
    recordedRole: String(record.recordedRole || record.recorded_role || '').trim(),
    overallStatus: record.overallStatus || record.overall_status || evaluation.overallStatus || 'ปกติ',
    riskCount: Number(record.riskCount ?? record.risk_count ?? evaluation.risks?.length ?? 0),
    ppSpecialCodes,
    hosxpPpCodes,
    hosxpCodeNotes,
    has1B,
    hasNcd35,
    dmht,
    warnings,
    linkedHn: cleanLinkedHn,
    queueStatus,
    syncInfo: {
      status: syncState?.status || 'pending',
      syncedAt: syncState?.syncedAt || null,
      syncedBy: syncState?.syncedBy || '',
      approvedAt: syncState?.approvedAt || null,
      approvedBy: syncState?.approvedBy || '',
      conflictAt: syncState?.conflictAt || null,
      hosxpVn: syncState?.hosxpVn || '',
      note: syncState?.note || '',
      source: syncState?.source || '',
      errorCode: syncState?.errorCode || '',
      errorMessage: syncState?.errorMessage || '',
      writtenCodes: Array.isArray(syncState?.writtenCodes) ? syncState.writtenCodes : [],
      skippedCodes: Array.isArray(syncState?.skippedCodes) ? syncState.skippedCodes : [],
      dmhtStatus: syncState?.dmhtStatus || '',
      dmhtHeadId: syncState?.dmhtHeadId ?? null,
    },
  };
}

function formatBpPair(sbp, dbp) {
  const hasSbp = sbp !== null && sbp !== undefined && sbp !== '';
  const hasDbp = dbp !== null && dbp !== undefined && dbp !== '';
  if (!hasSbp && !hasDbp) return '';
  return `${hasSbp ? sbp : '-'}/${hasDbp ? dbp : '-'}`;
}

const hasVal = (v) => v !== null && v !== undefined && v !== '';

export function buildScreening2570HosxpCsv(items = []) {
  const headers = [
    'person_id (HOSxP)',
    'เลขบัตรประชาชน 13 หลัก',
    'ชื่อ-นามสกุล',
    'อายุ (ปี)',
    'หมู่',
    'บ้านเลขที่',
    'วันที่คัดกรอง (พ.ศ.)',
    'น้ำหนัก (กก.)',
    'ส่วนสูง (ซม.)',
    'รอบเอว (ซม.)',
    'BMI',
    'ความดันครั้งที่ 1',
    'ชีพจร 1',
    'ความดันครั้งที่ 2',
    'ชีพจร 2',
    'เงื่อนไขเจาะน้ำตาล',
    'DTX (mg/dL)',
    'ประวัติครอบครัว DM/HT',
    'บุหรี่',
    'สุรา',
    'ชุดรหัส PP Special (1B...)',
    'แจ้งเตือนค่าควรตรวจ',
    'สถานะคิว HOSxP',
    'VN / หมายเหตุ HOSxP',
    'ผู้บันทึกคัดกรอง',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const item of items) {
    const cid = cleanCidDigits(item?.cid);
    const d = item?.dmht || {};
    const famNotes = [
      d.familyDm ? 'ญาติสายตรง DM' : '',
      d.familyHt ? 'ญาติสายตรง HT' : '',
    ]
      .filter(Boolean)
      .join(', ');

    const syncNote = [
      item?.syncInfo?.hosxpVn ? `VN ${item.syncInfo.hosxpVn}` : '',
      item?.syncInfo?.note || '',
    ]
      .filter(Boolean)
      .join(' • ');

    lines.push(
      [
        item?.personId || '',
        cid ? `="${cid}"` : '',
        item?.fullname || '',
        item?.age ?? '',
        item?.moo || '',
        item?.house || '',
        formatDateBE(item?.screenDate),
        d.weightKg ?? '',
        d.heightCm ?? '',
        d.waistCm ?? '',
        d.bmi ?? '',
        formatBpPair(d.sbp1 ?? null, d.dbp1 ?? null),
        d.pulse1 ?? '',
        formatBpPair(d.sbp2 ?? null, d.dbp2 ?? null),
        d.pulse2 ?? '',
        hasVal(d.dtxMgDl) ? d.fastingLabel || '' : '',
        d.dtxMgDl ?? '',
        famNotes,
        d.smokingLabel || '',
        d.alcoholLabel || '',
        (item?.ppSpecialCodes || []).join(', '),
        (item?.warnings || []).join(' | '),
        QUEUE_STATUS_LABELS[item?.queueStatus] || item?.queueStatus || '',
        syncNote,
        item?.recordedBy || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return '\uFEFF' + lines.join('\r\n');
}

export function buildScreening2570HosxpPrintHtml({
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
          const d = item?.dmht || {};
          const vitals = [
            hasVal(d.weightKg) ? `น.น.${d.weightKg}` : '',
            hasVal(d.heightCm) ? `ส.ส.${d.heightCm}` : '',
            hasVal(d.waistCm) ? `เอว ${d.waistCm}` : '',
            hasVal(d.bmi) ? `BMI ${d.bmi}` : '',
          ]
            .filter(Boolean)
            .join(' • ');
          const bpStr = [
            formatBpPair(d.sbp1 ?? null, d.dbp1 ?? null)
              ? `BP1 ${formatBpPair(d.sbp1, d.dbp1)}`
              : '',
            formatBpPair(d.sbp2 ?? null, d.dbp2 ?? null)
              ? `BP2 ${formatBpPair(d.sbp2, d.dbp2)}`
              : '',
            hasVal(d.dtxMgDl) ? `DTX ${d.dtxMgDl}` : '',
          ]
            .filter(Boolean)
            .join(' | ');
          const codesStr = (item?.ppSpecialCodes || []).join(', ') || '-';
          const warnStr = (item?.warnings || []).join(', ');
          const statusLabel = QUEUE_STATUS_LABELS[item?.queueStatus] || item?.queueStatus || '-';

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
            <td>
              ${vitals ? `${escapeHtml(vitals)}<br>` : ''}
              ${bpStr ? `<small>${escapeHtml(bpStr)}</small>` : '<small style="color:#666">-</small>'}
              ${warnStr ? `<br><small style="color:#b45309;font-weight:700">⚠ ${escapeHtml(warnStr)}</small>` : ''}
            </td>
            <td style="font-family:monospace;font-size:11px;max-width:220px;word-break:break-word">${escapeHtml(codesStr)}</td>
            <td>
              ${escapeHtml(statusLabel)}
              ${item?.syncInfo?.hosxpVn ? `<br><small>VN: ${escapeHtml(item.syncInfo.hosxpVn)}</small>` : ''}
            </td>
            <td style="min-width:130px">
              &#9744; คีย์ 1B แล้ว<br>
              &#9744; คีย์ NCDSCREEN แล้ว<br>
              <small>VN: ___________</small>
            </td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="7" style="text-align:center;color:#666">ไม่พบรายการตามตัวกรอง</td></tr>`;

  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8">
<title>ใบงานนำเข้าผลคัดกรองสุขภาพ 2570 ลง HOSxP</title>
<style>
@page { size: A4 landscape; margin: 10mm; }
body { font: 12px/1.4 sans-serif; color: #111; margin: 0; padding: 12px; }
h1 { font-size: 16px; margin: 0 0 4px 0; }
p.meta { font-size: 12px; color: #333; margin: 0 0 10px 0; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #666; padding: 5px 6px; text-align: left; vertical-align: top; }
th { background: #f3f4f6; font-weight: 700; }
tr { break-inside: avoid; }
thead { display: table-header-group; }
.no-print { margin-bottom: 10px; display: flex; gap: 8px; }
.no-print button { padding: 6px 14px; font-size: 13px; cursor: pointer; border-radius: 6px; border: 1px solid #2563eb; background: #2563eb; color: #fff; }
.no-print button.secondary { background: #fff; color: #333; border-color: #999; }
@media print { .no-print { display: none; } body { padding: 0; } }
</style>
</head>
<body>
<div class="no-print">
  <button type="button" onclick="window.print()">&#128424; สั่งพิมพ์ / บันทึกเป็น PDF</button>
  <button type="button" class="secondary" onclick="window.close()">ปิดหน้าต่าง</button>
</div>
<h1>ใบงานนำเข้าผลคัดกรองภาวะสุขภาพประจำปี 2570 ลง HOSxP (รหัส 1B &amp; DM/HT)</h1>
<p class="meta">${metaParts}</p>
<table>
  <thead>
    <tr>
      <th>ลำดับ</th>
      <th>person_id / เลขบัตร</th>
      <th>ชื่อ-สกุล / ที่อยู่ / วันที่</th>
      <th>ค่า DM / HT / สัดส่วน</th>
      <th>ชุดรหัส PP Special (1B...)</th>
      <th>สถานะคิว HOSxP</th>
      <th>ผลการคีย์เข้า HOSxP</th>
    </tr>
  </thead>
  <tbody>${rowsHtml}</tbody>
</table>
</body>
</html>`;
}
