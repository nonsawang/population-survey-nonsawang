// Survey VHV notification engine: 3-level LINE messages, per-VHV A4 print with QR SVG,
// client-side HTML5 Canvas PNG progress infographic, and announcement normalizer.

import { summarizeSurvey, summarizeStaffSurvey } from './survey-work.js';
import { buildQrSvg } from './qr-svg.mjs';

export const DEFAULT_MY_HOUSES_URL =
  'https://population-survey-nonsawang.vercel.app/my-houses';

const thCollator = new Intl.Collator('th', { numeric: true });

function stripRawCid(text) {
  return String(text || '').replace(/\b\d{13}\b/g, '[ปกปิดเลขบัตร]');
}

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pct(complete, total) {
  const t = Number(total || 0);
  if (t <= 0) return 0;
  return Math.round((Number(complete || 0) / t) * 100);
}

export function bangkokTodayIso() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function normalizeSurveyAnnouncement(input = {}) {
  const raw = input && typeof input === 'object' ? input : {};
  const active = Boolean(raw.active);
  const title = String(raw.title || '').trim().slice(0, 120);
  const message = String(raw.message || '').trim().slice(0, 400);
  const numTarget = Math.round(Number(raw.targetPct));
  const targetPct =
    Number.isFinite(numTarget) && numTarget >= 1 && numTarget <= 100 ? numTarget : 80;
  const rawDeadline = String(raw.deadlineDate || '').trim().slice(0, 10);
  const deadlineDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDeadline) ? rawDeadline : '';
  return {
    active,
    title,
    message,
    targetPct,
    deadlineDate,
    updatedBy: String(raw.updatedBy || '').trim().slice(0, 80),
    updatedAt: raw.updatedAt ? String(raw.updatedAt) : null,
  };
}

export function computeDaysRemaining(deadlineDate, todayIso = bangkokTodayIso()) {
  const dStr = String(deadlineDate || '').trim().slice(0, 10);
  const tStr = String(todayIso || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dStr) || !/^\d{4}-\d{2}-\d{2}$/.test(tStr)) {
    return null;
  }
  const dMs = Date.parse(`${dStr}T00:00:00Z`);
  const tMs = Date.parse(`${tStr}T00:00:00Z`);
  if (!Number.isFinite(dMs) || !Number.isFinite(tMs)) return null;
  return Math.round((dMs - tMs) / 86400000);
}

