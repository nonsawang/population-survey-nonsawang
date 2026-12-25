import {
  sameOrigin,
  isReadOnly,
  authResponse,
  readBody,
  currentUser,
  getSessionToken,
  databaseConfig,
} from '@/lib/server-auth';
import {
  buildThaiMedAuditDetails,
  computeThaiMedSummary,
  maskCidForThaiMed,
} from '@/lib/thai-med-service.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function bangkokToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function headersFor(key, extra = {}) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

function parseDetails(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
}

function computeAge(birthDate) {
  if (!birthDate || !/^\d{4}-\d{2}-\d{2}/.test(String(birthDate))) return null;
  const [by, bm, bd] = String(birthDate).slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = bangkokToday().split('-').map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age >= 0 && age <= 150 ? age : null;
}

async function requireStaff() {
  const token = await getSessionToken();
  if (!token) return { error: authResponse({ error: 'กรุณาเข้าสู่ระบบ' }, 401) };
  const user = await currentUser(token);
  if (!user || !['staff', 'admin'].includes(user.role)) {
    return { error: authResponse({ error: 'เฉพาะเจ้าหน้าที่' }, 403) };
  }
  return { user };
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    ...opts,
  });
  const body = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, body };
}

function isValidPastOrTodayDate(raw) {
  const s = String(raw || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== s) return false;
  return s <= bangkokToday();
}

