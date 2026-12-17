import {
  authResponse,
  currentUser,
  databaseConfig,
  sameOrigin,
  readBody,
  isReadOnly,
  readOnlyResponse,
  getSessionToken,
} from '@/lib/server-auth';
import { assessFitScreeningForHosxp, normalizeFitResult } from '@/lib/fit-screening-hosxp.mjs';

export const dynamic = 'force-dynamic';

const ACTION_ERROR_MESSAGES = {
  FIT_CHANGED_REFRESH: 'ผลตรวจมีการเปลี่ยนแปลง กรุณารีเฟรชคิวและตรวจสอบใหม่',
  FIT_DATE_ALREADY_PREPARED: 'มีรายการ FIT ของคนนี้ในวันเดียวกันเตรียมไว้แล้ว',
  FIT_APPROVAL_REQUIRED: 'ยังไม่ได้อนุมัติผลคัดกรอง',
  INVALID_FIT_EVENT: 'รายการนี้ยังไม่พร้อมเตรียม FIT (ต้องมีผลปกติ/ผิดปกติ และวันที่ถูกต้อง)',
  STAFF_REQUIRED: 'เฉพาะเจ้าหน้าที่หรือผู้ดูแลระบบเท่านั้น',
};

function mapRpcError(rawMessage) {
  const msg = String(rawMessage || '');
  const matched = Object.keys(ACTION_ERROR_MESSAGES).find((k) => msg.includes(k));
  return matched ? ACTION_ERROR_MESSAGES[matched] : 'อนุมัติหรือเตรียมรายการ FIT ไม่สำเร็จ';
}

async function fetchAllPages(url, basePath, headers, pageSize = 1000, maxPages = 10) {
  const all = [];
  let offset = 0;
  for (let i = 0; i < maxPages; i += 1) {
    const sep = basePath.includes('?') ? '&' : '?';
    const res = await fetch(`${url}${basePath}${sep}limit=${pageSize}&offset=${offset}`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return { ok: false, rows: [] };
    const chunk = await res.json().catch(() => []);
    if (!Array.isArray(chunk) || chunk.length === 0) break;
    all.push(...chunk);
    if (chunk.length < pageSize) break;
    offset += pageSize;
  }
  return { ok: true, rows: all };
}

async function callRpc(url, key, token, name, body) {
  const res = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'x-app-session': token,
    },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.message || payload?.error || 'RPC_FAILED');
  }
  return payload;
}

