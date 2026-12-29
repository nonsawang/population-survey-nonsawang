import { inferPersonProfile } from './health-screening-2570.mjs';
import {
  cleanCidDigits,
  isValidThaiCid,
  formatDateBE,
  escapeHtml,
  escapeCsvCell,
} from './screening-2570-hosxp.mjs';

export const HEP_HOSXP_MAPPING = Object.freeze({
  diagnosis: 'Z115',
  pttype: 'PP',
  hbv: Object.freeze({
    labCode: 10215,
    labName: '07HBsAg Rapid test',
    feeCode: '3905559',
    billCode: '36318',
    price: 50,
    ppPositive: '1B0100',
    ppNegative: '1B0101',
  }),
  hcv: Object.freeze({
    labCode: 10216,
    labName: '07HCV Rapid test',
    feeCode: '3905560',
    billCode: '351425',
    price: 50,
    ppPositive: '1B0110',
    ppNegative: '1B0111',
  }),
});

export const HEP_QUEUE_STATUS_LABELS = Object.freeze({
  ready: 'พร้อมนำเข้า HOSxP',
  needs_split: 'รอระบุแยกผล HBV/HCV',
  needs_resync: 'แก้ไขหลังคีย์ — ตรวจสอบซ้ำ',
  approved_for_lan: 'อนุมัติแล้ว — รอ LAN ส่ง HOSxP',
  lan_conflict: 'LAN แจ้งชน / ต้องตรวจสอบ',
  synced: 'คีย์ลง HOSxP แล้ว',
  blocked_temp_person: 'รอขึ้นทะเบียน HOSxP (P-...)',
});

export function normalizeVirusResult(val) {
  const s = String(val ?? '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'negative' || s === 'neg' || s === 'ปกติ' || s === 'ลบ' || s === 'ไม่พบเชื้อ') {
    return 'negative';
  }
  if (s === 'positive' || s === 'pos' || s === 'ผิดปกติ' || s === 'บวก' || s === 'พบเชื้อ') {
    return 'positive';
  }
  return '';
}

export function deriveCombinedHepSummary(hbvResult, hcvResult) {
  const hbv = normalizeVirusResult(hbvResult);
  const hcv = normalizeVirusResult(hcvResult);
  if (hbv === 'positive' || hcv === 'positive') return 'ผิดปกติ';
  if (hbv === 'negative' || hcv === 'negative') return 'ปกติ';
  return '';
}

export function buildHepHosxpCodes({ hbvResult = '', hcvResult = '' } = {}) {
  const hbv = normalizeVirusResult(hbvResult);
  const hcv = normalizeVirusResult(hcvResult);

  const labCodes = [];
  const labResults = {};
  const feeCodes = [];
  const ppCodes = [];
  let estimatedPrice = 0;

  if (hbv) {
    labCodes.push(HEP_HOSXP_MAPPING.hbv.labCode);
    labResults[HEP_HOSXP_MAPPING.hbv.labCode] = hbv === 'positive' ? 'Positive' : 'Negative';
    feeCodes.push(HEP_HOSXP_MAPPING.hbv.feeCode);
    ppCodes.push(
      hbv === 'positive' ? HEP_HOSXP_MAPPING.hbv.ppPositive : HEP_HOSXP_MAPPING.hbv.ppNegative
    );
    estimatedPrice += HEP_HOSXP_MAPPING.hbv.price;
  }

  if (hcv) {
    labCodes.push(HEP_HOSXP_MAPPING.hcv.labCode);
    labResults[HEP_HOSXP_MAPPING.hcv.labCode] = hcv === 'positive' ? 'Positive' : 'Negative';
    feeCodes.push(HEP_HOSXP_MAPPING.hcv.feeCode);
    ppCodes.push(
      hcv === 'positive' ? HEP_HOSXP_MAPPING.hcv.ppPositive : HEP_HOSXP_MAPPING.hcv.ppNegative
    );
    estimatedPrice += HEP_HOSXP_MAPPING.hcv.price;
  }

  const testedScope =
    hbv && hcv ? 'both' : hbv ? 'hbv_only' : hcv ? 'hcv_only' : 'legacy';

  const testedLabel =
    testedScope === 'both'
      ? 'ตรวจคู่ HBV + HCV'
      : testedScope === 'hbv_only'
      ? 'ตรวจเฉพาะ HBV'
      : testedScope === 'hcv_only'
      ? 'ตรวจเฉพาะ HCV'
      : 'ยังไม่แยก B/C';

  return {
    diagnosis: HEP_HOSXP_MAPPING.diagnosis,
    pttype: HEP_HOSXP_MAPPING.pttype,
    labCodes,
    labResults,
    feeCodes,
    ppCodes,
    estimatedPrice,
    testedScope,
    testedLabel,
    hasPositive: hbv === 'positive' || hcv === 'positive',
  };
}