export async function GET(request) {
  try {
    const auth = await requireStaff();
    if (auth.error) return auth.error;

    const { searchParams } = new URL(request.url);
    const action = String(searchParams.get('action') || 'search').trim();
    const { url, key } = databaseConfig(true);
    const headers = headersFor(key);
    const today = bangkokToday();

    if (action === 'detail') {
      const personId = String(searchParams.get('personId') || '').trim();
      if (!personId) {
        return authResponse({ error: 'กรุณาระบุรหัสบุคคล' }, 400);
      }

      const [popRes, logRes, syncRes, annualRes] = await Promise.all([
        fetchJson(
          `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(personId)}&select=person_id,cid,title,fname,lname,birth_date,moo,house,vhv,chronic&limit=1`,
          { headers }
        ),
        fetchJson(
          `${url}/rest/v1/activity_logs?action=eq.THAI_MED_SERVICE&target_id=eq.${encodeURIComponent(personId)}&select=id,username,details,created_at&order=created_at.desc,id.desc&limit=20`,
          { headers }
        ),
        fetchJson(
          `${url}/rest/v1/activity_logs?action=eq.THAI_MED_HOSXP_SYNC&target_id=eq.${encodeURIComponent(personId)}&select=id,username,details,created_at&order=created_at.desc,id.desc&limit=20`,
          { headers }
        ),
        fetchJson(
          `${url}/rest/v1/annual_health_screenings_2570?person_id=eq.${encodeURIComponent(personId)}&screen_date=eq.${today}&select=screen_date,form_data&limit=1`,
          { headers }
        ).catch(() => ({ ok: false, body: [] })),
      ]);

      const pop = popRes.ok && Array.isArray(popRes.body) ? popRes.body[0] || null : null;
      if (!pop) {
        return authResponse({ error: 'ไม่พบรายชื่อนี้ในระบบ' }, 404);
      }

      const syncByDate = new Map();
      for (const s of syncRes.ok && Array.isArray(syncRes.body) ? syncRes.body : []) {
        const d = parseDetails(s.details);
        const sd = String(d.screenDate || '').trim();
        if (sd && !syncByDate.has(sd)) syncByDate.set(sd, d);
      }

      const history = (logRes.ok && Array.isArray(logRes.body) ? logRes.body : []).map((row) => {
        const d = parseDetails(row.details);
        const sync = syncByDate.get(d.screenDate);
        return {
          id: row.id,
          ...d,
          hosxpSyncStatus: sync?.status || 'draft',
          recordedBy: d.recordedBy || row.username || '',
          createdAt: row.created_at || '',
        };
      });

      let todayVitals = null;
      if (annualRes?.ok && Array.isArray(annualRes.body) && annualRes.body[0]?.form_data) {
        const fd = annualRes.body[0].form_data;
        const s1 = fd.s1 || {};
        const s2 = fd.s2 || {};
        const bps = s2.sbp2 || s2.sbp1 || '';
        const bpd = s2.dbp2 || s2.dbp1 || '';
        const pulse = s2.pulse2 || s2.pulse1 || '';
        if (bps || bpd || s1.weightKg || s1.heightCm) {
          todayVitals = {
            bps: String(bps),
            bpd: String(bpd),
            pulse: String(pulse),
            bw: String(s1.weightKg || ''),
            height: String(s1.heightCm || ''),
            waist: String(s1.waistCm || ''),
          };
        }
      }

      return authResponse({
        ok: true,
        today,
        person: {
          personId: pop.person_id,
          name: `${pop.title || ''}${pop.fname || ''} ${pop.lname || ''}`.trim(),
          age: computeAge(pop.birth_date),
          house: pop.house || '-',
          moo: pop.moo || '-',
          chronic: pop.chronic || '',
          maskedCid: maskCidForThaiMed(pop.cid),
        },
        history,
        todayVitals,
      });
    }

    // Search action
    const q = String(searchParams.get('q') || '').trim();
    const moo = String(searchParams.get('moo') || '').trim();
    const page = Math.max(1, Number(searchParams.get('page') || 1) || 1);
    const pageSize = 20;
    const offset = (page - 1) * pageSize;

    const params = new URLSearchParams({
      select: 'person_id,cid,title,fname,lname,birth_date,moo,house,vhv,chronic',
      order: 'fname.asc',
      limit: String(pageSize),
      offset: String(offset),
    });
    if (moo) params.set('moo', `eq.${moo}`);
    if (q) {
      const digits = q.replace(/\D/g, '');
      if (digits.length === 13) {
        params.set('cid', `eq.${digits}`);
      } else {
        const safe = q.replace(/[,()]/g, ' ').trim();
        if (safe) {
          params.set('or', `(fname.ilike.*${safe}*,lname.ilike.*${safe}*,house.ilike.*${safe}*)`);
        }
      }
    }

    const [popRes, recentLogsRes, recentSyncRes] = await Promise.all([
      fetchJson(`${url}/rest/v1/population?${params.toString()}`, {
        headers: headersFor(key, { Prefer: 'count=exact' }),
      }),
      fetchJson(
        `${url}/rest/v1/activity_logs?action=eq.THAI_MED_SERVICE&select=target_id,details,created_at&order=created_at.desc,id.desc&limit=1000`,
        { headers }
      ),
      fetchJson(
        `${url}/rest/v1/activity_logs?action=eq.THAI_MED_HOSXP_SYNC&select=target_id,details,created_at&order=created_at.desc,id.desc&limit=1000`,
        { headers }
      ),
    ]);

    if (!popRes.ok) {
      return authResponse({ error: 'ค้นหารายชื่อไม่สำเร็จ' }, 502);
    }

    // Separate count query via HEAD if needed
    const headParams = new URLSearchParams(params);
    headParams.delete('limit');
    headParams.delete('offset');
    headParams.set('select', 'person_id');
    const headRes = await fetch(`${url}/rest/v1/population?${headParams.toString()}`, {
      method: 'HEAD',
      headers: headersFor(key, { Prefer: 'count=exact' }),
      cache: 'no-store',
    }).catch(() => null);
    const totalCount = Number(headRes?.headers?.get('content-range')?.split('/')?.[1] || 0);

    const latestServiceByPid = new Map();
    const todaySet = new Set();
    const outreachTodaySet = new Set();
    for (const row of recentLogsRes.ok && Array.isArray(recentLogsRes.body) ? recentLogsRes.body : []) {
      const pid = String(row.target_id || '').trim();
      if (!pid) continue;
      const d = parseDetails(row.details);
      if (!latestServiceByPid.has(pid)) latestServiceByPid.set(pid, d);
      if (d.screenDate === today) {
        todaySet.add(pid);
        if (d.inHospcodeService !== 'Y') outreachTodaySet.add(pid);
      }
    }

    const latestSyncByPid = new Map();
    let approvedPending = 0;
    for (const row of recentSyncRes.ok && Array.isArray(recentSyncRes.body) ? recentSyncRes.body : []) {
      const pid = String(row.target_id || '').trim();
      if (!pid || latestSyncByPid.has(pid)) continue;
      const d = parseDetails(row.details);
      latestSyncByPid.set(pid, d);
      if (d.status === 'approved') approvedPending += 1;
    }

    const rows = (Array.isArray(popRes.body) ? popRes.body : []).map((p) => {
      const last = latestServiceByPid.get(p.person_id);
      const sync = latestSyncByPid.get(p.person_id);
      return {
        personId: p.person_id,
        name: `${p.title || ''}${p.fname || ''} ${p.lname || ''}`.trim(),
        age: computeAge(p.birth_date),
        house: p.house || '-',
        moo: p.moo || '-',
        vhv: p.vhv || '-',
        chronic: p.chronic || '',
        maskedCid: maskCidForThaiMed(p.cid),
        lastScreenDate: last?.screenDate || '',
        lastServiceText: last?.serviceText || '',
        screenedToday: last?.screenDate === today,
        hosxpSyncStatus: sync?.status || (last ? 'draft' : ''),
      };
    });

    return authResponse({
      ok: true,
      today,
      stats: {
        screenedToday: todaySet.size,
        outreachToday: outreachTodaySet.size,
        approvedPending,
      },
      total: totalCount || rows.length,
      page,
      rows,
    });
  } catch {
    return authResponse({ error: 'โหลดข้อมูลแพทย์แผนไทยไม่สำเร็จ' }, 503);
  }
}

