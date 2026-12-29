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
  normalizeThaiMedServiceKind,
  parseThaiMedCloseIntentRow,
} from '@/lib/thai-med-service.mjs';
import { filterBatchApprovableThaiMed } from '@/lib/queue-quick-filters.mjs';
import { isUnlinkedTempPerson, loadIdentityLinksMap } from '@/lib/identity-links-server.mjs';
import { applyPopulationSearchToParams } from '@/lib/population-search-query.mjs';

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

    if (action === 'queue') {
      const statusFilter = String(searchParams.get('status') || 'all').trim();
      const kindFilter = String(searchParams.get('kind') || 'all').trim();
      const placeFilter = String(searchParams.get('place') || 'all').trim();
      const mooFilter = String(searchParams.get('moo') || '').trim();
      const dateFrom = String(searchParams.get('dateFrom') || '').trim();
      const dateTo = String(searchParams.get('dateTo') || '').trim();
      const qNorm = String(searchParams.get('q') || '').trim().toLowerCase();

      const [svcRes, syncRes, closeRes] = await Promise.all([
        fetchJson(
          `${url}/rest/v1/activity_logs?action=eq.THAI_MED_SERVICE&select=id,target_id,username,details,created_at&order=created_at.desc,id.desc&limit=1000`,
          { headers }
        ),
        fetchJson(
          `${url}/rest/v1/activity_logs?action=eq.THAI_MED_HOSXP_SYNC&select=id,target_id,username,details,created_at&order=created_at.desc,id.desc&limit=1000`,
          { headers }
        ),
        fetchJson(
          `${url}/rest/v1/activity_logs?action=eq.THAI_MED_CLOSE_INTENT&select=id,target_id,username,details,created_at&order=created_at.desc,id.desc&limit=1000`,
          { headers }
        ),
      ]);

      const latestSvcByKey = new Map();
      for (const row of svcRes.ok && Array.isArray(svcRes.body) ? svcRes.body : []) {
        const pid = String(row.target_id || '').trim();
        const d = parseDetails(row.details);
        const sd = String(d.screenDate || '').trim();
        if (!pid || !sd) continue;
        const kind = normalizeThaiMedServiceKind(d.serviceKind, d);
        const k = `${pid}:${sd}:${kind}`;
        if (!latestSvcByKey.has(k)) {
          latestSvcByKey.set(k, { id: row.id, ...d, serviceKind: kind, recordedBy: d.recordedBy || row.username || '', createdAt: row.created_at || '' });
        }
      }

      const latestSyncByKey = new Map();
      for (const row of syncRes.ok && Array.isArray(syncRes.body) ? syncRes.body : []) {
        const pid = String(row.target_id || '').trim();
        const d = parseDetails(row.details);
        const sd = String(d.screenDate || '').trim();
        if (!pid || !sd) continue;
        const kind = normalizeThaiMedServiceKind(d.serviceKind);
        const k = `${pid}:${sd}:${kind}`;
        if (!latestSyncByKey.has(k)) {
          latestSyncByKey.set(k, { ...d, serviceKind: kind, loggedBy: row.username || '', loggedAt: row.created_at || '' });
        }
      }

      const closeByVn = new Map();
      const closeByKey = new Map();
      for (const row of closeRes.ok && Array.isArray(closeRes.body) ? closeRes.body : []) {
        const c = parseThaiMedCloseIntentRow(row);
        if (!c) continue;
        if (c.vn) {
          const vnKey = `${c.personId}::${c.vn}`;
          if (!closeByVn.has(vnKey)) closeByVn.set(vnKey, c);
        }
        if (c.screenDate) {
          const dateKey = `${c.personId}:${c.screenDate}:${normalizeThaiMedServiceKind(c.serviceKind)}`;
          if (!closeByKey.has(dateKey)) closeByKey.set(dateKey, c);
        }
      }

      const pids = [...new Set([...latestSvcByKey.values()].map((r) => r.personId).filter(Boolean))];
      const [popMap, linksMap] = await Promise.all([
        (async () => {
          const map = new Map();
          for (let i = 0; i < pids.length; i += 100) {
            const chunk = pids.slice(i, i + 100);
            const inList = chunk.map((id) => `"${String(id).replace(/"/g, '')}"`).join(',');
            const pRes = await fetchJson(
              `${url}/rest/v1/population?person_id=in.(${encodeURIComponent(inList)})&select=person_id,cid,title,fname,lname,birth_date,moo,house`,
              { headers }
            );
            if (pRes.ok && Array.isArray(pRes.body)) {
              for (const p of pRes.body) map.set(p.person_id, p);
            }
          }
          return map;
        })(),
        loadIdentityLinksMap(url, key, pids),
      ]);

      const counts = { total: 0, draft: 0, approved: 0, synced: 0, failed: 0, outreach: 0, massage: 0, herbal: 0 };
      const villageSet = new Set();
      const items = [];

      for (const [k, rec] of latestSvcByKey.entries()) {
        const pop = popMap.get(rec.personId) || {};
        const sync = latestSyncByKey.get(k) || {};
        const queueStatus = ['approved', 'synced', 'failed'].includes(sync.status) ? sync.status : 'draft';
        const kind = normalizeThaiMedServiceKind(rec.serviceKind, rec);
        const place = rec.inHospcodeService === 'Y' ? 'Y' : 'N';
        const mooVal = String(pop.moo || '').trim();
        const fullname = `${pop.title || ''}${pop.fname || ''} ${pop.lname || ''}`.trim() || rec.personId;

        counts.total += 1;
        counts[queueStatus] += 1;
        counts[kind] += 1;
        if (place === 'N') counts.outreach += 1;
        if (mooVal && mooVal !== '-') villageSet.add(mooVal);

        if (statusFilter !== 'all' && queueStatus !== statusFilter) continue;
        if (kindFilter !== 'all' && kind !== kindFilter) continue;
        if (placeFilter !== 'all' && place !== placeFilter) continue;
        if (mooFilter && mooVal !== mooFilter) continue;
        if (dateFrom && rec.screenDate < dateFrom) continue;
        if (dateTo && rec.screenDate > dateTo) continue;
        if (qNorm) {
          const hay = `${fullname} ${rec.personId} ${pop.house || ''} ${mooVal} ${rec.cc || ''} ${rec.serviceText || ''} ${rec.icd10Primary || ''} ${rec.icd10ThaiMed || ''}`.toLowerCase();
          if (!hay.includes(qNorm)) continue;
        }

        const hosxpVn = sync.hosxpVn || '';
        const closeInfo =
          (hosxpVn && closeByVn.get(`${rec.personId}::${hosxpVn}`)) ||
          closeByKey.get(k) ||
          null;

        const linkRow = linksMap.get(rec.personId) || null;
        items.push({
          key: k,
          personId: rec.personId,
          linkedHn: linkRow?.hn || '',
          isUnlinkedTemp: isUnlinkedTempPerson(rec.personId, linksMap),
          fullname,
          age: computeAge(pop.birth_date),
          house: pop.house || '-',
          moo: mooVal || '-',
          maskedCid: rec.maskedCid || maskCidForThaiMed(pop.cid),
          screenDate: rec.screenDate,
          serviceKind: kind,
          inHospcodeService: place,
          bodyZoneKey: rec.bodyZoneKey || '',
          organId: Number(rec.organId || 46),
          cc: rec.cc || '',
          icd10Primary: rec.icd10Primary || '',
          icd10ThaiMed: rec.icd10ThaiMed || '',
          serviceText: rec.serviceText || '',
          resultId: Number(rec.resultId || 3),
          nextAppointmentDate: rec.nextAppointmentDate || '',
          note: rec.note || '',
          includeOpdFee: false,
          operations: Array.isArray(rec.operations) ? rec.operations : [],
          herbalDrugs: Array.isArray(rec.herbalDrugs) ? rec.herbalDrugs : [],
          vitals: rec.vitals || {},
          operationCount: Array.isArray(rec.operations) ? rec.operations.length : 0,
          drugCount: Array.isArray(rec.herbalDrugs) ? rec.herbalDrugs.length : 0,
          grandTotal: Number(rec.grandTotal || 0),
          providerId: Number(rec.providerId || 9),
          queueStatus,
          hosxpVn,
          closeInfo: closeInfo
            ? {
                state: closeInfo.state,
                authenCode: closeInfo.authenCode,
                seq: closeInfo.seq,
                vn: closeInfo.vn,
              }
            : null,
          lastError: sync.error || '',
          approvedBy: sync.approvedBy || '',
          recordedBy: rec.recordedBy || '',
        });
      }

      const villages = [...villageSet].sort((a, b) => Number(a) - Number(b));
      return authResponse({ ok: true, counts, villages, items });
    }

    if (action === 'detail') {
      const personId = String(searchParams.get('personId') || '').trim();
      if (!personId) {
        return authResponse({ error: 'กรุณาระบุรหัสบุคคล' }, 400);
      }

      const [popRes, logRes, syncRes, closeRes, annualRes] = await Promise.all([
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
          `${url}/rest/v1/activity_logs?action=eq.THAI_MED_CLOSE_INTENT&target_id=eq.${encodeURIComponent(personId)}&select=id,target_id,username,details,created_at&order=created_at.desc,id.desc&limit=20`,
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
        const kind = normalizeThaiMedServiceKind(d.serviceKind);
        const keyDK = `${sd}:${kind}`;
        if (sd && !syncByDate.has(keyDK)) syncByDate.set(keyDK, d);
      }

      const closeByVn = new Map();
      const closeByDate = new Map();
      for (const crow of closeRes.ok && Array.isArray(closeRes.body) ? closeRes.body : []) {
        const c = parseThaiMedCloseIntentRow(crow);
        if (!c) continue;
        if (c.vn && !closeByVn.has(c.vn)) closeByVn.set(c.vn, c);
        if (c.screenDate) {
          const keyDK = `${c.screenDate}:${normalizeThaiMedServiceKind(c.serviceKind)}`;
          if (!closeByDate.has(keyDK)) closeByDate.set(keyDK, c);
        }
      }

      const history = (logRes.ok && Array.isArray(logRes.body) ? logRes.body : []).map((row) => {
        const d = parseDetails(row.details);
        const kind = normalizeThaiMedServiceKind(d.serviceKind, d);
        const keyDK = `${d.screenDate}:${kind}`;
        const sync = syncByDate.get(keyDK);
        const closeInfo =
          (sync?.hosxpVn && closeByVn.get(sync.hosxpVn)) ||
          closeByDate.get(keyDK) ||
          null;
        return {
          id: row.id,
          ...d,
          serviceKind: kind,
          hosxpSyncStatus: sync?.status || 'draft',
          hosxpVn: sync?.hosxpVn || '',
          closeInfo: closeInfo
            ? {
                state: closeInfo.state,
                authenCode: closeInfo.authenCode,
                seq: closeInfo.seq,
                vn: closeInfo.vn,
              }
            : null,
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
          cid: pop.cid || '',
          birthDate: pop.birth_date || '',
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
      applyPopulationSearchToParams(params, q);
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

    const action = String(body?.action || '').trim();
    const { url, key } = databaseConfig(true);
    const headers = headersFor(key);

    if (action === 'batch_approve') {
      const rawIds = (Array.isArray(body?.items) ? body.items : []).map((it) => it?.personId);
      const linksMap = await loadIdentityLinksMap(url, key, rawIds);
      const { valid, skippedTemp } = filterBatchApprovableThaiMed(body?.items, 100, new Set(linksMap.keys()));
      if (valid.length === 0) {
        return authResponse(
          {
            error:
              skippedTemp > 0
                ? 'รายการที่เลือกเป็นรหัสชั่วคราว P-... ต้องขึ้นทะเบียนและออก HN ใน HOSxP ก่อน'
                : 'กรุณาเลือกรายการที่ต้องการอนุมัติอย่างน้อย 1 รายการ',
          },
          400
        );
      }

      const uniquePids = [...new Set(valid.map((v) => v.personId))];
      const popCidMap = new Map();
      for (let i = 0; i < uniquePids.length; i += 100) {
        const chunk = uniquePids.slice(i, i + 100);
        const inList = chunk.map((id) => `"${String(id).replace(/"/g, '')}"`).join(',');
        const pRes = await fetchJson(
          `${url}/rest/v1/population?person_id=in.(${encodeURIComponent(inList)})&select=person_id,cid`,
          { headers }
        );
        if (pRes.ok && Array.isArray(pRes.body)) {
          for (const p of pRes.body) popCidMap.set(p.person_id, p.cid);
        }
      }

      const nowIso = new Date().toISOString();
      const approver = user.displayName || user.username || 'staff';
      const logRows = valid.map((v) => ({
        user_id: user.userId || null,
        username: user.username || 'staff',
        action: 'THAI_MED_HOSXP_SYNC',
        target_id: v.personId,
        details: JSON.stringify({
          status: 'approved',
          screenDate: v.screenDate,
          serviceKind: v.serviceKind || 'massage',
          approvedBy: approver,
          approvedAt: nowIso,
          maskedCid: maskCidForThaiMed(popCidMap.get(v.personId)),
        }),
      }));

      const insRes = await fetchJson(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify(logRows),
      });
      if (!insRes.ok) {
        return authResponse({ error: 'อนุมัติรายการแบบกลุ่มไม่สำเร็จ' }, 502);
      }
      return authResponse({
        ok: true,
        approvedCount: valid.length,
        skippedTempCount: skippedTemp,
      });
    }

    if (action === 'approve' || action === 'cancel_approval') {
      const personId = String(body?.personId || '').trim();
      const screenDate = String(body?.screenDate || '').trim().slice(0, 10);
      const serviceKind = normalizeThaiMedServiceKind(body?.serviceKind);
      if (!personId || !/^\d{4}-\d{2}-\d{2}$/.test(screenDate)) {
        return authResponse({ error: 'ข้อมูลไม่ครบถ้วนหรือไม่ถูกต้อง' }, 400);
      }
      if (action === 'approve' && personId.startsWith('P-')) {
        const linksMap = await loadIdentityLinksMap(url, key, [personId]);
        if (isUnlinkedTempPerson(personId, linksMap)) {
          return authResponse(
            { error: 'ยังเป็นรหัสชั่วคราว P-... ต้องขึ้นทะเบียนและออก HN ใน HOSxP ก่อน' },
            400
          );
        }
      }
      const popRes = await fetchJson(
        `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(personId)}&select=person_id,cid&limit=1`,
        { headers }
      );
      const pop = popRes.ok && Array.isArray(popRes.body) ? popRes.body[0] : null;
      const details =
        action === 'approve'
          ? {
              status: 'approved',
              screenDate,
              serviceKind,
              approvedBy: user.displayName || user.username || 'staff',
              approvedAt: new Date().toISOString(),
              maskedCid: maskCidForThaiMed(pop?.cid),
            }
          : {
              status: 'draft',
              screenDate,
              serviceKind,
              cancelledBy: user.displayName || user.username || 'staff',
              updatedAt: new Date().toISOString(),
            };

      await fetchJson(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify([
          {
            user_id: user.userId || null,
            username: user.username || 'staff',
            action: 'THAI_MED_HOSXP_SYNC',
            target_id: personId,
            details: JSON.stringify(details),
          },
        ]),
      });
      return authResponse({ ok: true, queueStatus: details.status });
    }

    if (action !== 'save') {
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
    if (summary.serviceKind === 'massage' && summary.operations.length === 0) {
      return authResponse({ error: 'กรุณาเลือกอย่างน้อย 1 หัตถการนวด/ประคบ/อบสมุนไพร' }, 400);
    }
    if (summary.serviceKind === 'herbal' && summary.herbalDrugs.length === 0) {
      return authResponse({ error: 'กรุณาเลือกอย่างน้อย 1 รายการยาสมุนไพร' }, 400);
    }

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
          serviceKind: details.serviceKind,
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
