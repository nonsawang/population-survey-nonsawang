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
  REFERRAL_STAGE_MAP,
  generateReferralRefNo,
  maskCidForReferralAudit,
  buildReferralAuditDetails,
  buildReferralFollowupAuditDetails,
  buildReferralTrackerRow,
  currentBangkokTodayIso,
} from '@/lib/screening-referral.mjs';
import { normalizeFitResult } from '@/lib/fit-screening-hosxp.mjs';
import { normalizeVirusResult } from '@/lib/hep-screening-hosxp.mjs';
import { isUnlinkedTempPerson, loadIdentityLinksMap } from '@/lib/identity-links-server.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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

async function requireRole(allowedRoles) {
  const token = await getSessionToken();
  if (!token) return { error: authResponse({ error: 'กรุณาเข้าสู่ระบบ' }, 401) };
  const user = await currentUser(token);
  if (!user || !allowedRoles.includes(user.role)) {
    return { error: authResponse({ error: 'ไม่มีสิทธิ์เข้าถึงข้อมูลนี้' }, 403) };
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

async function fetchAllPages(url, basePath, headers, pageSize = 1000, maxPages = 10) {
  const all = [];
  let offset = 0;
  for (let i = 0; i < maxPages; i += 1) {
    const sep = basePath.includes('?') ? '&' : '?';
    const res = await fetchJson(`${url}${basePath}${sep}limit=${pageSize}&offset=${offset}`, {
      headers,
    });
    if (!res.ok) return { ok: false, rows: [] };
    const chunk = Array.isArray(res.body) ? res.body : [];
    if (chunk.length === 0) break;
    all.push(...chunk);
    if (chunk.length < pageSize) break;
    offset += pageSize;
  }
  return { ok: true, rows: all };
}

function buildLatestByTypePerson(rows) {
  const map = new Map();
  for (const row of rows || []) {
    const pid = String(row?.target_id || '').trim();
    if (!pid) continue;
    const d = parseDetails(row.details);
    const type = String(d.type || '').toUpperCase();
    if (!['FIT', 'HEP'].includes(type)) continue;
    const key = `${type}:${pid}`;
    if (map.has(key)) continue;
    map.set(key, {
      ...d,
      type,
      loggedBy: row.username || '',
      issuedBy: row.username || '',
      updatedBy: row.username || '',
      createdAt: row.created_at || '',
    });
  }
  return map;
}

const OVERDUE_SORT_RANK = {
  critical: 0,
  missed_appt: 1,
  warning: 2,
  none: 3,
};

async function handleTrackerGet(request, url, headers) {
  const { searchParams } = new URL(request.url);
  const typeFilter = String(searchParams.get('type') || 'all').trim().toUpperCase();
  const stageFilter = String(searchParams.get('stage') || 'all').trim();
  const overdueOnly = ['1', 'true'].includes(String(searchParams.get('overdueOnly') || '').trim().toLowerCase());
  const mooFilter = String(searchParams.get('moo') || '').trim();
  const qNorm = String(searchParams.get('q') || '')
    .trim()
    .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
    .toLowerCase();

  const [
    fitHistRes,
    fitPopRes,
    hepPopRes,
    hepDetailRes,
    annualRes,
    issuedRes,
    followupRes,
    referSyncRes,
  ] = await Promise.all([
    fetchAllPages(
      url,
      '/rest/v1/screening_history?kpi=eq.FOBT&select=id,person_id,result,screen_date,recorded_at&order=recorded_at.desc,id.desc',
      headers,
      1000,
      8
    ),
    fetchAllPages(
      url,
      '/rest/v1/population?fobt_screen=not.is.null&select=person_id,cid,title,fname,lname,birth_date,moo,house,vhv,chronic,fobt_screen,fobt_date',
      headers,
      1000,
      8
    ),
    fetchAllPages(
      url,
      '/rest/v1/population?hep_screen=not.is.null&select=person_id,cid,title,fname,lname,birth_date,moo,house,vhv,chronic,hep_screen,hep_date',
      headers,
      1000,
      8
    ),
    fetchAllPages(
      url,
      '/rest/v1/activity_logs?action=eq.HEP_SCREENING_DETAIL&select=target_id,details,created_at&order=created_at.desc,id.desc',
      headers,
      1000,
      5
    ),
    fetchAllPages(
      url,
      '/rest/v1/annual_health_screenings_2570?fiscal_year=eq.2570&select=person_id,screen_date,form_data,updated_at',
      headers,
      1000,
      5
    ).catch(() => ({ ok: false, rows: [] })),
    fetchAllPages(
      url,
      '/rest/v1/activity_logs?action=eq.SCREENING_REFERRAL_ISSUED&select=target_id,username,details,created_at&order=created_at.desc,id.desc',
      headers,
      1000,
      4
    ),
    fetchAllPages(
      url,
      '/rest/v1/activity_logs?action=eq.SCREENING_REFERRAL_FOLLOWUP&select=target_id,username,details,created_at&order=created_at.desc,id.desc',
      headers,
      1000,
      4
    ),
    fetchAllPages(
      url,
      '/rest/v1/activity_logs?action=eq.SCREENING_REFERRAL_HOSXP_SYNC&select=target_id,username,details,created_at&order=created_at.desc,id.desc',
      headers,
      1000,
      4
    ),
  ]);

  if (!fitHistRes.ok || !fitPopRes.ok || !hepPopRes.ok) {
    return authResponse({ ok: false, error: 'โหลดข้อมูลทะเบียนติดตามส่งต่อไม่สำเร็จ' }, 503);
  }

  const popById = new Map();
  for (const r of [...fitPopRes.rows, ...hepPopRes.rows]) {
    const pid = String(r.person_id || '').trim();
    if (pid) popById.set(pid, r);
  }

  // Positive FIT cases (latest record per person must be ผิดปกติ)
  const latestFitByPid = new Map();
  for (const h of fitHistRes.rows) {
    const pid = String(h.person_id || '').trim();
    if (!pid || latestFitByPid.has(pid)) continue;
    const norm = normalizeFitResult(h.result);
    if (!norm) continue;
    latestFitByPid.set(pid, {
      result: norm,
      screenDate: String(h.screen_date || '').trim().slice(0, 10),
    });
  }
  const positiveFitMap = new Map();
  for (const [pid, rec] of latestFitByPid.entries()) {
    if (rec.result === 'ผิดปกติ') positiveFitMap.set(pid, rec);
  }
  for (const p of fitPopRes.rows) {
    const pid = String(p.person_id || '').trim();
    if (!pid || latestFitByPid.has(pid)) continue;
    if (normalizeFitResult(p.fobt_screen) === 'ผิดปกติ') {
      positiveFitMap.set(pid, {
        result: 'ผิดปกติ',
        screenDate: String(p.fobt_date || '').trim().slice(0, 10),
      });
    }
  }

  // Positive HEP cases (merge HEP_SCREENING_DETAIL + annual S4 + legacy population.hep_screen)
  const hepDetailMap = new Map();
  for (const row of hepDetailRes.rows) {
    const pid = String(row.target_id || '').trim();
    if (!pid || hepDetailMap.has(pid)) continue;
    const d = parseDetails(row.details);
    const hbv = normalizeVirusResult(d.hbvResult);
    const hcv = normalizeVirusResult(d.hcvResult);
    if (!hbv && !hcv) continue;
    hepDetailMap.set(pid, {
      hbv,
      hcv,
      screenDate: String(d.screenDate || String(row.created_at || '').slice(0, 10)).trim().slice(0, 10),
    });
  }

  const annualHepMap = new Map();
  if (annualRes.ok) {
    for (const r of annualRes.rows) {
      const pid = String(r.person_id || '').trim();
      if (!pid || annualHepMap.has(pid)) continue;
      const s4 = r.form_data?.s4 || {};
      const hbv = normalizeVirusResult(s4.hbvResult);
      const hcv = normalizeVirusResult(s4.hbcResult ?? s4.hcvResult);
      if (!hbv && !hcv) continue;
      annualHepMap.set(pid, {
        hbv,
        hcv,
        screenDate: String(r.screen_date || r.form_data?.screenDate || '').trim().slice(0, 10),
      });
    }
  }

  const hepUnionIds = new Set([
    ...hepDetailMap.keys(),
    ...annualHepMap.keys(),
    ...hepPopRes.rows.map((p) => String(p.person_id || '').trim()).filter(Boolean),
  ]);
  const positiveHepMap = new Map();
  for (const pid of hepUnionIds) {
    const detail = hepDetailMap.get(pid);
    const s4 = annualHepMap.get(pid);
    const pop = popById.get(pid);
    const hbv = detail?.hbv || s4?.hbv || '';
    const hcv = detail?.hcv || s4?.hcv || '';
    const legacyPos = normalizeVirusResult(pop?.hep_screen) === 'positive';
    if (hbv === 'positive' || hcv === 'positive' || (!hbv && !hcv && legacyPos)) {
      positiveHepMap.set(pid, {
        hbv,
        hcv,
        screenDate: detail?.screenDate || s4?.screenDate || String(pop?.hep_date || '').trim().slice(0, 10),
      });
    }
  }

  // Hydrate any missing population rows
  const neededIds = [...new Set([...positiveFitMap.keys(), ...positiveHepMap.keys()])];
  const missingIds = neededIds.filter((id) => !popById.has(id));
  for (let i = 0; i < missingIds.length; i += 100) {
    const chunk = missingIds.slice(i, i + 100);
    const inList = chunk.map((id) => `"${id.replace(/"/g, '')}"`).join(',');
    const pRes = await fetchJson(
      `${url}/rest/v1/population?person_id=in.(${encodeURIComponent(inList)})&select=person_id,cid,title,fname,lname,birth_date,moo,house,vhv,chronic`,
      { headers }
    );
    if (pRes.ok && Array.isArray(pRes.body)) {
      for (const r of pRes.body) {
        const pid = String(r.person_id || '').trim();
        if (pid) popById.set(pid, r);
      }
    }
  }

  const issuedMap = buildLatestByTypePerson(issuedRes.rows);
  const followupMap = buildLatestByTypePerson(followupRes.rows);
  const referSyncMap = buildLatestByTypePerson(referSyncRes.rows);
  const linksMap = await loadIdentityLinksMap(url, headers.apikey, allPids);
  const todayIso = currentBangkokTodayIso();

  const allRows = [];
  for (const [pid, fit] of positiveFitMap.entries()) {
    const person = popById.get(pid) || { person_id: pid };
    const k = `FIT:${pid}`;
    allRows.push({
      ...buildReferralTrackerRow({
        type: 'FIT',
        person,
        screenDate: fit.screenDate,
        issuedLog: issuedMap.get(k) || null,
        followupLog: followupMap.get(k) || null,
        todayIso,
      }),
      linkedHn: linksMap.get(pid)?.hn || '',
      isUnlinkedTemp: isUnlinkedTempPerson(pid, linksMap),
      hosxpRefer: referSyncMap.get(k) || null,
    });
  }
  for (const [pid, hep] of positiveHepMap.entries()) {
    const person = popById.get(pid) || { person_id: pid };
    const k = `HEP:${pid}`;
    allRows.push({
      ...buildReferralTrackerRow({
        type: 'HEP',
        person,
        screenDate: hep.screenDate,
        hbvResult: hep.hbv,
        hcvResult: hep.hcv,
        issuedLog: issuedMap.get(k) || null,
        followupLog: followupMap.get(k) || null,
        todayIso,
      }),
      linkedHn: linksMap.get(pid)?.hn || '',
      isUnlinkedTemp: isUnlinkedTempPerson(pid, linksMap),
      hosxpRefer: referSyncMap.get(k) || null,
    });
  }

  const summary = {
    total: allRows.length,
    fitCount: 0,
    hepCount: 0,
    detected: 0,
    slipIssued: 0,
    appointed: 0,
    confirmed: 0,
    treated: 0,
    declined: 0,
    overdueCount: 0,
    overdue14: 0,
    overdue30: 0,
    missedAppt: 0,
  };
  const villageSet = new Set();

  for (const r of allRows) {
    if (r.type === 'FIT') summary.fitCount += 1;
    else summary.hepCount += 1;
    if (r.stage === 'detected') summary.detected += 1;
    else if (r.stage === 'slip_issued') summary.slipIssued += 1;
    else if (r.stage === 'appointed') summary.appointed += 1;
    else if (r.stage === 'confirmed') summary.confirmed += 1;
    else if (r.stage === 'treated') summary.treated += 1;
    else if (r.stage === 'declined') summary.declined += 1;
    if (r.overdue?.level && r.overdue.level !== 'none') {
      summary.overdueCount += 1;
      if (r.overdue.level === 'critical') summary.overdue30 += 1;
      else if (r.overdue.level === 'missed_appt') summary.missedAppt += 1;
      else if (r.overdue.level === 'warning') summary.overdue14 += 1;
    }
    if (r.moo && r.moo !== '-') villageSet.add(r.moo);
  }

  const filtered = allRows.filter((r) => {
    if (typeFilter !== 'ALL' && ['FIT', 'HEP'].includes(typeFilter) && r.type !== typeFilter) {
      return false;
    }
    if (stageFilter === 'in_progress' && !['slip_issued', 'appointed'].includes(r.stage)) {
      return false;
    }
    if (stageFilter !== 'all' && stageFilter !== 'in_progress' && r.stage !== stageFilter) {
      return false;
    }
    if (overdueOnly && r.overdue?.level === 'none') {
      return false;
    }
    if (mooFilter && r.moo !== mooFilter) {
      return false;
    }
    if (qNorm) {
      const hay = `${r.fullname} ${r.house} ${r.moo} ${r.vhv} ${r.refNo} ${r.personId} ${r.resultSummary}`.toLowerCase();
      if (!hay.includes(qNorm)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const ra = OVERDUE_SORT_RANK[a.overdue?.level || 'none'] ?? 3;
    const rb = OVERDUE_SORT_RANK[b.overdue?.level || 'none'] ?? 3;
    if (ra !== rb) return ra - rb;
    return String(b.screenDate || '').localeCompare(String(a.screenDate || ''));
  });

  const villages = [...villageSet].sort((a, b) => {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    return a.localeCompare(b, 'th');
  });

  return authResponse({ ok: true, summary, villages, items: filtered });
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const action = String(searchParams.get('action') || '').trim();
    const { url, key } = databaseConfig(true);
    const headers = headersFor(key);

    if (action === 'tracker') {
      const auth = await requireRole(['staff', 'admin', 'manager']);
      if (auth.error) return auth.error;
      return await handleTrackerGet(request, url, headers);
    }

    const auth = await requireRole(['staff', 'admin']);
    if (auth.error) return auth.error;

    const personId = String(searchParams.get('personId') || '').trim();
    const typeFilter = String(searchParams.get('type') || '').trim().toUpperCase();

    if (!personId) {
      return authResponse({ error: 'กรุณาระบุรหัสบุคคล' }, 400);
    }

    const [popRes, logRes] = await Promise.all([
      fetchJson(
        `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(personId)}&select=person_id,title,fname,lname,birth_date,house,moo,chronic,vhv&limit=1`,
        { headers }
      ),
      fetchJson(
        `${url}/rest/v1/activity_logs?action=eq.SCREENING_REFERRAL_ISSUED&target_id=eq.${encodeURIComponent(personId)}&select=id,username,details,created_at&order=created_at.desc,id.desc&limit=10`,
        { headers }
      ),
    ]);

    const person = popRes.ok && Array.isArray(popRes.body) ? popRes.body[0] || null : null;
    const history = (logRes.ok && Array.isArray(logRes.body) ? logRes.body : [])
      .map((row) => ({
        id: row.id,
        issuedBy: row.username || '',
        createdAt: row.created_at || '',
        ...parseDetails(row.details),
      }))
      .filter((item) => !typeFilter || item.type === typeFilter);

    return authResponse({ ok: true, person, history });
  } catch {
    return authResponse({ error: 'โหลดข้อมูลใบส่งตัวไม่สำเร็จ' }, 503);
  }
}

export async function POST(request) {
  if (!sameOrigin(request) || isReadOnly()) {
    return authResponse({ error: 'ไม่อนุญาตให้ทำรายการนี้' }, 403);
  }

  try {
    const auth = await requireRole(['staff', 'admin']);
    if (auth.error) return auth.error;
    const { user } = auth;

    let body;
    try {
      body = await readBody(request, 4096);
    } catch {
      return authResponse({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400);
    }

    const action = String(body?.action || '').trim();
    const personId = String(body?.personId || '').trim();
    const type = String(body?.type || '').trim().toUpperCase();
    if (!personId || !['FIT', 'HEP'].includes(type)) {
      return authResponse({ error: 'ข้อมูลไม่ครบถ้วนหรือไม่ถูกต้อง' }, 400);
    }

    const { url, key } = databaseConfig(true);
    const headers = headersFor(key);

    const popRes = await fetchJson(
      `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(personId)}&select=person_id,cid&limit=1`,
      { headers }
    );
    const popRow = popRes.ok && Array.isArray(popRes.body) ? popRes.body[0] : null;

    if (action === 'issue') {
      const refNo = generateReferralRefNo(type);
      const details = buildReferralAuditDetails({
        type,
        refNo,
        personId,
        cid: popRow?.cid || body?.cid || '',
        screenDate: body?.screenDate || '',
        appointmentDate: body?.appointmentDate || '',
        appointmentTime: body?.appointmentTime || '',
        hbvPositive: body?.hbvPositive === true,
        hcvPositive: body?.hcvPositive === true,
        hasChronic: Boolean(body?.hasChronic),
        hasMedications: Boolean(body?.hasMedications),
        previousDoctor: body?.previousDoctor || '',
      });

      await fetchJson(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify([
          {
            user_id: user.userId || null,
            username: user.username || 'staff',
            action: 'SCREENING_REFERRAL_ISSUED',
            target_id: personId,
            details: JSON.stringify(details),
          },
        ]),
      });

      return authResponse({
        ok: true,
        refNo,
        issuedAt: details.issuedAt,
      });
    }

    if (action === 'update_followup') {
      const stage = String(body?.stage || '').trim();
      if (!REFERRAL_STAGE_MAP[stage]) {
        return authResponse({ error: 'สถานะการติดตามไม่ถูกต้อง' }, 400);
      }

      const followup = buildReferralFollowupAuditDetails({
        type,
        personId,
        cid: popRow?.cid || '',
        stage,
        appointmentDate: body?.appointmentDate || '',
        confirmDate: body?.confirmDate || '',
        confirmOutcome: body?.confirmOutcome || '',
        treatmentNote: body?.treatmentNote || '',
        patientPhone: body?.patientPhone || '',
      });

      await fetchJson(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify([
          {
            user_id: user.userId || null,
            username: user.username || 'staff',
            action: 'SCREENING_REFERRAL_FOLLOWUP',
            target_id: personId,
            details: JSON.stringify(followup),
          },
        ]),
      });

      return authResponse({ ok: true, followup });
    }

    if (action === 'approve_hosxp_referout') {
      if (personId.startsWith('P-')) {
        const linksMap = await loadIdentityLinksMap(url, key, [personId]);
        if (isUnlinkedTempPerson(personId, linksMap)) {
          return authResponse(
            { error: 'ยังเป็นรหัสชั่วคราว P-... ต้องขึ้นทะเบียนและออก HN ใน HOSxP ก่อนส่ง referout' },
            400
          );
        }
      }
      const details = {
        type,
        status: 'approved',
        approvedBy: user.displayName || user.username || 'staff',
        approvedAt: new Date().toISOString(),
        maskedCid: maskCidForReferralAudit(popRow?.cid || ''),
      };
      await fetchJson(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify([
          {
            user_id: user.userId || null,
            username: user.username || 'staff',
            action: 'SCREENING_REFERRAL_HOSXP_SYNC',
            target_id: personId,
            details: JSON.stringify(details),
          },
        ]),
      });
      return authResponse({ ok: true, hosxpRefer: details });
    }

    if (action === 'cancel_hosxp_referout') {
      const details = {
        type,
        status: 'cancelled',
        cancelledBy: user.displayName || user.username || 'staff',
        cancelledAt: new Date().toISOString(),
      };
      await fetchJson(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify([
          {
            user_id: user.userId || null,
            username: user.username || 'staff',
            action: 'SCREENING_REFERRAL_HOSXP_SYNC',
            target_id: personId,
            details: JSON.stringify(details),
          },
        ]),
      });
      return authResponse({ ok: true, hosxpRefer: details });
    }

    return authResponse({ error: 'ไม่รองรับคำสั่งนี้' }, 400);
  } catch {
    return authResponse({ error: 'บันทึกข้อมูลใบส่งตัวไม่สำเร็จ' }, 503);
  }
}