function chooseSplitSource(detailRecord, annualS4Record) {
  const detHbv = normalizeVirusResult(detailRecord?.hbvResult);
  const detHcv = normalizeVirusResult(detailRecord?.hcvResult);
  const detHas = Boolean(detHbv || detHcv);

  const s4Hbv = normalizeVirusResult(annualS4Record?.hbvResult);
  const s4Hcv = normalizeVirusResult(annualS4Record?.hcvResult ?? annualS4Record?.hbcResult);
  const s4Has = Boolean(s4Hbv || s4Hcv);

  if (detHas && s4Has) {
    const detDate = String(detailRecord?.screenDate || '').trim();
    const s4Date = String(annualS4Record?.screenDate || '').trim();
    if (s4Date && (!detDate || s4Date > detDate)) {
      return {
        source: 'screening_2570',
        hbvResult: s4Hbv,
        hcvResult: s4Hcv,
        rec: annualS4Record,
      };
    }
    if (detDate > s4Date) {
      return {
        source: 'hep_tab',
        hbvResult: detHbv,
        hcvResult: detHcv,
        rec: detailRecord,
      };
    }
    const detMs = Date.parse(detailRecord?.updatedAt || '');
    const s4Ms = Date.parse(annualS4Record?.updatedAt || '');
    if (Number.isFinite(s4Ms) && (!Number.isFinite(detMs) || s4Ms > detMs)) {
      return {
        source: 'screening_2570',
        hbvResult: s4Hbv,
        hcvResult: s4Hcv,
        rec: annualS4Record,
      };
    }
    return {
      source: 'hep_tab',
      hbvResult: detHbv,
      hcvResult: detHcv,
      rec: detailRecord,
    };
  }

  if (detHas) {
    return { source: 'hep_tab', hbvResult: detHbv, hcvResult: detHcv, rec: detailRecord };
  }
  if (s4Has) {
    return { source: 'screening_2570', hbvResult: s4Hbv, hcvResult: s4Hcv, rec: annualS4Record };
  }
  return { source: 'legacy_combined', hbvResult: '', hcvResult: '', rec: null };
}

export function parseHepCloseIntentRow(row) {
  const pid = String(row?.target_id || '').trim();
  if (!pid || !row?.details) return null;
  let parsed = row.details;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  return {
    personId: pid,
    intentId: String(parsed.intentId || parsed.id || '').trim(),
    state: String(parsed.state || 'pending').trim(),
    vn: String(parsed.vn || '').trim(),
    awaitingVn: Boolean(parsed.awaitingVn && !String(parsed.vn || '').trim()),
    screenDate: String(parsed.screenDate || '').trim(),
    cardCid: String(parsed.cardCid || '').trim(),
    actorId: String(parsed.actorId || row.user_id || '').trim(),
    closureId: parsed.closureId || null,
    authenCode: String(parsed.authenCode || '').trim(),
    seq: parsed.seq ? String(parsed.seq).trim() : '',
    totalAmount: Number(parsed.totalAmount ?? parsed.expectedAmount ?? 0),
    requestedAt: parsed.requestedAt || row.created_at || null,
    updatedAt: parsed.updatedAt || row.created_at || null,
  };
}

