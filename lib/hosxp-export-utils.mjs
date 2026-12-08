const collator = new Intl.Collator('th', { numeric: true });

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

export function formatHosxpBirthDateBE(isoDate) {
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

function computeAgeYears(isoDate, now = new Date()) {
  const raw = String(isoDate ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!match) return '-';
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!y || !m || !d) return '-';
  let age = now.getFullYear() - y;
  const monDiff = now.getMonth() + 1 - m;
  if (monDiff < 0 || (monDiff === 0 && now.getDate() < d)) age -= 1;
  return age < 0 || age > 150 ? '-' : age;
}

function sortHousesNatural(list = []) {
  return [...list].sort(
    (a, b) =>
      collator.compare(String(a?.moo || ''), String(b?.moo || '')) ||
      collator.compare(String(a?.house || ''), String(b?.house || ''))
  );
}

function sortPeopleNatural(list = []) {
  return [...list].sort(
    (a, b) =>
      collator.compare(String(a?.moo || ''), String(b?.moo || '')) ||
      collator.compare(String(a?.house || ''), String(b?.house || '')) ||
      collator.compare(String(a?.fname || ''), String(b?.fname || ''))
  );
}

function formatCoord(val) {
  const n = Number(val);
  return Number.isFinite(n) && n !== 0 ? n.toFixed(7) : '';
}

