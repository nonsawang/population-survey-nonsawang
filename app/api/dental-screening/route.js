import {
  authResponse,
  currentUser,
  databaseConfig,
  getSessionToken,
  isReadOnly,
  readBody,
  readOnlyResponse,
  sameOrigin,
} from '@/lib/server-auth';
import { calculateAge } from '@/lib/utils';
import {
  computeDentalSummary,
  defaultDentitionMode,
  HOSXP_DTTM_PRESETS,
  inferDentalCareTypeId,
  normalizeGumSextants,
  normalizeTeethMap,
} from '@/lib/dental-screening.mjs';
import { isUnlinkedTempPerson, loadIdentityLinksMap } from '@/lib/identity-links-server.mjs';
import {
  applyPopulationSearchToParams,
  buildAgeGroupBirthDateClause,
  buildPopulationSearchParams,
} from '@/lib/population-search-query.mjs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function bangkokToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function isMissingTable(status, body) {
  const code = String(body?.code || '');
  const msg = String(body?.message || '');
  return code === '42P01' || code === 'PGRST205' || (status === 404 && /dental_screenings/i.test(msg));
}

function headersFor(key, extra = {}) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    ...options,
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { ok: res.ok, status: res.status, body, headers: res.headers };
}

function parseContentRangeTotal(headers) {
  const range = headers?.get?.('content-range') || '';
  const match = range.match(/\/(\d+)$/);
  return match ? Number(match[1]) : null;
}

async function fetchAllPopulationPages(baseUrl, baseParams, headers, pageSize = 1000, maxPages = 15) {
  const firstParams = new URLSearchParams(baseParams);
  firstParams.set('limit', String(pageSize));
  firstParams.set('offset', '0');
  const firstRes = await fetchJson(`${baseUrl}/rest/v1/population?${firstParams.toString()}`, {
    headers: { ...headers, Prefer: 'count=exact' },
  });
  if (!firstRes.ok) return { ok: false, rows: [] };
  const firstChunk = Array.isArray(firstRes.body) ? firstRes.body : [];
  if (firstChunk.length < pageSize) return { ok: true, rows: firstChunk };

  const total = parseContentRangeTotal(firstRes.headers);
  const maxRows = maxPages * pageSize;
  if (Number.isFinite(total) && total > pageSize) {
    const cappedTotal = Math.min(total, maxRows);
    const offsets = [];
    for (let offset = pageSize; offset < cappedTotal; offset += pageSize) {
      offsets.push(offset);
    }
    const all = [...firstChunk];
    for (let i = 0; i < offsets.length; i += 6) {
      const batch = offsets.slice(i, i + 6);
      const results = await Promise.all(
        batch.map(async (offset) => {
          const p = new URLSearchParams(baseParams);
          p.set('limit', String(pageSize));
          p.set('offset', String(offset));
          const res = await fetchJson(`${baseUrl}/rest/v1/population?${p.toString()}`, { headers });
          return res.ok && Array.isArray(res.body) ? res.body : [];
        })
      );
      for (const chunk of results) {
        if (chunk.length) all.push(...chunk);
      }
    }
    return { ok: true, rows: all };
  }

  const all = [...firstChunk];
  let offset = pageSize;
  for (let i = 1; i < maxPages; i += 1) {
    const p = new URLSearchParams(baseParams);
    p.set('limit', String(pageSize));
    p.set('offset', String(offset));
    const res = await fetchJson(`${baseUrl}/rest/v1/population?${p.toString()}`, { headers });
    if (!res.ok) break;
    const chunk = Array.isArray(res.body) ? res.body : [];
    if (!chunk.length) break;
    all.push(...chunk);
    if (chunk.length < pageSize) break;
    offset += pageSize;
  }
  return { ok: true, rows: all };
}

function normalizeDigits(raw) {
  return String(raw || '')
    .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
    .trim();
}