export function formatThaiDate(isoDate) {
  const s = String(isoDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  const months = ['', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d} ${months[m] || m} ${y > 2400 ? y : y + 543}`;
}

function buildAnnouncementLineHeader(announcement) {
  if (!announcement?.active) return [];
  const out = [];
  if (announcement.title) out.push(`📢 ${announcement.title}`);
  if (announcement.deadlineDate) {
    out.push(`🎯 เป้าหมาย ${announcement.targetPct}% • ภายใน ${formatThaiDate(announcement.deadlineDate)}`);
  }
  if (announcement.message) out.push(announcement.message);
  return out;
}

export function buildSurveyLineOverviewMessage({
  staffSummary,
  announcement = null,
  appUrl = DEFAULT_MY_HOUSES_URL,
} = {}) {
  const villages = Array.isArray(staffSummary?.villages) ? staffSummary.villages : [];
  const totalHouses = villages.reduce((s, v) => s + Number(v.houses || 0), 0);
  const totalComplete = villages.reduce((s, v) => s + Number(v.complete || 0), 0);
  const totalPartial = villages.reduce((s, v) => s + Number(v.partial || 0), 0);
  const totalIncomplete = villages.reduce((s, v) => s + Number(v.incomplete || 0), 0);
  const overallPct = pct(totalComplete, totalHouses);

  const byPct = [...villages].sort(
    (a, b) => pct(b.complete, b.houses) - pct(a.complete, a.houses) || b.complete - a.complete
  );
  const top3 = byPct.slice(0, 3);
  const needPush = [...villages].filter((v) => v.incomplete > 0).sort((a, b) => b.incomplete - a.incomplete).slice(0, 5);

  const lines = [
    '📊 สรุปความก้าวหน้าการสำรวจประชากร รพ.สต.บ้านโนนสว่าง',
    `ภาพรวมทั้งหมด: สำรวจครบ ${totalComplete.toLocaleString('th-TH')} / ${totalHouses.toLocaleString('th-TH')} หลัง (${overallPct}%)`,
    `คงค้าง ${totalIncomplete.toLocaleString('th-TH')} หลัง (สำรวจบางส่วน/เกือบครบ ${totalPartial.toLocaleString('th-TH')} หลัง)`,
    ...buildAnnouncementLineHeader(announcement),
    '--------------------------------',
  ];

  if (top3.length > 0) {
    lines.push('🏅 หมู่บ้านนำหน้า:');
    top3.forEach((v, idx) => {
      lines.push(`${idx + 1}. หมู่ ${v.moo || '-'} — ${pct(v.complete, v.houses)}% (${v.complete}/${v.houses} หลัง)`);
    });
  }

  if (needPush.length > 0) {
    lines.push('\n📌 หมู่ที่ยังค้างมาก (ขอแรงช่วยเร่งติดตาม):');
    needPush.forEach((v) => {
      lines.push(`• หมู่ ${v.moo || '-'} เหลือ ${v.incomplete} หลัง (บางส่วน ${v.partial} • ยังไม่เริ่ม ${v.notStarted})`);
    });
  }

  lines.push('\n--------------------------------');
  lines.push(`📲 อสม. เข้าตรวจบ้านค้างและบันทึกผลได้ที่: ${appUrl}`);
  return stripRawCid(lines.join('\n'));
}

export function buildSurveyLineVillageMessage({
  staffSummary,
  moo,
  announcement = null,
  appUrl = DEFAULT_MY_HOUSES_URL,
} = {}) {
  const mStr = String(moo || '').trim();
  const vRow = (staffSummary?.villages || []).find((v) => String(v.moo) === mStr);
  const owners = (staffSummary?.owners || []).filter((o) => String(o.moo) === mStr);
  const doneOwners = owners.filter((o) => o.owner !== 'ไม่ระบุ' && o.pendingPeople === 0);
  const pendingOwners = owners
    .filter((o) => o.pendingPeople > 0)
    .sort((a, b) => b.incomplete - a.incomplete || b.pendingPeople - a.pendingPeople);

  const lines = [
    `🏘️ สรุปงานสำรวจประชากร หมู่ที่ ${mStr || '-'}`,
    vRow
      ? `ความก้าวหน้า: ครบ ${vRow.complete} / ${vRow.houses} หลัง (${pct(vRow.complete, vRow.houses)}%) • เหลือ ${vRow.incomplete} หลัง`
      : 'ไม่พบข้อมูลสรุปหมู่บ้าน',
    ...buildAnnouncementLineHeader(announcement),
    '--------------------------------',
  ];

  if (doneOwners.length > 0) {
    lines.push(`👏 ชื่นชม อสม. ที่สำรวจครบแล้ว (${doneOwners.length} คน):`);
    lines.push(doneOwners.slice(0, 10).map((o) => o.owner).join(', '));
  }

  if (pendingOwners.length > 0) {
    lines.push(`\n📋 อสม. ที่ยังมีงานค้าง (${pendingOwners.length} คน):`);
    pendingOwners.forEach((o, idx) => {
      const name = o.owner === 'ไม่ระบุ' ? 'ยังไม่ระบุ อสม.' : o.owner;
      lines.push(
        `${idx + 1}. ${name} — เหลือ ${o.incomplete} หลัง (บางส่วน ${o.partial} • ยังไม่เริ่ม ${o.notStarted})`
      );
    });
  } else {
    lines.push('\n✅ สำรวจครบทุกหลังในหมู่นี้แล้ว ขอบคุณ อสม. ทุกท่านครับ!');
  }

  lines.push('\n--------------------------------');
  lines.push(`📲 เข้าหน้า "บ้านของฉัน" เพื่อกดสำรวจ: ${appUrl}`);
  return stripRawCid(lines.join('\n'));
}

export function buildSurveyLineVhvMessage({
  ownerRow,
  rows = [],
  appUrl = DEFAULT_MY_HOUSES_URL,
} = {}) {
  const moo = String(ownerRow?.moo || '').trim();
  const owner = String(ownerRow?.owner || '').trim();
  const { houses } = summarizeSurvey(rows, moo, owner, 'pending');
  const partialHouses = houses
    .filter((h) => h.house && h.house !== '-' && h.status === 'partial')
    .sort((a, b) => thCollator.compare(String(a.house), String(b.house)));
  const notStartedHouses = houses
    .filter((h) => h.house && h.house !== '-' && h.status === 'notStarted')
    .sort((a, b) => thCollator.compare(String(a.house), String(b.house)));

  const ownerLabel = !owner || owner === 'ไม่ระบุ' ? 'ยังไม่ระบุ อสม.' : `อสม. ${owner}`;
  const lines = [
    `🙏 แจ้งงานสำรวจบ้านคงค้าง — ${ownerLabel} (หมู่ ${moo || '-'})`,
    `สรุป: เหลือ ${partialHouses.length + notStartedHouses.length} หลัง (เกือบครบ ${partialHouses.length} • ยังไม่เริ่ม ${notStartedHouses.length})`,
  ];

  if (partialHouses.length > 0) {
    lines.push('\n🎯 สำรวจบางส่วน (เกือบครบ — ปิดงานไวได้เลย):');
    partialHouses.slice(0, 25).forEach((h) => {
      lines.push(`• บ้าน ${h.house} (ค้าง ${h.pending}/${h.total} คน)`);
    });
    if (partialHouses.length > 25) lines.push(`... และอีก ${partialHouses.length - 25} หลัง`);
  }

  if (notStartedHouses.length > 0) {
    lines.push('\n📋 ยังไม่เริ่มสำรวจ:');
    lines.push(
      `บ้านเลขที่: ${notStartedHouses
        .slice(0, 40)
        .map((h) => h.house)
        .join(', ')}${notStartedHouses.length > 40 ? ` ... (+${notStartedHouses.length - 40} หลัง)` : ''}`
    );
  }

  lines.push(`\n📲 เปิดหน้า "บ้านของฉัน" เพื่อบันทึกผล: ${appUrl}`);
  return stripRawCid(lines.join('\n'));
}

export function buildSurveyLinePartialQuickWinMessage({
  rows = [],
  moo = '',
  vhv = '',
  appUrl = DEFAULT_MY_HOUSES_URL,
} = {}) {
  const { houses } = summarizeSurvey(rows, moo, vhv, 'partial');
  const valid = houses.filter((h) => h.house && h.house !== '-');
  if (valid.length === 0) {
    return 'ไม่มีบ้านที่อยู่ในสถานะ "สำรวจบางส่วน" ตามเงื่อนไขที่เลือกครับ';
  }

  const byOwner = new Map();
  for (const h of valid) {
    const owner = (h.owners && h.owners[0]) || 'ไม่ระบุ';
    const key = `${h.moo}|${owner}`;
    if (!byOwner.has(key)) byOwner.set(key, { moo: h.moo, owner, items: [] });
    byOwner.get(key).items.push(h);
  }
  const groups = [...byOwner.values()].sort(
    (a, b) => b.items.length - a.items.length || thCollator.compare(a.moo, b.moo) || thCollator.compare(a.owner, b.owner)
  );

  const scope = moo ? `หมู่ที่ ${moo}${vhv ? ` • ${vhv}` : ''}` : 'ทุกหมู่';
  const lines = [
    `🎯 เก็บตกงานสำรวจ "บ้านเกือบครบ" (${scope})`,
    `รวม ${valid.length} หลัง — ช่วยปิดคนคงค้างอีกนิดเดียวก็ครบ 100% ครับ`,
    '--------------------------------',
  ];

  groups.slice(0, 30).forEach((g) => {
    const housesText = g.items
      .sort((a, b) => thCollator.compare(String(a.house), String(b.house)))
      .slice(0, 12)
      .map((h) => `${h.house}(ค้าง${h.pending})`)
      .join(', ');
    const more = g.items.length > 12 ? ` +${g.items.length - 12}` : '';
    lines.push(`• ${g.owner} ม.${g.moo} [${g.items.length} หลัง]: บ้าน ${housesText}${more}`);
  });
  if (groups.length > 30) lines.push(`... และ อสม. อีก ${groups.length - 30} คน`);

  lines.push('\n--------------------------------');
  lines.push(`📲 กดเปิดบ้านค้างได้เลยที่: ${appUrl}`);
  return stripRawCid(lines.join('\n'));
}

export function buildSurveyFieldWorkPerVhvHtml({
  rows = [],
  moo = '',
  vhv = '',
  pinnedSet = new Set(),
  appUrl = DEFAULT_MY_HOUSES_URL,
  generatedAt = new Date(),
} = {}) {
  const { houses } = summarizeSurvey(rows, moo, vhv, 'all');
  const targets = houses.filter((h) => {
    if (!h.house || h.house === '-') return false;
    const pinned = pinnedSet && typeof pinnedSet.has === 'function' ? pinnedSet.has(h.key) : false;
    return h.pending > 0 || !pinned;
  });

  const byOwner = new Map();
  for (const h of targets) {
    const owner = (h.owners && h.owners[0]) || 'ไม่ระบุ';
    const key = `${h.moo}|${owner}`;
    if (!byOwner.has(key)) byOwner.set(key, { moo: h.moo, owner, items: [] });
    byOwner.get(key).items.push(h);
  }

  const groups = [...byOwner.values()].sort(
    (a, b) => thCollator.compare(a.moo, b.moo) || thCollator.compare(a.owner, b.owner)
  );
  const qrSvg = buildQrSvg(appUrl, { size: 78, margin: 2 });
  const dateLabel = new Date(generatedAt).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok' });

  const pagesHtml = groups
    .map((g, idx) => {
      const sorted = [...g.items].sort((a, b) => {
        const rank = (h) => (h.status === 'partial' ? 0 : h.status === 'notStarted' ? 1 : 2);
        return rank(a) - rank(b) || thCollator.compare(String(a.house), String(b.house));
      });
      const partialCnt = sorted.filter((h) => h.status === 'partial').length;
      const notStartCnt = sorted.filter((h) => h.status === 'notStarted').length;
      const bodyRows = sorted
        .map((h, i) => {
          const pinned = pinnedSet && typeof pinnedSet.has === 'function' ? pinnedSet.has(h.key) : false;
          const statusLabel =
            h.status === 'partial'
              ? `เกือบครบ (ค้าง ${h.pending}/${h.total} คน)`
              : h.status === 'notStarted'
              ? `ยังไม่เริ่ม (${h.total} คน)`
              : 'สำรวจครบแล้ว';
          return `<tr>
            <td style="text-align:center;">${i + 1}</td>
            <td style="text-align:center;font-weight:bold;">${escapeHtml(h.house)}</td>
            <td>${escapeHtml(statusLabel)}</td>
            <td style="text-align:center;">${pinned ? 'มีพิกัด ✓' : 'ต้องปักหมุด'}</td>
            <td></td>
          </tr>`;
        })
        .join('');

      return `<section class="page${idx < groups.length - 1 ? ' page-break' : ''}">
        <div class="hdr">
          <div>
            <h1>ใบงานติดตามสำรวจประชากร (สำหรับ อสม.)</h1>
            <div class="meta">รพ.สต.บ้านโนนสว่าง • หมู่ที่ <strong>${escapeHtml(g.moo || '-')}</strong> • อสม. <strong>${escapeHtml(g.owner)}</strong></div>
            <div class="meta">รวม <strong>${sorted.length}</strong> หลัง (เกือบครบ ${partialCnt} • ยังไม่เริ่ม ${notStartCnt}) • วันที่พิมพ์ ${escapeHtml(dateLabel)}</div>
          </div>
          <div class="qr-box">
            ${qrSvg}
            <div class="qr-cap">สแกนเข้า /my-houses</div>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th style="width:34px;">ที่</th>
              <th style="width:74px;">บ้านเลขที่</th>
              <th style="width:170px;">สถานะงานสำรวจ</th>
              <th style="width:92px;">พิกัด GPS</th>
              <th>วันที่ลงพื้นที่ / บันทึกผล</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
        </table>
        <div class="sign">
          <div>ลงชื่อ .................................................... (อสม. ${escapeHtml(g.owner)})</div>
          <div>วันที่ส่งคืน ........../........../..........</div>
        </div>
      </section>`;
    })
    .join('');

  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>ใบงานสำรวจแยกตาม อสม. (พร้อม QR Code)</title>
<style>
  @page { size: A4 portrait; margin: 12mm; }
  body { font-family: 'Sarabun', 'TH Sarabun New', sans-serif; color: #0f172a; font-size: 13px; margin: 12px; }
  .toolbar { text-align: right; margin-bottom: 10px; }
  .page-break { page-break-after: always; }
  .hdr { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 10px; gap: 12px; }
  h1 { font-size: 17px; margin: 0 0 4px; }
  .meta { font-size: 12.5px; color: #334155; }
  .qr-box { text-align: center; flex-shrink: 0; }
  .qr-cap { font-size: 10px; color: #475569; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #64748b; padding: 5px 6px; vertical-align: middle; }
  th { background: #f1f5f9; }
  .sign { margin-top: 18px; display: flex; justify-content: space-between; font-size: 12.5px; }
  @media print { .toolbar { display: none; } body { margin: 0; } }
</style>
</head>
<body>
  <div class="toolbar">
    <button onclick="window.print()" style="padding:7px 16px;font-weight:bold;cursor:pointer;">🖨️ พิมพ์ใบงาน (${groups.length} หน้า / แยกตาม อสม.)</button>
  </div>
  ${pagesHtml || '<p style="text-align:center;">ไม่พบรายการบ้านที่ต้องติดตาม</p>'}
</body>
</html>`;
}

export function renderSurveyProgressPngDataUrl({
  staffSummary,
  moo = '',
  announcement = null,
  generatedAt = new Date(),
} = {}) {
  if (typeof document === 'undefined') {
    throw new Error('CANVAS_NOT_AVAILABLE');
  }
  const mStr = String(moo || '').trim();
  const isVillageMode = Boolean(mStr);

  const items = isVillageMode
    ? (staffSummary?.owners || [])
        .filter((o) => String(o.moo) === mStr)
        .map((o) => ({
          label: o.owner === 'ไม่ระบุ' ? 'ยังไม่ระบุ อสม.' : o.owner,
          complete: Number(o.complete || 0),
          houses: Number(o.houses || 0),
          incomplete: Number(o.incomplete || 0),
          partial: Number(o.partial || 0),
        }))
    : (staffSummary?.villages || []).map((v) => ({
        label: `หมู่ที่ ${v.moo || '-'}`,
        complete: Number(v.complete || 0),
        houses: Number(v.houses || 0),
        incomplete: Number(v.incomplete || 0),
        partial: Number(v.partial || 0),
      }));

  items.sort((a, b) => pct(b.complete, b.houses) - pct(a.complete, a.houses) || b.complete - a.complete);

  const totalHouses = isVillageMode
    ? Number((staffSummary?.villages || []).find((v) => String(v.moo) === mStr)?.houses || 0)
    : items.reduce((s, x) => s + x.houses, 0);
  const totalComplete = isVillageMode
    ? Number((staffSummary?.villages || []).find((v) => String(v.moo) === mStr)?.complete || 0)
    : items.reduce((s, x) => s + x.complete, 0);
  const totalIncomplete = Math.max(0, totalHouses - totalComplete);
  const overallPct = pct(totalComplete, totalHouses);

  const width = 960;
  const headerH = announcement?.active && announcement?.title ? 210 : 176;
  const rowH = 44;
  const maxRows = Math.min(items.length, 30);
  const footerH = 68;
  const height = headerH + 36 + maxRows * rowH + footerH;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const font = "'Sarabun', 'Noto Sans Thai', 'Tahoma', sans-serif";

  // Background
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, width, height);

  // Header gradient
  const grad = ctx.createLinearGradient(0, 0, width, headerH);
  grad.addColorStop(0, '#1e3a8a');
  grad.addColorStop(1, '#0284c7');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, headerH);

  ctx.fillStyle = '#ffffff';
  ctx.font = `bold 30px ${font}`;
  ctx.fillText(
    isVillageMode
      ? `สรุปงานสำรวจประชากร หมู่ที่ ${mStr}`
      : 'สรุปความก้าวหน้างานสำรวจ รพ.สต.บ้านโนนสว่าง',
    40,
    56
  );

  const dateText = new Date(generatedAt).toLocaleString('th-TH', {
    timeZone: 'Asia/Bangkok',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  ctx.fillStyle = '#dbeafe';
  ctx.font = `18px ${font}`;
  ctx.fillText(`ข้อมูล ณ ${dateText} • เหลืออีก ${totalIncomplete.toLocaleString('th-TH')} หลัง`, 40, 88);

  // KPI Pills
  const kpis = [
    { label: 'ความสำเร็จรวม', value: `${overallPct}%`, x: 40, w: 200 },
    { label: 'สำรวจครบแล้ว', value: `${totalComplete.toLocaleString('th-TH')} หลัง`, x: 256, w: 215 },
    { label: 'บ้านทั้งหมด', value: `${totalHouses.toLocaleString('th-TH')} หลัง`, x: 487, w: 205 },
    { label: 'คงค้างทั้งหมด', value: `${totalIncomplete.toLocaleString('th-TH')} หลัง`, x: 708, w: 212 },
  ];
  for (const k of kpis) {
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(k.x, 108, k.w, 54);
    ctx.fillStyle = '#e0f2fe';
    ctx.font = `14px ${font}`;
    ctx.fillText(k.label, k.x + 14, 128);
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold 22px ${font}`;
    ctx.fillText(k.value, k.x + 14, 154);
  }

  if (announcement?.active && announcement?.title) {
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(40, 172, width - 80, 28);
    ctx.fillStyle = '#92400e';
    ctx.font = `bold 15px ${font}`;
    const bannerText = `${announcement.title}${
      announcement.deadlineDate ? ` • เป้า ${announcement.targetPct}% ภายใน ${formatThaiDate(announcement.deadlineDate)}` : ''
    }`;
    ctx.fillText(bannerText.slice(0, 72), 54, 191);
  }

  // Rows
  let y = headerH + 26;
  const labelW = 240;
  const barX = 40 + labelW;
  const barW = 470;
  for (let i = 0; i < maxRows; i++) {
    const it = items[i];
    const p = pct(it.complete, it.houses);
    const medal = p === 100 ? '✅ ' : i === 0 ? '🥇 ' : i === 1 ? '🥈 ' : i === 2 ? '🥉 ' : '';

    ctx.fillStyle = '#0f172a';
    ctx.font = `bold 17px ${font}`;
    ctx.fillText(`${medal}${it.label}`.slice(0, 22), 40, y + 20);

    // Track
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(barX, y + 5, barW, 20);

    // Fill
    ctx.fillStyle = p >= 90 ? '#16a34a' : p >= 60 ? '#0284c7' : p >= 30 ? '#f59e0b' : '#dc2626';
    ctx.fillRect(barX, y + 5, Math.round((barW * p) / 100), 20);

    // Right stats
    ctx.fillStyle = '#0f172a';
    ctx.font = `bold 17px ${font}`;
    ctx.fillText(`${p}%`, barX + barW + 14, y + 20);
    ctx.fillStyle = '#475569';
    ctx.font = `15px ${font}`;
    ctx.fillText(`(${it.complete}/${it.houses} • เหลือ ${it.incomplete})`, barX + barW + 62, y + 20);

    y += rowH;
  }

  // Footer
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(40, height - 52, width - 80, 1);
  ctx.fillStyle = '#475569';
  ctx.font = `15px ${font}`;
  ctx.fillText('📲 อสม. บันทึกผลได้ที่หน้า "บ้านของฉัน" (population-survey-nonsawang.vercel.app/my-houses)', 40, height - 24);

  return canvas.toDataURL('image/png');
}