export function buildHosxpWorksheetCsv({ newHouses = [], readyPeople = [] } = {}) {
  const headers = [
    'ประเภทใบงาน',
    'หมู่ที่',
    'บ้านเลขที่',
    'สถานะบ้านใน HOSxP',
    'คำนำหน้า',
    'ชื่อ',
    'นามสกุล',
    'เลขบัตรประชาชน 13 หลัก',
    'วันเกิด (พ.ศ. วว/ดด/ปปปป)',
    'อายุ (ปี)',
    'สถานะในบ้าน',
    'Type อยู่อาศัย',
    'โรคประจำตัว',
    'ละติจูด (Latitude)',
    'ลองจิจูด (Longitude)',
    'อสม.ผู้รับผิดชอบ',
    'หมายเหตุ / สมาชิกในบ้าน',
    'ตรวจงาน HOSxP',
  ];

  const sortedHouses = sortHousesNatural(newHouses);
  const sortedPeople = sortPeopleNatural(readyPeople);

  const houseGpsByKey = new Map();
  for (const h of sortedHouses) {
    const k = `${String(h?.moo || '').trim()}|${String(h?.house || '').trim()}`;
    const lat = Number(h?.latitude);
    const lng = Number(h?.longitude);
    if (h?.has_gps && Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
      houseGpsByKey.set(k, { latitude: lat, longitude: lng });
    }
  }

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const h of sortedHouses) {
    const members = Array.isArray(h?.members) ? h.members : [];
    const memberSummary = members
      .map((m) => `${m.fullname || ''} (${m.cid || 'ยังไม่ระบุเลขบัตร'})`.trim())
      .join(' | ');
    const latStr = h?.has_gps ? formatCoord(h.latitude) : '';
    const lngStr = h?.has_gps ? formatCoord(h.longitude) : '';

    lines.push(
      [
        'เปิดบ้านใหม่ใน HOSxP',
        h?.moo || '',
        h?.house || '',
        'ยังไม่มีเลขบ้านใน HOSxP (ต้องเปิดทะเบียนบ้านก่อน)',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        latStr,
        lngStr,
        h?.vhv || '',
        `สมาชิก ${members.length} คน: ${memberSummary}`,
        '[ ] เปิดบ้านใน HOSxP แล้ว',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  for (const r of sortedPeople) {
    const cid = String(r?.cid || '').trim();
    const houseKey = `${String(r?.moo || '').trim()}|${String(r?.house || '').trim()}`;
    const fallbackGps = houseGpsByKey.get(houseKey);
    const latStr = formatCoord(r?.latitude) || (fallbackGps ? formatCoord(fallbackGps.latitude) : '');
    const lngStr = formatCoord(r?.longitude) || (fallbackGps ? formatCoord(fallbackGps.longitude) : '');

    lines.push(
      [
        'ขึ้นทะเบียนบุคคลเข้า HOSxP',
        r?.moo || '',
        r?.house || '',
        r?.house_in_hosxp ? 'มีเลขบ้านใน HOSxP แล้ว' : 'บ้านใหม่ (เปิดบ้านใน HOSxP ก่อน)',
        r?.title || '',
        r?.fname || '',
        r?.lname || '',
        cid ? `="${cid}"` : '',
        formatHosxpBirthDateBE(r?.birth_date),
        computeAgeYears(r?.birth_date),
        r?.relation || 'ผู้อาศัย',
        `Type ${r?.residency_type || '3'}`,
        r?.chronic || '-',
        latStr,
        lngStr,
        r?.vhv || '',
        `รหัสสำรวจ ${r?.person_id || '-'}`,
        '[ ] คีย์เข้า HOSxP แล้ว',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return '\uFEFF' + lines.join('\r\n');
}

export function buildHosxpWorksheetPrintHtml({
  newHouses = [],
  readyPeople = [],
  moo = '',
  vhv = '',
  generatedAt = new Date(),
} = {}) {
  const sortedHouses = sortHousesNatural(newHouses);
  const sortedPeople = sortPeopleNatural(readyPeople);
  const tempGpsCount = sortedHouses.filter((h) => h?.has_gps).length;
  const dateLabel =
    generatedAt instanceof Date && !Number.isNaN(generatedAt.getTime())
      ? generatedAt.toLocaleDateString('th-TH', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        })
      : String(generatedAt || '');

  const filterSummary = [
    moo ? `หมู่ที่ ${moo}` : 'ทุกหมู่บ้าน',
    vhv ? `อสม. ${vhv}` : 'อสม. ทุกคน',
    `บ้านใหม่ ${sortedHouses.length} หลัง (มีพิกัดชั่วคราว ${tempGpsCount} หลัง)`,
    `พร้อมขึ้นทะเบียนบุคคล ${sortedPeople.length} คน`,
    `พิมพ์เมื่อ ${dateLabel}`,
  ]
    .map(escapeHtml)
    .join(' • ');

  const houseRowsHtml = sortedHouses.length
    ? sortedHouses
        .map((h, idx) => {
          const members = Array.isArray(h?.members) ? h.members : [];
          const memberList = members
            .map(
              (m) =>
                `${escapeHtml(m.fullname || '-')} (${escapeHtml(m.relation || '-')}) ${
                  m.cid ? escapeHtml(m.cid) : '<em>ขาดเลขบัตร</em>'
                }`
            )
            .join('<br>');
          const latStr = h?.has_gps ? escapeHtml(formatCoord(h.latitude)) : '-';
          const lngStr = h?.has_gps ? escapeHtml(formatCoord(h.longitude)) : '-';
          return `<tr>
            <td style="text-align:center">${idx + 1}</td>
            <td style="text-align:center">${escapeHtml(h?.moo || '')}</td>
            <td><strong>${escapeHtml(h?.house || '')}</strong></td>
            <td>${escapeHtml(h?.vhv || '')}</td>
            <td style="text-align:center">${members.length} (พร้อม ${Number(h?.ready_members || 0)})</td>
            <td>${memberList || '-'}</td>
            <td style="font-family:monospace">${latStr}</td>
            <td style="font-family:monospace">${lngStr}</td>
            <td style="min-width:120px">&#9744; สร้างบ้านแล้ว<br><small>house_id: ___________</small></td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="9" style="text-align:center;color:#666">ไม่มีบ้านใหม่ค้างเปิดทะเบียนบ้าน</td></tr>`;

  const peopleRowsHtml = sortedPeople.length
    ? sortedPeople
        .map((r, idx) => {
          const cid = String(r?.cid || '').trim();
          const beBirth = formatHosxpBirthDateBE(r?.birth_date);
          const houseStatus = r?.house_in_hosxp ? 'มีบ้านแล้ว' : 'เปิดบ้านใหม่ก่อน';
          const fullname =
            r?.fullname || `${r?.title || ''}${r?.fname || ''} ${r?.lname || ''}`.trim();
          return `<tr>
            <td style="text-align:center">${idx + 1}</td>
            <td style="text-align:center">ม.${escapeHtml(r?.moo || '')} / ${escapeHtml(r?.house || '')}<br><small>${escapeHtml(houseStatus)}</small></td>
            <td><strong>${escapeHtml(fullname)}</strong><br><small>${escapeHtml(r?.person_id || '')}</small></td>
            <td style="font-family:monospace;font-weight:700">${escapeHtml(cid || '-')}</td>
            <td style="text-align:center">${escapeHtml(beBirth || '-')} (${escapeHtml(computeAgeYears(r?.birth_date))} ปี)</td>
            <td>${escapeHtml(r?.relation || '-')}<br><small>Type ${escapeHtml(r?.residency_type || '3')}</small></td>
            <td>${escapeHtml(r?.chronic || '-')}</td>
            <td>${escapeHtml(r?.vhv || '-')}</td>
            <td style="min-width:95px">&#9744; คีย์แล้ว</td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="9" style="text-align:center;color:#666">ไม่มีรายชื่อพร้อมขึ้นทะเบียน</td></tr>`;

  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8">
<title>ใบงานขึ้นทะเบียนบ้านใหม่และประชากรเข้า HOSxP</title>
<style>
@page { size: A4 landscape; margin: 10mm; }
body { font: 12px/1.4 sans-serif; color: #111; margin: 0; padding: 12px; }
h1 { font-size: 16px; margin: 0 0 4px 0; }
h2 { font-size: 13px; margin: 14px 0 6px 0; padding: 4px 8px; background: #eef2ff; border-left: 4px solid #1d4ed8; }
p.meta { font-size: 12px; color: #333; margin: 0 0 10px 0; }
table { border-collapse: collapse; width: 100%; margin-bottom: 12px; }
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
<h1>ใบงานขึ้นทะเบียนบ้านใหม่และประชากรเข้า HOSxP (รพ.สต.บ้านโนนสว่าง)</h1>
<p class="meta">${filterSummary}</p>

<h2>ส่วนที่ 1: บ้านใหม่ที่ต้องเปิดทะเบียนบ้านใน HOSxP (${sortedHouses.length} หลัง)</h2>
<table>
  <thead>
    <tr>
      <th>ลำดับ</th>
      <th>หมู่</th>
      <th>บ้านเลขที่</th>
      <th>อสม.ผู้รับผิดชอบ</th>
      <th>จำนวนสมาชิก</th>
      <th>รายชื่อสมาชิกในบ้าน (เลขบัตร 13 หลัก)</th>
      <th>ละติจูด (Lat)</th>
      <th>ลองจิจูด (Lng)</th>
      <th>ผลการเปิดบ้าน HOSxP</th>
    </tr>
  </thead>
  <tbody>${houseRowsHtml}</tbody>
</table>

<h2>ส่วนที่ 2: รายชื่อบุคคลที่พร้อมขึ้นทะเบียนเข้า HOSxP (${sortedPeople.length} คน)</h2>
<table>
  <thead>
    <tr>
      <th>ลำดับ</th>
      <th>หมู่ / บ้านเลขที่</th>
      <th>คำนำหน้า ชื่อ-สกุล</th>
      <th>เลขบัตร 13 หลัก</th>
      <th>วันเกิด (พ.ศ.) / อายุ</th>
      <th>สถานะในบ้าน / Type</th>
      <th>โรคประจำตัว</th>
      <th>อสม.ผู้รับผิดชอบ</th>
      <th>ผลคีย์เข้า HOSxP</th>
    </tr>
  </thead>
  <tbody>${peopleRowsHtml}</tbody>
</table>
</body>
</html>`;
}