export function assessHepScreeningForHosxp({
  person = {},
  detailRecord = null,
  annualS4Record = null,
  syncState = null,
  closeState = null,
  linkedHn = '',
} = {}) {
  const personId = String(person.personId || person.person_id || '').trim();
  const cid = cleanCidDigits(person.cid || '');
  const title = String(person.title || '').trim();
  const fname = String(person.fname || '').trim();
  const lname = String(person.lname || '').trim();
  const fullname =
    String(person.fullname || '').trim() || `${title}${fname} ${lname}`.trim() || '-';
  const birthDate = String(person.birthDate || person.birth_date || '').trim();
  const profile = inferPersonProfile({ ...person, title, fullname, birthDate });

  const chosen = chooseSplitSource(detailRecord, annualS4Record);
  const legacyRaw = String(person.hep_screen ?? person.hepScreen ?? '').trim();
  const legacyResult = ['ปกติ', 'ผิดปกติ'].includes(legacyRaw) ? legacyRaw : '';
  const legacyDate = String(person.hep_date ?? person.hepDate ?? '').trim();

  const hbvResult = chosen.hbvResult;
  const hcvResult = chosen.hcvResult;
  const source = chosen.source;
  const sourceLabel =
    source === 'hep_tab'
      ? 'หน้าคัดกรอง HBV/HCV'
      : source === 'screening_2570'
      ? 'ฟอร์ม 2570 (ข้อ 4)'
      : 'ข้อมูลเดิม (ยังไม่แยก B/C)';

  const screenDate =
    String(chosen.rec?.screenDate || '').trim() || legacyDate || '';
  const updatedAt =
    chosen.rec?.updatedAt || person.updated_at || person.updatedAt || null;
  const servicePlaceTypeId = Number(chosen.rec?.servicePlaceTypeId) === 1 ? 1 : 2;
  const recordedBy = String(chosen.rec?.recordedBy || '').trim();
  const note = String(chosen.rec?.note || '').trim();

  const hosxp = buildHepHosxpCodes({ hbvResult, hcvResult });
  const combinedResult =
    hbvResult || hcvResult ? deriveCombinedHepSummary(hbvResult, hcvResult) : legacyResult;
  const hasPositive = hosxp.hasPositive || legacyResult === 'ผิดปกติ';

  const cleanLinkedHn = String(linkedHn || '').trim();
  const isTempPerson = personId.startsWith('P-') && !cleanLinkedHn;
  const hasValidCid = isValidThaiCid(cid);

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
      queueStatus = !hbvResult && !hcvResult ? 'needs_split' : 'ready';
    } else {
      queueStatus = 'approved_for_lan';
    }
  } else if (syncState?.status === 'lan_conflict') {
    const conflictMs = Date.parse(syncState.conflictAt || syncState.syncedAt || '');
    if (Number.isFinite(recMs) && Number.isFinite(conflictMs) && recMs > conflictMs + 2000) {
      queueStatus = !hbvResult && !hcvResult ? 'needs_split' : 'ready';
    } else {
      queueStatus = 'lan_conflict';
    }
  } else if (!hbvResult && !hcvResult) {
    queueStatus = 'needs_split';
  }

  const hosxpVn = String(syncState?.hosxpVn || '').trim();
  const matchingClose =
    closeState && (!hosxpVn || !closeState.vn || closeState.vn === hosxpVn)
      ? closeState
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
    bornBefore2535: profile.bornBefore2535,
    moo: String(person.moo || '').trim(),
    house: String(person.house || '').trim(),
    vhv: String(person.vhv || '').trim() || 'ไม่ระบุ',
    screenDate,
    updatedAt,
    source,
    sourceLabel,
    hbvResult,
    hcvResult,
    legacyResult,
    combinedResult,
    hasPositive,
    needsSplit: !hbvResult && !hcvResult,
    linkedHn: cleanLinkedHn,
    servicePlaceTypeId,
    recordedBy,
    note,
    hosxp,
    queueStatus,
    syncInfo: {
      status: syncState?.status || 'pending',
      syncedAt: syncState?.syncedAt || null,
      syncedBy: syncState?.syncedBy || '',
      approvedAt: syncState?.approvedAt || null,
      approvedBy: syncState?.approvedBy || '',
      conflictAt: syncState?.conflictAt || null,
      hosxpVn,
      note: syncState?.note || '',
      source: syncState?.source || '',
      errorCode: syncState?.errorCode || '',
      errorMessage: syncState?.errorMessage || '',
      writtenViruses: Array.isArray(syncState?.writtenViruses) ? syncState.writtenViruses : [],
      skippedViruses: Array.isArray(syncState?.skippedViruses) ? syncState.skippedViruses : [],
    },
    closeInfo: matchingClose
      ? {
          intentId: matchingClose.intentId || '',
          state: matchingClose.state || 'pending',
          vn: matchingClose.vn || hosxpVn,
          awaitingVn: Boolean(matchingClose.awaitingVn && !(matchingClose.vn || hosxpVn)),
          authenCode: matchingClose.authenCode || '',
          seq: matchingClose.seq || '',
          totalAmount: Number(matchingClose.totalAmount || 0),
          requestedAt: matchingClose.requestedAt || null,
          updatedAt: matchingClose.updatedAt || null,
        }
      : null,
  };
}

function virusLabelTh(val) {
  if (val === 'positive') return 'ผลบวก (Positive)';
  if (val === 'negative') return 'ผลลบ (Negative)';
  return 'ไม่ได้ตรวจ';
}