function matchesAgeGroup(age, group) {
  if (!group || group === 'all') return true;
  const n = Number(age);
  if (!Number.isFinite(n)) return false;
  if (group === '0-5') return n >= 0 && n <= 5;
  if (group === '6-12') return n >= 6 && n <= 12;
  if (group === '13-59') return n >= 13 && n <= 59;
  if (group === '60+') return n >= 60;
  return true;
}

function isValidPastOrTodayDate(rawDate) {
  const s = String(rawDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== s) return false;
  return s <= bangkokToday();
}

async function requireStaff() {
  const token = await getSessionToken();
  if (!token) return { error: authResponse({ error: 'กรุณาเข้าสู่ระบบ' }, 401) };
  const user = await currentUser(token);
  if (!user) return { error: authResponse({ error: 'กรุณาเข้าสู่ระบบ' }, 401) };
  if (!['staff', 'admin'].includes(user.role)) {
    return { error: authResponse({ error: 'เฉพาะเจ้าหน้าที่เท่านั้น' }, 403) };
  }
  return { user };
}

export async function GET(request) {
  const auth = await requireStaff();
  if (auth.error) return auth.error;

  let cfg;
  try {
    cfg = databaseConfig(true);
  } catch {
    return authResponse({ error: 'ระบบฐานข้อมูลยังไม่พร้อมใช้งาน' }, 503);
  }

  const { searchParams } = new URL(request.url);
  const action = String(searchParams.get('action') || 'search').trim();
  const baseUrl = cfg.url;
  const headers = headersFor(cfg.key);
  const today = bangkokToday();

  if (action === 'detail') {
    const personId = String(searchParams.get('personId') || '').trim();
    if (!personId || personId.length > 100) {
      return authResponse({ error: 'รหัสบุคคลไม่ถูกต้อง' }, 400);
    }
    const pRes = await fetchJson(
      `${baseUrl}/rest/v1/population?select=person_id,cid,title,fname,lname,birth_date,house,moo,vhv&person_id=eq.${encodeURIComponent(personId)}&limit=1`,
      { headers }
    );
    if (!pRes.ok || !Array.isArray(pRes.body) || !pRes.body[0]) {
      return authResponse({ error: 'ไม่พบข้อมูลผู้รับบริการ' }, 404);
    }
    const p = pRes.body[0];
    const age = calculateAge(p.birth_date);
    const person = {
      personId: p.person_id,
      cid: p.cid || '',
      name: `${p.title || ''}${p.fname || ''} ${p.lname || ''}`.trim(),
      birthDate: p.birth_date || '',
      age,
      house: p.house || '',
      moo: p.moo || '',
      vhv: p.vhv || '',
    };

    const hRes = await fetchJson(
      `${baseUrl}/rest/v1/dental_screenings?select=*&person_id=eq.${encodeURIComponent(personId)}&order=screen_date.desc,updated_at.desc&limit=20`,
      { headers }
    );
    if (!hRes.ok) {
      if (isMissingTable(hRes.status, hRes.body)) {
        return authResponse({ ok: true, tableReady: false, today, person, history: [] });
      }
      return authResponse({ error: 'โหลดประวัติตรวจฟันไม่สำเร็จ' }, 502);
    }
    return authResponse({
      ok: true,
      tableReady: true,
      today,
      person,
      history: Array.isArray(hRes.body) ? hRes.body : [],
    });
  }

  if (action === 'search') {
    const q = normalizeDigits(searchParams.get('q') || '');
    const moo = normalizeDigits(searchParams.get('moo') || '');
    const ageGroup = String(searchParams.get('ageGroup') || 'all').trim();
    const page = Math.max(1, Number(searchParams.get('page') || 1) || 1);
    const pageSize = 20;

    // Fetch dental screening stats for today
    let tableReady = true;
    const dentalByPerson = new Map();
    const stats = { screenedToday: 0, cariesToday: 0, approvedPending: 0 };

    const dRes = await fetchJson(
      `${baseUrl}/rest/v1/dental_screenings?select=person_id,screen_date,overall_status,hosxp_sync_status,summary&order=screen_date.desc&limit=1000`,
      { headers }
    );
    if (!dRes.ok) {
      if (isMissingTable(dRes.status, dRes.body)) {
        tableReady = false;
      } else {
        return authResponse({ error: 'โหลดสรุปตรวจฟันไม่สำเร็จ' }, 502);
      }
    } else if (Array.isArray(dRes.body)) {
      for (const row of dRes.body) {
        if (row.screen_date === today) {
          stats.screenedToday += 1;
          if (row.overall_status !== 'ปกติ') stats.cariesToday += 1;
        }
        if (row.hosxp_sync_status === 'approved') stats.approvedPending += 1;
        if (!dentalByPerson.has(row.person_id)) {
          dentalByPerson.set(row.person_id, row);
        }
      }
    }

    const { isExactCid } = buildPopulationSearchParams(q);
    const params = new URLSearchParams({
      select: 'person_id,cid,title,fname,lname,birth_date,house,moo,vhv',
      order: 'moo.asc,fname.asc',
    });
    if (moo) {
      params.set('moo', `eq.${moo}`);
    }
    const extraAndClauses = [
      isExactCid
        ? 'or(person_discharge_id.is.null,person_discharge_id.neq.1)'
        : 'or(person_discharge_id.is.null,person_discharge_id.eq.9)',
    ];
    const ageClause = buildAgeGroupBirthDateClause(ageGroup, today);
    if (ageClause) extraAndClauses.push(ageClause);
    applyPopulationSearchToParams(params, q, { extraAndClauses });

    const mapDentalRow = (p) => {
      const age = calculateAge(p.birth_date);
      const latest = dentalByPerson.get(p.person_id) || null;
      return {
        personId: p.person_id,
        cid: p.cid || '',
        name: `${p.title || ''}${p.fname || ''} ${p.lname || ''}`.trim(),
        birthDate: p.birth_date || '',
        age,
        house: p.house || '',
        moo: p.moo || '',
        vhv: p.vhv || '',
        screenedToday: latest?.screen_date === today,
        lastScreenDate: latest?.screen_date || null,
        overallStatus: latest?.overall_status || null,
        hosxpSyncStatus: latest?.hosxp_sync_status || null,
        dmftTotal: latest?.summary?.dmftTotal ?? null,
        dmftDeciduousTotal: latest?.summary?.dmftDeciduousTotal ?? null,
      };
    };

    let total = 0;
    let rows = [];
    if (ageGroup === 'all') {
      const pageParams = new URLSearchParams(params);
      pageParams.set('limit', String(pageSize));
      pageParams.set('offset', String((page - 1) * pageSize));
      const pRes = await fetchJson(`${baseUrl}/rest/v1/population?${pageParams.toString()}`, {
        headers: { ...headers, Prefer: 'count=exact' },
      });
      if (!pRes.ok) {
        return authResponse({ error: 'ค้นหารายชื่อประชาชนไม่สำเร็จ' }, 502);
      }
      rows = (Array.isArray(pRes.body) ? pRes.body : []).map(mapDentalRow);
      const rangeTotal = parseContentRangeTotal(pRes.headers);
      total = Number.isFinite(rangeTotal) ? rangeTotal : rows.length;
    } else {
      const pAll = await fetchAllPopulationPages(baseUrl, params, headers, 1000, 15);
      if (!pAll.ok) {
        return authResponse({ error: 'ค้นหารายชื่อประชาชนไม่สำเร็จ' }, 502);
      }
      const filteredRows = pAll.rows
        .map(mapDentalRow)
        .filter((r) => matchesAgeGroup(r.age, ageGroup));
      total = filteredRows.length;
      const offset = (page - 1) * pageSize;
      rows = filteredRows.slice(offset, offset + pageSize);
    }

    return authResponse({
      ok: true,
      tableReady,
      today,
      stats,
      total,
      page,
      pageSize,
      rows,
    });
  }

  if (action === 'queue') {
    const statusFilter = String(searchParams.get('status') || 'all').trim();
    const moo = normalizeDigits(searchParams.get('moo') || '');
    const ageGroup = String(searchParams.get('ageGroup') || 'all').trim();
    const dateFrom = String(searchParams.get('dateFrom') || '').trim();
    const dateTo = String(searchParams.get('dateTo') || '').trim();
    const q = normalizeDigits(searchParams.get('q') || '').toLowerCase();

    const dRes = await fetchJson(
      `${baseUrl}/rest/v1/dental_screenings?select=*&order=screen_date.desc,updated_at.desc&limit=1000`,
      { headers }
    );
    if (!dRes.ok) {
      if (isMissingTable(dRes.status, dRes.body)) {
        return authResponse({
          ok: true,
          tableReady: false,
          counts: { total: 0, draft: 0, approved: 0, synced: 0, failed: 0, tempPersonBlocked: 0 },
          items: [],
        });
      }
      return authResponse({ error: 'โหลดคิวตรวจฟันไม่สำเร็จ' }, 502);
    }

    const rawRows = Array.isArray(dRes.body) ? dRes.body : [];
    const personIds = [...new Set(rawRows.map((r) => r.person_id).filter(Boolean))];
    const [popMap, linksMap] = await Promise.all([
      (async () => {
        const map = new Map();
        for (let i = 0; i < personIds.length; i += 200) {
          const chunk = personIds.slice(i, i + 200);
          const inList = chunk.map((id) => `"${String(id).replace(/"/g, '')}"`).join(',');
          const pRes = await fetchJson(
            `${baseUrl}/rest/v1/population?select=person_id,cid,title,fname,lname,birth_date,house,moo&person_id=in.(${encodeURIComponent(inList)})`,
            { headers }
          );
          if (pRes.ok && Array.isArray(pRes.body)) {
            for (const p of pRes.body) map.set(p.person_id, p);
          }
        }
        return map;
      })(),
      loadIdentityLinksMap(baseUrl, cfg.key, personIds),
    ]);

    const counts = { total: 0, draft: 0, approved: 0, synced: 0, failed: 0, tempPersonBlocked: 0 };
    const enriched = rawRows.map((r) => {
      const p = popMap.get(r.person_id);
      const linkRow = linksMap.get(r.person_id) || null;
      const age = p ? calculateAge(p.birth_date) : null;
      const isTempPerson = String(r.person_id || '').startsWith('P-') && !linkRow;
      const st = r.hosxp_sync_status || 'draft';
      counts.total += 1;
      if (counts[st] !== undefined) counts[st] += 1;
      if (isTempPerson) counts.tempPersonBlocked += 1;

      const name = p ? `${p.title || ''}${p.fname || ''} ${p.lname || ''}`.trim() : r.person_id;
      return {
        ...r,
        name,
        cid: p?.cid || '',
        age,
        moo: p?.moo || '',
        house: p?.house || '',
        isTempPerson,
        linkedHn: linkRow?.hn || '',
        hasPersonScreenAge: age === 3 || age === 12,
      };
    });

    const items = enriched.filter((item) => {
      if (statusFilter !== 'all' && item.hosxp_sync_status !== statusFilter) return false;
      if (moo && String(item.moo) !== moo) return false;
      if (!matchesAgeGroup(item.age, ageGroup)) return false;
      if (dateFrom && item.screen_date < dateFrom) return false;
      if (dateTo && item.screen_date > dateTo) return false;
      if (q) {
        const hay = `${item.person_id} ${item.name} ${item.house} ${item.cid}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return authResponse({ ok: true, tableReady: true, counts, items });
  }

  return authResponse({ error: 'ไม่รองรับคำสั่งนี้' }, 400);
}

export async function POST(request) {
  if (!sameOrigin(request)) {
    return authResponse({ error: 'ไม่อนุญาตให้ส่งคำขอข้ามโดเมน' }, 403);
  }
  if (isReadOnly()) return readOnlyResponse();

  const auth = await requireStaff();
  if (auth.error) return auth.error;
  const { user } = auth;

  let body;
  try {
    body = await readBody(request, 65536);
  } catch {
    return authResponse({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400);
  }

  let cfg;
  try {
    cfg = databaseConfig(true);
  } catch {
    return authResponse({ error: 'ระบบฐานข้อมูลยังไม่พร้อมใช้งาน' }, 503);
  }

  const baseUrl = cfg.url;
  const headers = headersFor(cfg.key);
  const action = String(body?.action || 'save').trim();

  if (action === 'batch_approve') {
    const ids = Array.isArray(body?.ids)
      ? body.ids.filter((id) => /^[0-9a-f-]{36}$/i.test(String(id || ''))).slice(0, 100)
      : [];
    if (ids.length === 0) {
      return authResponse({ error: 'กรุณาเลือกรายการที่ต้องการอนุมัติอย่างน้อย 1 รายการ' }, 400);
    }
    const inList = ids.join(',');
    const selRes = await fetchJson(
      `${baseUrl}/rest/v1/dental_screenings?select=id,person_id,screen_date,hosxp_sync_status&id=in.(${encodeURIComponent(inList)})`,
      { headers }
    );
    if (!selRes.ok) {
      if (isMissingTable(selRes.status, selRes.body)) {
        return authResponse({ error: 'ยังไม่ได้ติดตั้งตาราง dental_screenings ใน Supabase' }, 503);
      }
      return authResponse({ error: 'ตรวจสอบรายการที่เลือกไม่สำเร็จ' }, 502);
    }
    const rows = Array.isArray(selRes.body) ? selRes.body : [];
    const linksMap = await loadIdentityLinksMap(
      baseUrl,
      cfg.key,
      rows.map((r) => r.person_id)
    );
    const eligibleIds = rows
      .filter((r) => !isUnlinkedTempPerson(r.person_id, linksMap) && r.hosxp_sync_status !== 'synced')
      .map((r) => r.id);
    if (eligibleIds.length === 0) {
      return authResponse(
        { error: 'ไม่มีรายการที่อนุมัติได้ (อาจเป็นรหัสชั่วคราว P-... หรือส่งเข้า HOSxP แล้ว)' },
        409
      );
    }
    const nowIso = new Date().toISOString();
    const patchRes = await fetchJson(
      `${baseUrl}/rest/v1/dental_screenings?id=in.(${encodeURIComponent(eligibleIds.join(','))})`,
      {
        method: 'PATCH',
        headers: headersFor(cfg.key, { Prefer: 'return=representation' }),
        body: JSON.stringify({
          hosxp_sync_status: 'approved',
          approved_by: user.displayName || user.username,
          approved_at: nowIso,
          hosxp_error: null,
          updated_at: nowIso,
        }),
      }
    );
    if (!patchRes.ok) {
      return authResponse({ error: 'อนุมัติรายการแบบกลุ่มไม่สำเร็จ' }, 502);
    }
    const updated = Array.isArray(patchRes.body) ? patchRes.body : [];
    await fetchJson(`${baseUrl}/rest/v1/activity_logs`, {
      method: 'POST',
      headers,
      body: JSON.stringify([
        {
          user_id: user.userId || null,
          username: user.username || 'staff',
          action: 'DENTAL_BATCH_APPROVE_LAN',
          target_id: 'batch',
          details: `อนุมัติผลตรวจฟันส่ง LAN แบบกลุ่ม ${updated.length} รายการ`,
        },
      ]),
    });
    return authResponse({ ok: true, approvedCount: updated.length });
  }

  if (action === 'cancel_approve') {
    const id = String(body?.id || '').trim();
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return authResponse({ error: 'รหัสรายการไม่ถูกต้อง' }, 400);
    }
    const patchRes = await fetchJson(
      `${baseUrl}/rest/v1/dental_screenings?id=eq.${encodeURIComponent(id)}&hosxp_sync_status=in.(approved,failed)`,
      {
        method: 'PATCH',
        headers: headersFor(cfg.key, { Prefer: 'return=representation' }),
        body: JSON.stringify({
          hosxp_sync_status: 'draft',
          hosxp_error: null,
          updated_at: new Date().toISOString(),
        }),
      }
    );
    if (!patchRes.ok) {
      if (isMissingTable(patchRes.status, patchRes.body)) {
        return authResponse({ error: 'ยังไม่ได้ติดตั้งตาราง dental_screenings ใน Supabase' }, 503);
      }
      return authResponse({ error: 'ยกเลิกคิวไม่สำเร็จ' }, 502);
    }
    const updated = Array.isArray(patchRes.body) ? patchRes.body[0] : null;
    if (!updated) {
      return authResponse({ error: 'ไม่สามารถยกเลิกคิวได้ (อาจส่งเข้า HOSxP สำเร็จแล้ว)' }, 409);
    }
    return authResponse({ ok: true, record: updated });
  }

  const personId = String(body?.personId || '').trim();
  if (!personId || personId.length > 100) {
    return authResponse({ error: 'กรุณาระบุรหัสผู้รับบริการ' }, 400);
  }

  if (action === 'approve_for_lan') {
    const screenDate = String(body?.screenDate || bangkokToday()).trim();
    if (!isValidPastOrTodayDate(screenDate)) {
      return authResponse({ error: 'วันที่ตรวจไม่ถูกต้อง' }, 400);
    }
    const patchRes = await fetchJson(
      `${baseUrl}/rest/v1/dental_screenings?person_id=eq.${encodeURIComponent(personId)}&screen_date=eq.${encodeURIComponent(screenDate)}`,
      {
        method: 'PATCH',
        headers: headersFor(cfg.key, { Prefer: 'return=representation' }),
        body: JSON.stringify({
          hosxp_sync_status: 'approved',
          approved_by: user.displayName || user.username,
          approved_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      }
    );
    if (!patchRes.ok) {
      if (isMissingTable(patchRes.status, patchRes.body)) {
        return authResponse({ error: 'ยังไม่ได้ติดตั้งตาราง dental_screenings ใน Supabase' }, 503);
      }
      return authResponse({ error: 'อนุมัติรายการตรวจฟันไม่สำเร็จ' }, 502);
    }
    const updated = Array.isArray(patchRes.body) ? patchRes.body[0] : null;
    if (!updated) {
      return authResponse({ error: 'ไม่พบผลตรวจฟันของวันที่ระบุ' }, 404);
    }

    await fetchJson(`${baseUrl}/rest/v1/activity_logs`, {
      method: 'POST',
      headers,
      body: JSON.stringify([
        {
          user_id: user.userId || null,
          username: user.username || 'staff',
          action: 'DENTAL_APPROVE_LAN',
          target_id: personId,
          details: `อนุมัติผลตรวจฟันรอส่ง HOSxP วันที่ ${screenDate}`,
        },
      ]),
    });

    return authResponse({ ok: true, record: updated });
  }

  if (action === 'save') {
    const screenDate = String(body?.screenDate || bangkokToday()).trim();
    if (!isValidPastOrTodayDate(screenDate)) {
      return authResponse({ error: 'วันที่ตรวจต้องไม่เกินวันนี้และอยู่ในรูปแบบที่ถูกต้อง' }, 400);
    }

    const pRes = await fetchJson(
      `${baseUrl}/rest/v1/population?select=person_id,birth_date&person_id=eq.${encodeURIComponent(personId)}&limit=1`,
      { headers }
    );
    if (!pRes.ok || !Array.isArray(pRes.body) || !pRes.body[0]) {
      return authResponse({ error: 'ไม่พบผู้รับบริการในฐานข้อมูล' }, 404);
    }
    const age = calculateAge(pRes.body[0].birth_date);

    const mode = ['deciduous', 'mixed', 'permanent'].includes(body?.dentitionMode)
      ? body.dentitionMode
      : defaultDentitionMode(age);
    const dentalCareTypeId = [1, 2, 3, 4, 5].includes(Number(body?.dentalCareTypeId))
      ? Number(body.dentalCareTypeId)
      : inferDentalCareTypeId(age, false);
    const servicePlaceTypeId = [1, 2].includes(Number(body?.servicePlaceTypeId))
      ? Number(body.servicePlaceTypeId)
      : 1;
    const schoolTypeId = [1, 2, 3, 4, 6, 7, 8, 9].includes(Number(body?.schoolTypeId))
      ? Number(body.schoolTypeId)
      : null;
    const schoolClassTypeId = [1, 2, 3].includes(Number(body?.schoolClassTypeId))
      ? Number(body.schoolClassTypeId)
      : null;

    const teethMap = normalizeTeethMap(body?.teethMap, mode);
    const gumSextants = normalizeGumSextants(body?.gumSextants);
    const summary = computeDentalSummary({
      teethMap,
      gumSextants,
      dentitionMode: mode,
      age,
      dentalCareTypeId,
      overrides: body?.overrides || {},
    });

    const validDttm = new Set(HOSXP_DTTM_PRESETS.map((d) => d.code));
    const dtmainCodes = Array.isArray(body?.dtmainCodes)
      ? body.dtmainCodes.filter((c) => validDttm.has(String(c))).slice(0, 10)
      : [];

    const approveNow = body?.approveNow === true;
    const nowIso = new Date().toISOString();
    const payload = {
      person_id: personId,
      screen_date: screenDate,
      dental_care_type_id: dentalCareTypeId,
      service_place_type_id: servicePlaceTypeId,
      school_type_id: schoolTypeId,
      school_class_type_id: schoolClassTypeId,
      dentition_mode: mode,
      teeth_map: teethMap,
      gum_sextants: gumSextants,
      summary,
      dtmain_codes: dtmainCodes,
      icd10_codes: summary.icd10Codes,
      pp_special_codes: summary.ppSpecialCodes,
      care_text: String(body?.careText || '').trim().slice(0, 1000) || null,
      treatment_plan: String(body?.treatmentPlan || '').trim().slice(0, 1000) || null,
      overall_status: summary.overallStatus,
      hosxp_sync_status: approveNow ? 'approved' : 'draft',
      recorded_by: user.displayName || user.username || 'staff',
      recorded_role: user.role || 'staff',
      ...(approveNow ? { approved_by: user.displayName || user.username || 'staff', approved_at: nowIso } : {}),
      updated_at: nowIso,
    };

    const upRes = await fetchJson(
      `${baseUrl}/rest/v1/dental_screenings?on_conflict=person_id,screen_date`,
      {
        method: 'POST',
        headers: headersFor(cfg.key, {
          Prefer: 'resolution=merge-duplicates,return=representation',
        }),
        body: JSON.stringify([payload]),
      }
    );
    if (!upRes.ok) {
      if (isMissingTable(upRes.status, upRes.body)) {
        return authResponse(
          { error: 'ยังไม่ได้ติดตั้ง migration migrations/20261221_dental_screenings.sql ใน Supabase' },
          503
        );
      }
      return authResponse({ error: 'บันทึกผลตรวจฟันไม่สำเร็จ' }, 502);
    }
    const saved = Array.isArray(upRes.body) ? upRes.body[0] : payload;

    await fetchJson(`${baseUrl}/rest/v1/activity_logs`, {
      method: 'POST',
      headers,
      body: JSON.stringify([
        {
          user_id: user.userId || null,
          username: user.username || 'staff',
          action: approveNow ? 'DENTAL_APPROVE_LAN' : 'DENTAL_SCREENING_SAVE',
          target_id: personId,
          details: `บันทึกผลตรวจฟัน ${screenDate} (${summary.overallStatus}) DMFT=${summary.dmftTotal} dmft=${summary.dmftDeciduousTotal}`,
        },
      ]),
    });

    return authResponse({ ok: true, record: saved });
  }

  return authResponse({ error: 'ไม่รองรับคำสั่งนี้' }, 400);
}
