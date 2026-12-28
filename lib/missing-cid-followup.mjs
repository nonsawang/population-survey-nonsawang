// Pure helpers for missing-CID follow-up: reason codes, leaderboard, LINE text, and A4 worksheet.

export const MISSING_CID_REASONS = Object.freeze([
  {
    code: 'newborn_pending',
    label: 'เด็กแรกเกิดรอสูติบัตร',
    badgeClass: 'bg-info-subtle text-info-emphasis border-info-subtle',
  },
  {
    code: 'foreign_no_thai_cid',
    label: 'ต่างด้าว / ไม่มีเลขบัตร 13 หลัก',
    badgeClass: 'bg-secondary-subtle text-secondary-emphasis border-secondary-subtle',
  },
  {
    code: 'moved_or_not_found',
    label: 'ย้ายออก / ไม่อยู่บ้านแล้ว',
    badgeClass: 'bg-warning-subtle text-warning-emphasis border-warning-subtle',
  },
  {
    code: 'duplicate_entry',
    label: 'คีย์ซ้ำ (แจ้งลบรวม)',
    badgeClass: 'bg-primary-subtle text-primary border-primary-subtle',
  },
  {
    code: 'refused_or_lost_card',
    label: 'ไม่สะดวกให้ / บัตรหาย',
    badgeClass: 'bg-danger-subtle text-danger border-danger-subtle',
  },
]);

export const MISSING_CID_REASON_CODES = Object.freeze(
  MISSING_CID_REASONS.map((r) => r.code)
);

export function getMissingCidReasonMeta(code) {
  const c = String(code || '').trim();
  return MISSING_CID_REASONS.find((r) => r.code === c) || null;
}

export function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatThaiShortDate(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(String(isoDate))) return 'ยังไม่ระบุ';
  const [y, m, d] = String(isoDate).slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return 'ยังไม่ระบุ';
  const months = ['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d} ${months[m] || m} ${y > 2400 ? y : y + 543}`;
}

export function buildMissingCidLeaderboard(rows = []) {
  const mooMap = new Map();
  const vhvMap = new Map();

  for (const r of Array.isArray(rows) ? rows : []) {
    const moo = String(r?.moo || '-').trim() || '-';
    const vhv = String(r?.vhv || 'ไม่ระบุ').trim() || 'ไม่ระบุ';
    const missingDob = !r?.birth_date;
    const withReason = Boolean(r?.followup_note?.reasonCode);

    if (!mooMap.has(moo)) {
      mooMap.set(moo, { moo, total: 0, missingDob: 0, withReason: 0, vhvSet: new Set() });
    }
    const mEntry = mooMap.get(moo);
    mEntry.total += 1;
    if (missingDob) mEntry.missingDob += 1;
    if (withReason) mEntry.withReason += 1;
    if (vhv !== 'ไม่ระบุ') mEntry.vhvSet.add(vhv);

    const vKey = `${moo}|${vhv}`;
    if (!vhvMap.has(vKey)) {
      vhvMap.set(vKey, { vhv, moo, total: 0, missingDob: 0, withReason: 0 });
    }
    const vEntry = vhvMap.get(vKey);
    vEntry.total += 1;
    if (missingDob) vEntry.missingDob += 1;
    if (withReason) vEntry.withReason += 1;
  }

  const collator = new Intl.Collator('th', { numeric: true });
  const byMoo = [...mooMap.values()]
    .map((m) => ({
      moo: m.moo,
      total: m.total,
      missingDob: m.missingDob,
      withReason: m.withReason,
      vhvCount: m.vhvSet.size,
    }))
    .sort((a, b) => b.total - a.total || collator.compare(a.moo, b.moo));

  const byVhv = [...vhvMap.values()].sort(
    (a, b) => b.total - a.total || collator.compare(a.moo, b.moo) || collator.compare(a.vhv, b.vhv)
  );

  return { byMoo, byVhv };
}