export async function POST(request) {
  if (!sameOrigin(request) || isReadOnly()) {
    return authResponse({ error: 'ไม่อนุญาตให้ทำรายการนี้' }, 403);
  }

  try {
    const auth = await requireStaff();
    if (auth.error) return auth.error;
    const { user } = auth;

    let body;
    try {
      body = await readBody(request, 8192);
    } catch {
      return authResponse({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400);
    }

    if (String(body?.action || '').trim() !== 'save') {
      return authResponse({ error: 'ไม่รองรับคำสั่งนี้' }, 400);
    }

    const personId = String(body?.personId || '').trim();
    const screenDate = String(body?.screenDate || '').trim().slice(0, 10);
    const draft = body?.draft && typeof body.draft === 'object' ? body.draft : {};
    const approveNow = body?.approveNow === true;

    if (!personId) {
      return authResponse({ error: 'กรุณาเลือกผู้รับบริการ' }, 400);
    }
    if (!isValidPastOrTodayDate(screenDate)) {
      return authResponse({ error: 'วันที่ให้บริการไม่ถูกต้องหรือเกินวันนี้' }, 400);
    }

    const summary = computeThaiMedSummary(draft);
    if (summary.operations.length === 0 && summary.herbalDrugs.length === 0) {
      return authResponse({ error: 'กรุณาเลือกอย่างน้อย 1 หัตถการ หรือ 1 รายการยาสมุนไพร' }, 400);
    }

    const { url, key } = databaseConfig(true);
    const headers = headersFor(key);

    const popRes = await fetchJson(
      `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(personId)}&select=person_id,cid&limit=1`,
      { headers }
    );
    const pop = popRes.ok && Array.isArray(popRes.body) ? popRes.body[0] : null;
    if (!pop) {
      return authResponse({ error: 'ไม่พบรายชื่อนี้ในระบบ' }, 404);
    }

    const details = buildThaiMedAuditDetails({
      personId,
      cid: pop.cid,
      screenDate,
      draft,
      summary,
      recordedBy: user.displayName || user.username || 'staff',
    });

    const logs = [
      {
        user_id: user.userId || null,
        username: user.username || 'staff',
        action: 'THAI_MED_SERVICE',
        target_id: personId,
        details: JSON.stringify(details),
      },
    ];

    if (approveNow) {
      logs.push({
        user_id: user.userId || null,
        username: user.username || 'staff',
        action: 'THAI_MED_HOSXP_SYNC',
        target_id: personId,
        details: JSON.stringify({
          status: 'approved',
          screenDate,
          approvedBy: user.displayName || user.username || 'staff',
          approvedAt: new Date().toISOString(),
          maskedCid: details.maskedCid,
        }),
      });
    }

    const insRes = await fetchJson(`${url}/rest/v1/activity_logs`, {
      method: 'POST',
      headers,
      body: JSON.stringify(logs),
    });
    if (!insRes.ok) {
      return authResponse({ error: 'บันทึกข้อมูลไม่สำเร็จ' }, 502);
    }

    return authResponse({
      ok: true,
      record: {
        ...details,
        hosxpSyncStatus: approveNow ? 'approved' : 'draft',
      },
      summary,
    });
  } catch {
    return authResponse({ error: 'เกิดข้อผิดพลาดในการบันทึกข้อมูล' }, 503);
  }
}