export async function GET(request) {
  try {
    const user = await currentUser();
    if (!user) return authResponse({ ok: false, error: 'กรุณาเข้าสู่ระบบ' }, 401);
    if (!['admin', 'staff', 'manager'].includes(user.role)) {
      return authResponse(
        { ok: false, error: 'ข้อมูลคิวตรวจ FIT Test สำหรับเจ้าหน้าที่เท่านั้น' },
        403
      );
    }

    const { url, key } = databaseConfig(true);
    const headers = { apikey: key, Authorization: `Bearer ${key}` };

    const searchParams = request?.url
      ? new URL(request.url).searchParams
      : new URLSearchParams();
    const statusFilter = String(searchParams.get('status') || 'all').trim();
    const resultFilter = String(searchParams.get('result') || 'all').trim();
    const mooFilter = String(searchParams.get('moo') || '').trim();
    const dateFrom = String(searchParams.get('dateFrom') || '').trim();
    const dateTo = String(searchParams.get('dateTo') || '').trim();
    const qNorm = String(searchParams.get('q') || '')
      .trim()
      .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
      .toLowerCase();

    const [histRes, popRes] = await Promise.all([
      fetchAllPages(
        url,
        '/rest/v1/screening_history?kpi=eq.FOBT&select=id,person_id,result,screen_date,source,recorded_at&order=recorded_at.desc,id.desc',
        headers,
        1000,
        10
      ),
      fetchAllPages(
        url,
        '/rest/v1/population?fobt_screen=not.is.null&select=person_id,cid,title,fname,lname,birth_date,moo,house,vhv,fobt_screen,fobt_date',
        headers,
        1000,
        10
      ),
    ]);

    if (!histRes.ok || !popRes.ok) {
      return authResponse({ ok: false, error: 'โหลดข้อมูลคิว FIT Test ไม่สำเร็จ' }, 503);
    }

    const latestHistByPid = new Map();
    for (const h of histRes.rows) {
      const pid = String(h.person_id || '').trim();
      if (!pid || latestHistByPid.has(pid)) continue;
      if (!normalizeFitResult(h.result)) continue;
      latestHistByPid.set(pid, h);
    }

    const popById = new Map();
    const unionIds = new Set([...latestHistByPid.keys()]);
    for (const p of popRes.rows) {
      const pid = String(p.person_id || '').trim();
      if (!pid) continue;
      if (normalizeFitResult(p.fobt_screen) || unionIds.has(pid)) {
        popById.set(pid, p);
        unionIds.add(pid);
      }
    }

    const missingPopIds = [...unionIds].filter((id) => !popById.has(id));
    for (let i = 0; i < missingPopIds.length; i += 100) {
      const chunk = missingPopIds.slice(i, i + 100);
      const encodedIds = chunk.map((id) => `"${id.replace(/"/g, '')}"`).join(',');
      const pq = new URLSearchParams({
        person_id: `in.(${encodedIds})`,
        select: 'person_id,cid,title,fname,lname,birth_date,moo,house,vhv,fobt_screen,fobt_date',
      });
      const pRes = await fetch(`${url}/rest/v1/population?${pq}`, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (pRes.ok) {
        const rows = await pRes.json().catch(() => []);
        for (const r of Array.isArray(rows) ? rows : []) {
          const pid = String(r.person_id || '').trim();
          if (pid) popById.set(pid, r);
        }
      }
    }

    const histIds = [...latestHistByPid.values()].map((h) => h.id).filter(Boolean);
    const reviewMap = new Map();
    const prepMap = new Map();
    const prepIds = [];

    for (let i = 0; i < histIds.length; i += 100) {
      const chunk = histIds.slice(i, i + 100);
      const encoded = chunk.map((id) => `"${String(id).replace(/"/g, '')}"`).join(',');
      const [revRes, prepRes] = await Promise.all([
        fetch(
          `${url}/rest/v1/screening_review?history_id=in.(${encoded})&select=history_id,approved_at`,
          { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
        ),
        fetch(
          `${url}/rest/v1/hosxp_fit_preparations?history_id=in.(${encoded})&select=id,history_id,person_id,screen_date,payload,prepared_at,state`,
          { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
        ),
      ]);
      if (revRes.ok) {
        const revs = await revRes.json().catch(() => []);
        for (const r of Array.isArray(revs) ? revs : []) {
          reviewMap.set(r.history_id, r);
        }
      }
      if (prepRes.ok) {
        const preps = await prepRes.json().catch(() => []);
        for (const pr of Array.isArray(preps) ? preps : []) {
          prepMap.set(pr.history_id, pr);
          if (pr.id) prepIds.push(pr.id);
        }
      }
    }

    const importMap = new Map();
    const intentMap = new Map();
    const closureIds = [];

    for (let i = 0; i < prepIds.length; i += 100) {
      const chunk = prepIds.slice(i, i + 100);
      const encoded = chunk.map((id) => `"${String(id).replace(/"/g, '')}"`).join(',');
      const [impRes, intRes] = await Promise.all([
        fetch(
          `${url}/rest/v1/hosxp_fit_import_results?preparation_id=in.(${encoded})&select=preparation_id,vn,lab_order_number,import_status,imported_at,claim_status,claim_checks`,
          { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
        ),
        fetch(
          `${url}/rest/v1/fit_close_intents?preparation_id=in.(${encoded})&select=id,preparation_id,vn,state,result,requested_at,closure_id`,
          { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
        ),
      ]);
      if (impRes.ok) {
        const imps = await impRes.json().catch(() => []);
        for (const im of Array.isArray(imps) ? imps : []) {
          importMap.set(im.preparation_id, im);
        }
      }
      if (intRes.ok) {
        const ints = await intRes.json().catch(() => []);
        for (const it of Array.isArray(ints) ? ints : []) {
          intentMap.set(it.preparation_id, it);
          if (it.closure_id) closureIds.push(it.closure_id);
        }
      }
    }

    const submissionMap = new Map();
    for (let i = 0; i < closureIds.length; i += 100) {
      const chunk = closureIds.slice(i, i + 100);
      const encoded = chunk.map((id) => `"${String(id).replace(/"/g, '')}"`).join(',');
      const subRes = await fetch(
        `${url}/rest/v1/nhso_close_submissions?id=in.(${encoded})&select=id,state,visit_number,seq,authen_code,updated_at`,
        { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
      );
      if (subRes.ok) {
        const subs = await subRes.json().catch(() => []);
        for (const s of Array.isArray(subs) ? subs : []) {
          submissionMap.set(s.id, s);
        }
      }
    }

    const villagesSet = new Set();
    const assessedAll = [];
    for (const pid of unionIds) {
      const person = popById.get(pid) || { person_id: pid, moo: '', house: '' };
      const historyRow = latestHistByPid.get(pid) || null;
      const reviewRow = historyRow ? reviewMap.get(historyRow.id) || null : null;
      const prepRow = historyRow ? prepMap.get(historyRow.id) || null : null;
      const importRow = prepRow ? importMap.get(prepRow.id) || null : null;
      const closeIntentRow = prepRow ? intentMap.get(prepRow.id) || null : null;
      const submissionRow = closeIntentRow?.closure_id
        ? submissionMap.get(closeIntentRow.closure_id) || null
        : null;

      const item = assessFitScreeningForHosxp({
        person,
        historyRow,
        reviewRow,
        prepRow,
        importRow,
        closeIntentRow,
        submissionRow,
      });
      if (!item.screenResult) continue;
      if (item.moo) villagesSet.add(item.moo);
      assessedAll.push(item);
    }

    const scopedBase = assessedAll.filter((item) => {
      if (mooFilter && item.moo !== mooFilter) return false;
      if (dateFrom && (!item.screenDate || item.screenDate < dateFrom)) return false;
      if (dateTo && (!item.screenDate || item.screenDate > dateTo)) return false;
      return true;
    });

    const summary = {
      total: scopedBase.length,
      pendingAll: 0,
      pendingReview: 0,
      approvedOnly: 0,
      queuedForLan: 0,
      imported: 0,
      closedRights: 0,
      positiveCount: 0,
      blockedTemp: 0,
      invalidCid: 0,
    };

    for (const item of scopedBase) {
      if (item.queueStatus === 'pending_review') {
        summary.pendingReview += 1;
        summary.pendingAll += 1;
      } else if (item.queueStatus === 'approved_only') {
        summary.approvedOnly += 1;
        summary.pendingAll += 1;
      } else if (item.queueStatus === 'queued_for_lan') {
        summary.queuedForLan += 1;
      } else if (item.queueStatus === 'imported') {
        summary.imported += 1;
      } else if (item.queueStatus === 'blocked_temp_person') {
        summary.blockedTemp += 1;
      } else if (item.queueStatus === 'invalid_cid') {
        summary.invalidCid += 1;
      }

      if (item.isClosedRights) summary.closedRights += 1;
      if (item.hasPositive) summary.positiveCount += 1;
    }

    const items = scopedBase.filter((item) => {
      if (statusFilter === 'pending') {
        if (!['pending_review', 'approved_only'].includes(item.queueStatus)) return false;
      } else if (statusFilter === 'positive') {
        if (!item.hasPositive) return false;
      } else if (statusFilter === 'closed_rights') {
        if (!item.isClosedRights) return false;
      } else if (statusFilter !== 'all' && item.queueStatus !== statusFilter) {
        return false;
      }

      if (resultFilter !== 'all' && item.screenResult !== resultFilter) {
        return false;
      }

      if (qNorm) {
        const hay = `${item.personId} ${item.cid} ${item.fullname} ${item.house} ม.${item.moo} ${item.vhv} ${item.vn} ${item.closeInfo?.authenCode || ''} ${item.hosxp?.ppCode || ''}`.toLowerCase();
        const digitsOnly = qNorm.replace(/\D/g, '');
        const cidMatch = digitsOnly.length >= 4 && String(item.cid || '').includes(digitsOnly);
        if (!hay.includes(qNorm) && !cidMatch) return false;
      }
      return true;
    });

    const collator = new Intl.Collator('th', { numeric: true });
    items.sort(
      (a, b) =>
        (b.hasPositive ? 1 : 0) - (a.hasPositive ? 1 : 0) ||
        String(b.screenDate || '').localeCompare(String(a.screenDate || '')) ||
        collator.compare(a.moo || '', b.moo || '') ||
        collator.compare(a.house || '', b.house || '') ||
        collator.compare(a.fname || a.fullname || '', b.fname || b.fullname || '')
    );

    const villages = [...villagesSet].sort(collator.compare);
    return authResponse({ ok: true, summary, villages, items });
  } catch {
    return authResponse({ ok: false, error: 'โหลดคิวคัดกรอง FIT Test ไม่สำเร็จ' }, 503);
  }
}

export async function POST(request) {
  if (!sameOrigin(request)) {
    return authResponse({ ok: false, error: 'FORBIDDEN' }, 403);
  }
  if (isReadOnly()) {
    return readOnlyResponse();
  }

  let body;
  try {
    body = await readBody(request, 32768);
  } catch {
    return authResponse({ ok: false, error: 'ข้อมูลคำขอไม่ถูกต้อง' }, 400);
  }

  const token = await getSessionToken();
  const user = await currentUser(token);
  if (!user) return authResponse({ ok: false, error: 'กรุณาเข้าสู่ระบบ' }, 401);
  if (!['admin', 'staff'].includes(user.role)) {
    return authResponse(
      { ok: false, error: 'เฉพาะเจ้าหน้าที่หรือผู้ดูแลระบบเท่านั้นที่อนุมัติหรือเตรียม FIT ได้' },
      403
    );
  }

  if (body?.action !== 'approve_and_prepare') {
    return authResponse({ ok: false, error: 'คำสั่งไม่ถูกต้อง' }, 400);
  }

  const rawIds = [
    ...(Array.isArray(body?.historyIds) ? body.historyIds : []),
    body?.historyId,
  ];
  const historyIds = Array.from(
    new Set(rawIds.map((id) => String(id ?? '').trim()).filter(Boolean))
  );
  if (historyIds.length === 0 || historyIds.length > 50) {
    return authResponse(
      { ok: false, error: 'กรุณาระบุรายการ FIT ที่ต้องการอนุมัติและเตรียมส่ง (1–50 รายการ)' },
      400
    );
  }

  const { url, key } = databaseConfig(false);
  const results = [];
  let succeededCount = 0;
  let failedCount = 0;

  for (const historyId of historyIds) {
    try {
      await callRpc(url, key, token, 'screening_review_approve', { p_history: historyId });
      const preview = await callRpc(url, key, token, 'hosxp_fit_preview', { p_history: historyId });
      if (preview?.state !== 'awaiting_lan_validation') {
        await callRpc(url, key, token, 'hosxp_fit_prepare', {
          p_history: historyId,
          p_confirmed_result: preview.lab_result,
        });
      }
      succeededCount += 1;
      results.push({ historyId, ok: true, state: 'awaiting_lan_validation' });
    } catch (err) {
      failedCount += 1;
      results.push({ historyId, ok: false, error: mapRpcError(err?.message) });
    }
  }

  return authResponse({
    ok: succeededCount > 0 || failedCount === 0,
    succeededCount,
    failedCount,
    results,
    error:
      succeededCount === 0 && results[0]?.error
        ? results[0].error
        : undefined,
  }, succeededCount === 0 && failedCount > 0 ? 409 : 200);
}