export function buildLineFollowupMessage({
  rows = [],
  moo = '',
  vhv = '',
  appUrl = 'https://population-survey-nonsawang.vercel.app/my-houses',
} = {}) {
  const list = Array.isArray(rows) ? rows : [];
  if (list.length === 0) {
    return 'ไม่มีรายชื่อที่รอตามเก็บเลขบัตรประชาชน 13 หลักตามเงื่อนไขที่เลือก';
  }

  const collator = new Intl.Collator('th', { numeric: true });
  const byOwner = new Map();
  for (const r of list) {
    const owner = String(r?.vhv || 'ไม่ระบุ').trim() || 'ไม่ระบุ';
    const ownerMoo = String(r?.moo || '-').trim() || '-';
    const key = `${ownerMoo}|${owner}`;
    if (!byOwner.has(key)) byOwner.set(key, { vhv: owner, moo: ownerMoo, items: [] });
    byOwner.get(key).items.push(r);
  }

  const groups = [...byOwner.values()].sort(
    (a, b) =>
      b.items.length - a.items.length ||
      collator.compare(a.moo, b.moo) ||
      collator.compare(a.vhv, b.vhv)
  );

  const scopeParts = [];
  if (moo) scopeParts.push(`หมู่ที่ ${moo}`);
  if (vhv) scopeParts.push(`อสม. ${vhv}`);
  const headerScope = scopeParts.length ? ` (${scopeParts.join(' • ')})` : '';

  const lines = [
    `📋 แจ้งติดตามเลขบัตรประชาชน 13 หลัก${headerScope}`,
    `รพ.สต.บ้านโนนสว่าง • รวม ${list.length} คน (ห้ามส่งรูปบัตรในกลุ่ม LINE)`,
    '--------------------------------',
  ];

  for (const g of groups) {
    lines.push(`\n👩‍⚕️ อสม. ${g.vhv} (หมู่ ${g.moo}) — ${g.items.length} คน`);
    const sorted = [...g.items].sort(
      (a, b) => collator.compare(String(a.house || ''), String(b.house || '')) || collator.compare(String(a.fullname || ''), String(b.fullname || ''))
    );
    sorted.forEach((p, idx) => {
      const missingText = !p.birth_date ? 'ขาดเลขบัตร+วันเกิด' : 'ขาดเลขบัตร';
      const reasonMeta = getMissingCidReasonMeta(p?.followup_note?.reasonCode);
      const reasonText = reasonMeta ? ` [${reasonMeta.label}]` : '';
      lines.push(
        `${idx + 1}. บ้าน ${p.house || '-'} — ${p.fullname || p.person_id} (${missingText})${reasonText}`
      );
    });
  }

  lines.push('\n--------------------------------');
  lines.push(`📲 กรอกเลขบัตรได้โดยตรงที่หน้า "บ้านของฉัน": ${appUrl}`);
  lines.push('(หมายเหตุ: หากเป็นเด็กแรกเกิดรอสูติบัตร/ต่างด้าว/ย้ายออก สามารถเลือกแจ้งสถานะในเว็บได้เลย)');

  // Defensive guarantee: never emit any raw 13-digit sequence
  return lines.join('\n').replace(/\b\d{13}\b/g, '[ปกปิดเลขบัตร]');
}

