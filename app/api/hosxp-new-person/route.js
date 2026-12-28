import { randomUUID } from 'node:crypto';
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
  HOSXP_VALID_MOOS,
  cleanCidDigits,
  normalizeMoo,
  inferSexFromTitle,
  inferDefaultPttype,
  inferDefaultOccupation,
  maskCidForAudit,
  validateNewPersonRegistration,
  evaluateNewPersonQueueReadiness,
  buildSafeProfileAuditDetails,
} from '@/lib/hosxp-new-person.mjs';
import { normalizeHouseNo, findSimilarHouses } from '@/lib/new-house-utils.mjs';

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

function computeAgeFromIso(birthIso) {
  if (!birthIso || !/^\d{4}-\d{2}-\d{2}/.test(String(birthIso))) return null;
  const [by, bm, bd] = String(birthIso).slice(0, 10).split('-').map(Number);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [ty, tm, td] = today.split('-').map(Number);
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

async function loadHosxpHousesByMoo(url, key) {
  const headers = headersFor(key);
  const houseKeySet = new Set();
  const byMooMap = new Map();
  const memberCountMap = new Map();
  const headNameMap = new Map();

  // Fetch non-temp population rows in pages so we never miss existing HOSxP houses.
  const pageSize = 5000;
  for (let offset = 0; offset < 25000; offset += pageSize) {
    const r = await fetchJson(
      `${url}/rest/v1/population?person_id=not.like.P-*&select=moo,house,fname,lname&order=person_id.asc&limit=${pageSize}&offset=${offset}`,
      { headers }
    );
    if (!r.ok || !Array.isArray(r.body) || r.body.length === 0) break;
    for (const row of r.body) {
      const m = normalizeMoo(row.moo);
      const rawHouse = String(row.house || '').trim();
      const normHouse = normalizeHouseNo(rawHouse);
      if (!m || !normHouse) continue;
      const keyStr = `${m}|${normHouse}`;
      houseKeySet.add(keyStr);
      memberCountMap.set(keyStr, (memberCountMap.get(keyStr) || 0) + 1);
      if (!headNameMap.has(keyStr)) {
        const nm = `${row.fname || ''} ${row.lname || ''}`.trim();
        if (nm) headNameMap.set(keyStr, nm);
      }
      if (!byMooMap.has(m)) byMooMap.set(m, new Map());
      const mooMap = byMooMap.get(m);
      if (!mooMap.has(normHouse)) {
        mooMap.set(normHouse, { house: rawHouse, moo: m, keyStr });
      }
    }
    if (r.body.length < pageSize) break;
  }

  // Merge authoritative HOSxP house table snapshot (includes houses with 0 prior residents in population).
  try {
    const batchRes = await fetchJson(
      `${url}/rest/v1/house_gps_batches?completed_at=not.is.null&select=id&order=captured_at.desc&limit=1`,
      { headers }
    );
    const latestBatchId =
      batchRes.ok && Array.isArray(batchRes.body) && batchRes.body[0]?.id
        ? String(batchRes.body[0].id).trim()
        : '';
    if (latestBatchId) {
      for (let offset = 0; offset < 25000; offset += pageSize) {
        const sRes = await fetchJson(
          `${url}/rest/v1/house_gps_snapshot?batch_id=eq.${encodeURIComponent(latestBatchId)}&select=moo,address&limit=${pageSize}&offset=${offset}`,
          { headers }
        );
        if (!sRes.ok || !Array.isArray(sRes.body) || sRes.body.length === 0) break;
        for (const row of sRes.body) {
          const m = normalizeMoo(row.moo);
          const rawHouse = String(row.address || '').trim();
          const normHouse = normalizeHouseNo(rawHouse);
          if (!m || !normHouse) continue;
          const keyStr = `${m}|${normHouse}`;
          houseKeySet.add(keyStr);
          if (!byMooMap.has(m)) byMooMap.set(m, new Map());
          const mooMap = byMooMap.get(m);
          if (!mooMap.has(normHouse)) {
            mooMap.set(normHouse, { house: rawHouse, moo: m, keyStr });
          }
        }
        if (sRes.body.length < pageSize) break;
      }
    }
  } catch {
    // Graceful fallback when house_gps_batches/house_gps_snapshot is unavailable.
  }

  const houseEntriesByMoo = new Map();
  for (const [m, mooMap] of byMooMap.entries()) {
    const entries = [];
    for (const item of mooMap.values()) {
      entries.push({
        house: item.house,
        moo: m,
        memberCount: memberCountMap.get(item.keyStr) || 0,
        headName: headNameMap.get(item.keyStr) || '',
      });
    }
    houseEntriesByMoo.set(m, entries);
  }

  return { houseKeySet, houseEntriesByMoo };
}

function checkHouseAgainstCache(houseCache, moo, house, residencyType) {
  const rt = String(residencyType || '3').trim();
  if (rt === '4') {
    return { houseExistsInHosxp: false, similarHouses: [] };
  }
  const m = normalizeMoo(moo);
  const norm = normalizeHouseNo(house);
  if (!m || !norm) {
    return { houseExistsInHosxp: false, similarHouses: [] };
  }
  const exists = houseCache.houseKeySet.has(`${m}|${norm}`);
  if (exists) {
    return { houseExistsInHosxp: true, similarHouses: [] };
  }
  const entries = houseCache.houseEntriesByMoo.get(m) || [];
  const similar = findSimilarHouses(house, entries, 4);
  return { houseExistsInHosxp: false, similarHouses: similar };
}

async function loadLatestActionMap(url, key, action) {
  const map = new Map();
  const r = await fetchJson(
    `${url}/rest/v1/activity_logs?action=eq.${encodeURIComponent(action)}&select=target_id,details,username,created_at&order=created_at.desc,id.desc&limit=2000`,
    { headers: headersFor(key) }
  );
  if (r.ok && Array.isArray(r.body)) {
    for (const row of r.body) {
      if (!row?.target_id || map.has(row.target_id)) continue;
      map.set(row.target_id, {
        ...parseDetails(row.details),
        loggedBy: row.username || '',
        loggedAt: row.created_at || '',
      });
    }
  }
  return map;
}

async function loadLinksMap(url, key, personIds) {
  const map = new Map();
  for (let i = 0; i < personIds.length; i += 200) {
    const chunk = personIds.slice(i, i + 200);
    const inList = chunk.map((id) => `"${String(id).replace(/"/g, '')}"`).join(',');
    const r = await fetchJson(
      `${url}/rest/v1/person_identity_links?person_id=in.(${encodeURIComponent(inList)})&select=person_id,hn,hosxp_person_id,verified_at`,
      { headers: headersFor(key) }
    );
    if (r.ok && Array.isArray(r.body)) {
      for (const row of r.body) {
        map.set(row.person_id, row);
      }
    }
  }
  return map;
}

export async function GET(request) {
  try {
    const auth = await requireStaff();
    if (auth.error) return auth.error;

    const { searchParams } = new URL(request.url);
    const action = String(searchParams.get('action') || 'queue').trim();
    if (action !== 'queue') {
      return authResponse({ error: 'ไม่รองรับคำสั่งนี้' }, 400);
    }

    const statusFilter = String(searchParams.get('status') || 'all').trim();
    const mooFilter = normalizeMoo(searchParams.get('moo') || '');
    const q = String(searchParams.get('q') || '').trim().toLowerCase();

    const { url, key } = databaseConfig(true);
    const [popRes, profileMap, queueMap, houseCache] = await Promise.all([
      fetchJson(
        `${url}/rest/v1/population?person_id=like.P-*&select=person_id,cid,title,fname,lname,birth_date,house,moo,vhv,residency_type,person_discharge_id,status_model_version,status,updated_at&order=updated_at.desc&limit=1000`,
        { headers: headersFor(key) }
      ),
      loadLatestActionMap(url, key, 'HOSXP_NEW_PERSON_PROFILE'),
      loadLatestActionMap(url, key, 'HOSXP_NEW_PERSON_QUEUE_STATUS'),
      loadHosxpHousesByMoo(url, key),
    ]);

    if (!popRes.ok) {
      return authResponse({ error: 'โหลดรายชื่อผู้ที่เพิ่มใหม่ไม่สำเร็จ' }, 502);
    }

    const rawRows = Array.isArray(popRes.body) ? popRes.body : [];
    const personIds = rawRows.map((r) => r.person_id).filter(Boolean);
    const linksMap = await loadLinksMap(url, key, personIds);

    const counts = {
      total: 0,
      ready: 0,
      needsFix: 0,
      newHouseWarning: 0,
      approved: 0,
      synced: 0,
      failed: 0,
    };

    const items = [];
    for (const p of rawRows) {
      const discharge = Number(p.person_discharge_id);
      if ([1, 2, 3].includes(discharge)) continue;
      if (Number(p.status_model_version) !== 1 && String(p.residency_type) === '4') continue;
      const linkRow = linksMap.get(p.person_id) || null;
      const savedProfile = profileMap.get(p.person_id) || {};
      const qState = queueMap.get(p.person_id) || {};
      const age = computeAgeFromIso(p.birth_date);
      const residencyType = String(savedProfile.residencyType || p.residency_type || '3').trim();
      const effectiveProfile = {
        sex: savedProfile.sex || inferSexFromTitle(p.title),
        pttype: savedProfile.pttype || inferDefaultPttype(age, residencyType),
        hospmain: savedProfile.hospmain || '',
        occupation: savedProfile.occupation || inferDefaultOccupation(age),
        residencyType,
        allowCreateNewHouse: savedProfile.allowCreateNewHouse === true || qState.allowCreateNewHouse === true,
      };

      const queueStatus = linkRow
        ? 'synced'
        : ['approved', 'failed', 'draft'].includes(qState.status)
        ? qState.status
        : 'draft';

      const { houseExistsInHosxp, similarHouses } = checkHouseAgainstCache(
        houseCache,
        p.moo,
        p.house,
        residencyType
      );
      const effectiveHouseExistsInHosxp =
        residencyType === '4'
          ? false
          : houseExistsInHosxp || queueStatus === 'synced' || Boolean(qState.houseId);
      const effectiveSimilarHouses = effectiveHouseExistsInHosxp ? [] : similarHouses;

      const readiness = evaluateNewPersonQueueReadiness({
        person: p,
        profile: effectiveProfile,
        houseExistsInHosxp: effectiveHouseExistsInHosxp,
        similarHouses: effectiveSimilarHouses,
        linked: Boolean(linkRow),
      });

      counts.total += 1;
      if (queueStatus === 'synced') counts.synced += 1;
      else if (queueStatus === 'approved') counts.approved += 1;
      else if (queueStatus === 'failed') counts.failed += 1;
      else if (readiness.readyToApprove) counts.ready += 1;
      else counts.needsFix += 1;
      if (readiness.needsNewHouseConfirm) counts.newHouseWarning += 1;

      if (mooFilter && normalizeMoo(p.moo) !== mooFilter) continue;
      if (statusFilter === 'ready' && !(queueStatus === 'draft' && readiness.readyToApprove)) continue;
      if (statusFilter === 'needs_fix' && !(queueStatus === 'draft' && !readiness.readyToApprove)) continue;
      if (['approved', 'synced', 'failed'].includes(statusFilter) && queueStatus !== statusFilter) continue;

      if (q) {
        const hay = `${p.person_id} ${p.title || ''}${p.fname || ''} ${p.lname || ''} ${cleanCidDigits(p.cid)} ${p.house || ''} ${p.moo || ''} ${p.vhv || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      items.push({
        personId: p.person_id,
        cid: cleanCidDigits(p.cid),
        maskedCid: maskCidForAudit(p.cid),
        title: p.title || '',
        fname: p.fname || '',
        lname: p.lname || '',
        name: `${p.title || ''}${p.fname || ''} ${p.lname || ''}`.trim(),
        birthDate: p.birth_date || '',
        age,
        house: p.house || '',
        moo: p.moo || '',
        vhv: p.vhv || '-',
        status: p.status || '',
        updatedAt: p.updated_at || '',
        profile: effectiveProfile,
        houseExistsInHosxp: effectiveHouseExistsInHosxp,
        similarHouses: effectiveSimilarHouses,
        queueStatus,
        approvedBy: qState.approvedBy || '',
        approvedAt: qState.approvedAt || '',
        lastError: qState.error || '',
        createdNewHouse: Boolean(qState.createdNewHouse),
        houseId: qState.houseId || null,
        hn: linkRow?.hn || '',
        hosxpPersonId: linkRow?.hosxp_person_id || '',
        readiness,
      });
    }

    return authResponse({ ok: true, counts, items });
  } catch {
    return authResponse({ error: 'โหลดคิวขึ้นทะเบียนคนใหม่ไม่สำเร็จ' }, 503);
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

    if (action === 'register') {
      const check = validateNewPersonRegistration(body);
      if (!check.ok) {
        return authResponse({ error: check.error }, 400);
      }
      const d = check.data;

      const existingRes = await fetchJson(
        `${url}/rest/v1/population?cid=eq.${encodeURIComponent(d.cid)}&select=person_id,cid,title,fname,lname,birth_date,house,moo&limit=1`,
        { headers }
      );
      if (existingRes.ok && Array.isArray(existingRes.body) && existingRes.body[0]) {
        const ex = existingRes.body[0];
        return authResponse({
          ok: true,
          status: 'existing',
          existingPerson: {
            personId: ex.person_id,
            cid: cleanCidDigits(ex.cid),
            name: `${ex.title || ''}${ex.fname || ''} ${ex.lname || ''}`.trim(),
            house: ex.house || '',
            moo: ex.moo || '',
          },
        });
      }

      const houseCache = await loadHosxpHousesByMoo(url, key);
      const { houseExistsInHosxp, similarHouses } = checkHouseAgainstCache(
        houseCache,
        d.moo,
        d.house,
        d.residencyType
      );

      const nowIso = new Date().toISOString();
      const personId = `P-${randomUUID()}`;
      const popPayload = {
        person_id: personId,
        cid: d.cid,
        title: d.title,
        fname: d.fname,
        lname: d.lname,
        birth_date: d.birthDate,
        house: d.house,
        moo: d.moo,
        relation: 'ผู้อาศัย',
        residency_type: d.residencyType,
        person_discharge_id: '9',
        status_model_version: 1,
        status: 'Active',
        chronic: '-',
        vhv: d.vhv,
        updated_at: nowIso,
      };

      const insRes = await fetchJson(`${url}/rest/v1/population`, {
        method: 'POST',
        headers: headersFor(key, { Prefer: 'return=representation' }),
        body: JSON.stringify([popPayload]),
      });
      if (!insRes.ok) {
        return authResponse({ error: 'บันทึกบุคคลใหม่เข้า Supabase ไม่สำเร็จ' }, 409);
      }

      // Best-effort registration tracker entry
      await fetchJson(`${url}/rest/v1/person_registration_requests`, {
        method: 'POST',
        headers,
        body: JSON.stringify([
          {
            person_id: personId,
            requested_by: user.userId || user.username || 'staff',
          },
        ]),
      }).catch(() => {});

      const profileDetails = buildSafeProfileAuditDetails({
        data: d,
        source: body?.source || 'web_register',
        allowCreateNewHouse: d.allowCreateNewHouse,
      });

      const logsToInsert = [
        {
          user_id: user.userId || null,
          username: user.username || 'staff',
          action: 'HOSXP_NEW_PERSON_PROFILE',
          target_id: personId,
          details: JSON.stringify(profileDetails),
        },
      ];

      let queueStatus = 'draft';
      let approvalWarning = '';
      if (body?.approveNow === true) {
        const readiness = evaluateNewPersonQueueReadiness({
          person: popPayload,
          profile: d,
          houseExistsInHosxp,
          similarHouses,
          linked: false,
        });
        if (readiness.readyToApprove) {
          queueStatus = 'approved';
          logsToInsert.push({
            user_id: user.userId || null,
            username: user.username || 'staff',
            action: 'HOSXP_NEW_PERSON_QUEUE_STATUS',
            target_id: personId,
            details: JSON.stringify({
              status: 'approved',
              approvedBy: user.displayName || user.username || 'staff',
              approvedAt: nowIso,
              allowCreateNewHouse: d.allowCreateNewHouse,
              maskedCid: maskCidForAudit(d.cid),
            }),
          });
        } else {
          approvalWarning = readiness.blockers[0]?.message || '';
        }
      }

      await fetchJson(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify(logsToInsert),
      }).catch(() => {});

      return authResponse({
        ok: true,
        status: 'created',
        personId,
        cid: d.cid,
        name: `${d.title}${d.fname} ${d.lname}`.trim(),
        houseExistsInHosxp,
        similarHouses,
        queueStatus,
        approvalWarning,
      });
    }

    if (action === 'update_profile') {
      const personId = String(body?.personId || '').trim();
      if (!personId.startsWith('P-')) {
        return authResponse({ error: 'แก้ไขได้เฉพาะรายชื่อเพิ่มใหม่ (P-...)' }, 400);
      }

      const curRes = await fetchJson(
        `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(personId)}&select=*&limit=1`,
        { headers }
      );
      const current = curRes.ok && Array.isArray(curRes.body) ? curRes.body[0] : null;
      if (!current) {
        return authResponse({ error: 'ไม่พบรายชื่อนี้ในระบบ' }, 404);
      }

      const check = validateNewPersonRegistration({
        cid: body?.cid ?? current.cid,
        title: body?.title ?? current.title,
        fname: body?.fname ?? current.fname,
        lname: body?.lname ?? current.lname,
        birthDate: body?.birthDate ?? body?.birth_date ?? current.birth_date,
        sex: body?.sex,
        residencyType: body?.residencyType ?? current.residency_type,
        pttype: body?.pttype,
        hospmain: body?.hospmain,
        occupation: body?.occupation,
        moo: body?.moo ?? current.moo,
        house: body?.house ?? current.house,
        vhv: body?.vhv ?? current.vhv,
        allowCreateNewHouse: body?.allowCreateNewHouse === true,
      });
      if (!check.ok) {
        return authResponse({ error: check.error }, 400);
      }
      const d = check.data;

      const patchRes = await fetchJson(
        `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(personId)}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            title: d.title,
            fname: d.fname,
            lname: d.lname,
            birth_date: d.birthDate,
            house: d.house,
            moo: d.moo,
            vhv: d.vhv,
            residency_type: d.residencyType,
            updated_at: new Date().toISOString(),
          }),
        }
      );
      if (!patchRes.ok) {
        return authResponse({ error: 'อัปเดตข้อมูลไม่สำเร็จ' }, 502);
      }

      const profileDetails = buildSafeProfileAuditDetails({
        data: d,
        source: 'queue_edit',
        allowCreateNewHouse: d.allowCreateNewHouse,
      });
      await fetchJson(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify([
          {
            user_id: user.userId || null,
            username: user.username || 'staff',
            action: 'HOSXP_NEW_PERSON_PROFILE',
            target_id: personId,
            details: JSON.stringify(profileDetails),
          },
        ]),
      }).catch(() => {});

      return authResponse({ ok: true });
    }

    if (action === 'approve') {
      const personId = String(body?.personId || '').trim();
      if (!personId.startsWith('P-')) {
        return authResponse({ error: 'อนุมัติได้เฉพาะรายชื่อเพิ่มใหม่ (P-...)' }, 400);
      }

      const [curRes, profileMap, houseCache, linksMap] = await Promise.all([
        fetchJson(
          `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(personId)}&select=*&limit=1`,
          { headers }
        ),
        loadLatestActionMap(url, key, 'HOSXP_NEW_PERSON_PROFILE'),
        loadHosxpHousesByMoo(url, key),
        loadLinksMap(url, key, [personId]),
      ]);
      const current = curRes.ok && Array.isArray(curRes.body) ? curRes.body[0] : null;
      if (!current) {
        return authResponse({ error: 'ไม่พบรายชื่อนี้ในระบบ' }, 404);
      }

      const savedProfile = profileMap.get(personId) || {};
      const age = computeAgeFromIso(current.birth_date);
      const residencyType = String(body?.residencyType ?? savedProfile.residencyType ?? current.residency_type ?? '3').trim();
      const effectiveProfile = {
        sex: String(body?.sex ?? savedProfile.sex ?? inferSexFromTitle(current.title)).trim(),
        pttype: String(body?.pttype ?? savedProfile.pttype ?? inferDefaultPttype(age, residencyType)).trim().toUpperCase(),
        hospmain: String(body?.hospmain ?? savedProfile.hospmain ?? '').replace(/\D/g, ''),
        occupation: String(body?.occupation ?? savedProfile.occupation ?? inferDefaultOccupation(age)).trim(),
        residencyType,
        allowCreateNewHouse:
          body?.allowCreateNewHouse !== undefined
            ? body.allowCreateNewHouse === true
            : savedProfile.allowCreateNewHouse === true,
      };

      const { houseExistsInHosxp, similarHouses } = checkHouseAgainstCache(
        houseCache,
        current.moo,
        current.house,
        residencyType
      );
      const readiness = evaluateNewPersonQueueReadiness({
        person: current,
        profile: effectiveProfile,
        houseExistsInHosxp,
        similarHouses,
        linked: linksMap.has(personId),
      });

      if (!readiness.readyToApprove) {
        return authResponse(
          {
            ok: false,
            error: readiness.blockers[0]?.message || 'ข้อมูลยังไม่พร้อมอนุมัติ',
            code: readiness.blockers[0]?.code || 'NOT_READY',
            blockers: readiness.blockers,
            similarHouses,
          },
          409
        );
      }

      if (residencyType !== current.residency_type) {
        await fetchJson(
          `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(personId)}`,
          {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ residency_type: residencyType, updated_at: new Date().toISOString() }),
          }
        ).catch(() => {});
      }

      const nowIso = new Date().toISOString();
      const logsToInsert = [
        {
          user_id: user.userId || null,
          username: user.username || 'staff',
          action: 'HOSXP_NEW_PERSON_PROFILE',
          target_id: personId,
          details: JSON.stringify(
            buildSafeProfileAuditDetails({
              data: { cid: current.cid, ...effectiveProfile },
              source: 'queue_approve',
              allowCreateNewHouse: effectiveProfile.allowCreateNewHouse,
            })
          ),
        },
        {
          user_id: user.userId || null,
          username: user.username || 'staff',
          action: 'HOSXP_NEW_PERSON_QUEUE_STATUS',
          target_id: personId,
          details: JSON.stringify({
            status: 'approved',
            approvedBy: user.displayName || user.username || 'staff',
            approvedAt: nowIso,
            allowCreateNewHouse: effectiveProfile.allowCreateNewHouse,
            maskedCid: maskCidForAudit(current.cid),
          }),
        },
      ];

      await fetchJson(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify(logsToInsert),
      });

      return authResponse({ ok: true, queueStatus: 'approved' });
    }

    if (action === 'cancel_approval') {
      const personId = String(body?.personId || '').trim();
      if (!personId.startsWith('P-')) {
        return authResponse({ error: 'รหัสบุคคลไม่ถูกต้อง' }, 400);
      }
      await fetchJson(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify([
          {
            user_id: user.userId || null,
            username: user.username || 'staff',
            action: 'HOSXP_NEW_PERSON_QUEUE_STATUS',
            target_id: personId,
            details: JSON.stringify({
              status: 'draft',
              cancelledBy: user.displayName || user.username || 'staff',
              updatedAt: new Date().toISOString(),
            }),
          },
        ]),
      });
      return authResponse({ ok: true, queueStatus: 'draft' });
    }

    return authResponse({ error: 'ไม่รองรับคำสั่งนี้' }, 400);
  } catch {
    return authResponse({ error: 'เกิดข้อผิดพลาดในการดำเนินการ' }, 503);
  }
}