export function buildHepHosxpCsv(items = []) {
  const headers = [
    'person_id (HOSxP)',
    'เลขบัตรประชาชน 13 หลัก',
    'ชื่อ-นามสกุล',
    'อายุ (ปี)',
    'เกิดก่อน 2535',
    'หมู่',
    'บ้านเลขที่',
    'วันที่คัดกรอง (พ.ศ.)',
    'แหล่งข้อมูล',
    'ผล HBV (HBsAg)',
    'ผล HCV (Anti-HCV)',
    'รหัส Lab (10215/10216)',
    'รหัสค่าบริการ (3905559/3905560)',
    'รหัส PP Special (1B...)',
    'ราคาค่าบริการ (บาท)',
    'สถานที่บริการ (1=ใน/2=นอก)',
    'การติดตามผลบวก (Viral Load)',
    'สถานะคิว HOSxP',
    'VN / หมายเหตุ HOSxP',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const item of items) {
    const cid = cleanCidDigits(item?.cid);
    const followUp = item?.hasPositive ? 'ต้องนัด/ส่งต่อตรวจยืนยัน Viral Load' : '-';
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
        item?.bornBefore2535 ? 'ใช่' : 'ไม่ใช่',
        item?.moo || '',
        item?.house || '',
        formatDateBE(item?.screenDate),
        item?.sourceLabel || '',
        virusLabelTh(item?.hbvResult),
        virusLabelTh(item?.hcvResult),
        (item?.hosxp?.labCodes || []).join(', '),
        (item?.hosxp?.feeCodes || []).join(', '),
        (item?.hosxp?.ppCodes || []).join(', '),
        item?.hosxp?.estimatedPrice ?? 0,
        item?.servicePlaceTypeId === 1 ? '1 (ในสถานบริการ)' : '2 (นอกสถานบริการ)',
        followUp,
        HEP_QUEUE_STATUS_LABELS[item?.queueStatus] || item?.queueStatus || '',
        syncNote,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return '\uFEFF' + lines.join('\r\n');
}

export function buildHepHosxpPrintHtml({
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
          const hbvTxt =
            item?.hbvResult === 'positive'
              ? '<strong style="color:#b91c1c">HBV: บวก (+)</strong>'
              : item?.hbvResult === 'negative'
              ? 'HBV: ลบ (-)'
              : '<span style="color:#666">HBV: -</span>';
          const hcvTxt =
            item?.hcvResult === 'positive'
              ? '<strong style="color:#b91c1c">HCV: บวก (+)</strong>'
              : item?.hcvResult === 'negative'
              ? 'HCV: ลบ (-)'
              : '<span style="color:#666">HCV: -</span>';

          const codesStr =
            item?.hosxp?.ppCodes?.length > 0
              ? `Dx: ${HEP_HOSXP_MAPPING.diagnosis} | Lab: ${item.hosxp.labCodes.join(', ')} | PP: ${item.hosxp.ppCodes.join(', ')} (${item.hosxp.estimatedPrice} บ.)`
              : 'รอระบุแยก B/C';
          const statusLabel =
            HEP_QUEUE_STATUS_LABELS[item?.queueStatus] || item?.queueStatus || '-';
          const followUp = item?.hasPositive
            ? '<br><small style="color:#b91c1c;font-weight:700">⚠ ผลบวก: ตามตรวจยืนยัน Viral Load</small>'
            : '';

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
              ${hbvTxt}<br>${hcvTxt}
              ${followUp}
            </td>
            <td style="font-family:monospace;font-size:11px;max-width:250px;word-break:break-word">${escapeHtml(codesStr)}</td>
            <td>
              ${escapeHtml(statusLabel)}
              ${item?.syncInfo?.hosxpVn ? `<br><small>VN: ${escapeHtml(item.syncInfo.hosxpVn)}</small>` : ''}
            </td>
            <td style="min-width:130px">
              &#9744; คีย์ Lab แล้ว<br>
              &#9744; คีย์ 1B / ปิดสิทธิ์แล้ว<br>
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
<title>ใบงานนำเข้าผลคัดกรอง HBV/HCV ลง HOSxP</title>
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
.no-print button { padding: 6px 14px; font-size: 13px; cursor: pointer; border-radius: 6px; border: 1px solid #0891b2; background: #0891b2; color: #fff; }
.no-print button.secondary { background: #fff; color: #333; border-color: #999; }
@media print { .no-print { display: none; } body { padding: 0; } }
</style>
</head>
<body>
<div class="no-print">
  <button type="button" onclick="window.print()">&#128424; สั่งพิมพ์ / บันทึกเป็น PDF</button>
  <button type="button" class="secondary" onclick="window.close()">ปิดหน้าต่าง</button>
</div>
<h1>ใบงานนำเข้าผลคัดกรองไวรัสตับอักเสบ B / C ลง HOSxP (Lab 10215/10216 &amp; รหัส 1B010x/1B011x)</h1>
<p class="meta">${metaParts}</p>
<table>
  <thead>
    <tr>
      <th>ลำดับ</th>
      <th>person_id / เลขบัตร</th>
      <th>ชื่อ-สกุล / ที่อยู่ / วันที่</th>
      <th>ผลแยก HBV / HCV</th>
      <th>ชุดรหัส HOSxP (Z115 / Lab / ค่าบริการ / 1B)</th>
      <th>สถานะคิว HOSxP</th>
      <th>ผลการคีย์เข้า HOSxP</th>
    </tr>
  </thead>
  <tbody>${rowsHtml}</tbody>
</table>
</body>
</html>`;
}