export function buildMissingCidA4PrintHtml({
  rows = [],
  moo = '',
  vhv = '',
  generatedAt = new Date(),
} = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const collator = new Intl.Collator('th', { numeric: true });
  const byOwner = new Map();
  for (const r of list) {
    const owner = String(r?.vhv || 'ไม่ระบุ').trim() || 'ไม่ระบุ';
    const ownerMoo = String(r?.moo || '-').trim() || '-';
    const key = `${ownerMoo}|${owner}`;
    if (!byOwner.has(key)) byOwner.set(key, { vhv: owner, moo: ownerMoo, items: [] });
    byOwner.get(key).items.push(r);
  }

  const groups = [...byOwner.values()].sort(
    (a, b) => collator.compare(a.moo, b.moo) || collator.compare(a.vhv, b.vhv)
  );
  const stampText = new Date(generatedAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' });
  const digitBoxes = Array.from({ length: 13 }, (_, i) =>
    `<span class="dbox${i === 0 || i === 4 || i === 9 || i === 11 ? ' gap-r' : ''}"></span>`
  ).join('');

  const pagesHtml = groups
    .map((g, gi) => {
      const sorted = [...g.items].sort(
        (a, b) =>
          collator.compare(String(a.house || ''), String(b.house || '')) ||
          collator.compare(String(a.fullname || ''), String(b.fullname || ''))
      );
      const rowsHtml = sorted
        .map((p, idx) => {
          const dobText = p.birth_date ? formatThaiShortDate(p.birth_date) : 'ขาดวันเกิด';
          const reasonMeta = getMissingCidReasonMeta(p?.followup_note?.reasonCode);
          return `<tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td style="text-align:center;font-weight:bold;">${escapeHtml(p.house || '-')}</td>
            <td>
              <strong>${escapeHtml(p.fullname || p.person_id)}</strong>
              <div class="sub">${escapeHtml(p.relation || '')}${reasonMeta ? ` • ${escapeHtml(reasonMeta.label)}` : ''}</div>
            </td>
            <td style="text-align:center;">${escapeHtml(dobText)}</td>
            <td style="text-align:center;"><div class="dbox-row">${digitBoxes}</div></td>
            <td class="reason-cell">
              ☐ รอสูติบัตร &nbsp; ☐ ไม่มีบัตร<br/>
              ☐ ย้ายออก &nbsp; ☐ คีย์ซ้ำ
            </td>
          </tr>`;
        })
        .join('');

      return `<section class="page${gi < groups.length - 1 ? ' page-break' : ''}">
        <div class="hdr">
          <div>
            <h1>ใบงานติดตามเก็บเลขบัตรประชาชน 13 หลัก (สำหรับ อสม.)</h1>
            <div class="meta">รพ.สต.บ้านโนนสว่าง • หมู่ที่ <strong>${escapeHtml(g.moo)}</strong> • อสม.ผู้รับผิดชอบ: <strong>${escapeHtml(g.vhv)}</strong> • จำนวน <strong>${sorted.length}</strong> คน</div>
          </div>
          <div class="meta" style="text-align:right;">พิมพ์เมื่อ: ${escapeHtml(stampText)}${moo ? `<br/>กรองหมู่: ${escapeHtml(moo)}` : ''}${vhv ? `<br/>กรอง อสม.: ${escapeHtml(vhv)}` : ''}</div>
        </div>
        <div class="note">⚠️ กรุณานำเลขบัตรมากรอกในระบบเว็บหน้า <strong>"บ้านของฉัน" (/my-houses)</strong> หรือส่งใบงานนี้คืนเจ้าหน้าที่ — <strong>ไม่ควรถ่ายรูปบัตรประชาชนส่งในกลุ่ม LINE</strong></div>
        <table>
          <thead>
            <tr>
              <th style="width:32px;">ที่</th>
              <th style="width:58px;">บ้านเลขที่</th>
              <th>ชื่อ–นามสกุล / หมายเหตุ</th>
              <th style="width:82px;">วันเกิด</th>
              <th style="width:215px;">เลขบัตรประชาชน 13 หลัก (กรอกให้ครบ)</th>
              <th style="width:128px;">หากตามไม่ได้ ติ๊กเหตุผล</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <div class="sign">
          <div>ลงชื่อ .................................................... (อสม. ${escapeHtml(g.vhv)})</div>
          <div>วันที่ส่งคืน ........../........../..........</div>
        </div>
      </section>`;
    })
    .join('');

  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>ใบงานตามเลขบัตร 13 หลัก (แยก อสม.)</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  body { font-family: 'Sarabun', 'TH Sarabun New', sans-serif; color: #0f172a; font-size: 13px; margin: 12px; }
  .toolbar { text-align: right; margin-bottom: 10px; }
  .page-break { page-break-after: always; }
  .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 6px; margin-bottom: 8px; gap: 12px; }
  h1 { font-size: 17px; margin: 0 0 2px; }
  .meta { font-size: 12px; color: #334155; }
  .note { background: #fef3c7; border: 1px solid #f59e0b; padding: 5px 10px; border-radius: 6px; font-size: 11.5px; margin-bottom: 8px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #64748b; padding: 5px 6px; vertical-align: middle; }
  th { background: #f1f5f9; font-size: 11.5px; }
  .sub { font-size: 10.5px; color: #475569; }
  .dbox-row { display: inline-flex; align-items: center; }
  .dbox { display: inline-block; width: 13px; height: 19px; border: 1px solid #334155; margin-right: 1px; background: #fff; }
  .dbox.gap-r { margin-right: 4px; }
  .reason-cell { font-size: 10.5px; line-height: 1.5; white-space: nowrap; }
  .sign { margin-top: 18px; display: flex; justify-content: space-between; font-size: 12.5px; }
  @media print { .toolbar { display: none; } body { margin: 0; } }
</style>
</head>
<body>
  <div class="toolbar">
    <button onclick="window.print()" style="padding:7px 16px;font-weight:bold;cursor:pointer;">🖨️ พิมพ์ใบงาน (${groups.length} หน้า / แยกตาม อสม.)</button>
  </div>
  ${pagesHtml || '<p style="text-align:center;">ไม่พบรายการที่ต้องตามเลขบัตร</p>'}
</body>
</html>`;
}
