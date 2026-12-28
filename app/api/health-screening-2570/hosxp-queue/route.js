import {
  authResponse,
  currentUser,
  databaseConfig,
  sameOrigin,
  readBody,
  isReadOnly,
  readOnlyResponse,
} from '@/lib/server-auth';
import { FISCAL_YEAR_2570 } from '@/lib/health-screening-2570.mjs';
import {
  assessScreening2570ForHosxp,
  isValidThaiCid,
} from '@/lib/screening-2570-hosxp.mjs';
import { isUnlinkedTempPerson, loadIdentityLinksMap } from '@/lib/identity-links-server.mjs';

export const dynamic = 'force-dynamic';

function parseJsonSafe(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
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

function mapPopulationRow(r) {
  return {
    personId: String(r.person_id || '').trim(),
    cid: r.cid || '-',
    title: r.title || '',
    fname: r.fname || '',
    lname: r.lname || '',
    fullname: `${r.title || ''}${r.fname || ''} ${r.lname || ''}`.trim(),
    birthDate: r.birth_date || '',
    moo: String(r.moo || '').trim(),
    house: String(r.house || '').trim(),
    vhv: String(r.vhv || '').trim() || 'ไม่ระบุ',
    chronic: r.chronic || '-',
    residencyType: String(r.residency_type ?? ''),
  };
}

export async function GET(request) {
  try {
    const user = await currentUser();
    if (!user) return authResponse({ ok: false, error: 'กรุณาเข้าสู่ระบบ' }, 401);
    if (!['admin', 'staff', 'manager'].includes(user.role)) {
      return authResponse(
        { ok: false, error: 'คิวตรวจและส่งออก HOSxP สำหรับเจ้าหน้าที่เท่านั้น' },
        403
      );
    }

    const { url, key } = databaseConfig(true);
    const headers = { apikey: key, Authorization: `Bearer ${key}` };

    const searchParams = request?.url
      ? new URL(request.url).searchParams
      : new URLSearchParams();
    const statusFilter = String(searchParams.get('status') || 'all').trim();
    const scopeFilter = String(searchParams.get('scope') || 'all').trim();
    const mooFilter = String(searchParams.get('moo') || '').trim();
    const dateFrom = String(searchParams.get('dateFrom') || '').trim();
    const dateTo = String(searchParams.get('dateTo') || '').trim();
    const qNorm = String(searchParams.get('q') || '')
      .trim()
      .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
      .toLowerCase();

    const [tableRes, screeningLogRes, syncLogRes] = await Promise.all([
      fetchAllPages(
        url,
        `/rest/v1/annual_health_screenings_2570?fiscal_year=eq.${FISCAL_YEAR_2570}&select=person_id,fiscal_year,screen_date,form_data,pp_special_codes,overall_status,risk_count,bmi,recorded_by,recorded_role,updated_at&order=screen_date.desc,updated_at.desc`,
        headers,
        1000,
        10
      ).catch(() => ({ ok: false, rows: [] })),
      fetchAllPages(
        url,
        `/rest/v1/activity_logs?action=eq.SCREENING_2570&select=target_id,details,username,created_at&order=created_at.desc,id.desc`,
        headers,
        1000,
        10
      ).catch(() => ({ ok: false, rows: [] })),
      fetchAllPages(
        url,
        `/rest/v1/activity_logs?action=eq.SCREENING_2570_HOSXP_SYNC&select=target_id,details,username,created_at&order=created_at.desc,id.desc`,
        headers,
        1000,
        10
      ).catch(() => ({ ok: false, rows: [] })),
    ]);

    const recordsMap = new Map();
    if (tableRes.ok) {
      for (const r of tableRes.rows) {
        const pid = String(r.person_id || '').trim();
        if (!pid) continue;
        recordsMap.set(pid, {
          personId: pid,
          fiscalYear: r.fiscal_year || FISCAL_YEAR_2570,
          screenDate: r.screen_date || '',
          formData: r.form_data || {},
          ppSpecialCodes: Array.isArray(r.pp_special_codes) ? r.pp_special_codes : [],
          overallStatus: r.overall_status || 'ปกติ',
          riskCount: Number(r.risk_count || 0),
          bmi: r.bmi ?? null,
          recordedBy: r.recorded_by || '',
          recordedRole: r.recorded_role || '',
          updatedAt: r.updated_at || null,
        });
      }
    }

    if (screeningLogRes.ok) {
      for (const row of screeningLogRes.rows) {
        const pid = String(row.target_id || '').trim();
        if (!pid || recordsMap.has(pid)) continue;
        const parsed = parseJsonSafe(row.details);
        if (!parsed || !parsed.formData) continue;
        if (parsed.fiscalYear && Number(parsed.fiscalYear) !== FISCAL_YEAR_2570) continue;
        recordsMap.set(pid, {
          personId: pid,
          fiscalYear: parsed.fiscalYear || FISCAL_YEAR_2570,
          screenDate: parsed.screenDate || String(row.created_at || '').slice(0, 10),
          formData: parsed.formData,
          ppSpecialCodes: Array.isArray(parsed.ppSpecialCodes) ? parsed.ppSpecialCodes : [],
          overallStatus: parsed.overallStatus || 'ปกติ',
          riskCount: Number(parsed.riskCount || 0),
          bmi: parsed.bmi ?? null,
          recordedBy: parsed.recordedBy || row.username || '',
          recordedRole: parsed.recordedRole || '',
          updatedAt: parsed.updatedAt || row.created_at || null,
        });
      }
    }

    const allowedSyncStatuses = new Set(['synced', 'approved_for_lan', 'lan_conflict', 'pending']);
    const syncMap = new Map();
    if (syncLogRes.ok) {
      for (const row of syncLogRes.rows) {
        const pid = String(row.target_id || '').trim();
        if (!pid || syncMap.has(pid)) continue;
        const parsed = parseJsonSafe(row.details);
        if (parsed?.fiscalYear && Number(parsed.fiscalYear) !== FISCAL_YEAR_2570) continue;
        const status = allowedSyncStatuses.has(parsed?.status) ? parsed.status : 'pending';
        syncMap.set(pid, {
          status,
          syncedAt: parsed?.syncedAt || row.created_at || null,
          syncedBy: parsed?.syncedBy || row.username || '',
          approvedAt:
            parsed?.approvedAt || (status === 'approved_for_lan' ? row.created_at || null : null),
          approvedBy: parsed?.approvedBy || '',
          conflictAt:
            parsed?.conflictAt || (status === 'lan_conflict' ? row.created_at || null : null),
          hosxpVn: parsed?.hosxpVn || '',
          note: parsed?.note || '',
          source: parsed?.source || '',
          errorCode: parsed?.errorCode || '',
          errorMessage: parsed?.errorMessage || '',
          writtenCodes: Array.isArray(parsed?.writtenCodes) ? parsed.writtenCodes : [],
          skippedCodes: Array.isArray(parsed?.skippedCodes) ? parsed.skippedCodes : [],
          dmhtStatus: parsed?.dmhtStatus || '',
          dmhtHeadId: parsed?.dmhtHeadId ?? null,
        });
      }
    }

    const personIds = Array.from(recordsMap.keys());
    const popById = new Map();
    for (let i = 0; i < personIds.length; i += 100) {
      const chunk = personIds.slice(i, i + 100);
      const encodedIds = chunk.map((id) => `"${id.replace(/"/g, '')}"`).join(',');
      const pq = new URLSearchParams({
        person_id: `in.(${encodedIds})`,
        select:
          'person_id,cid,title,fname,lname,birth_date,moo,house,vhv,chronic,residency_type',
      });
      const pRes = await fetch(`${url}/rest/v1/population?${pq}`, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (!pRes.ok) {
        return authResponse({ ok: false, error: 'โหลดข้อมูลประชากรสำหรับคิวคัดกรองไม่สำเร็จ' }, 503);
      }
      const pRows = await pRes.json().catch(() => []);
      if (Array.isArray(pRows)) {
        for (const r of pRows) {
          const mapped = mapPopulationRow(r);
          if (mapped.personId) popById.set(mapped.personId, mapped);
        }
      }
    }

    const linksMap = await loadIdentityLinksMap(url, key, [...recordsMap.keys()]);
    const villagesSet = new Set();
    const assessedAll = [];
    for (const [pid, rec] of recordsMap.entries()) {
      const person = popById.get(pid) || {
        personId: pid,
        fullname: rec.formData?.fullname || '-',
        moo: '',
        house: '',
      };
      const item = assessScreening2570ForHosxp({
        person,
        record: rec,
        syncState: syncMap.get(pid) || null,
        linkedHn: linksMap.get(pid)?.hn || '',
      });
      if (item.moo) villagesSet.add(item.moo);
      assessedAll.push(item);
    }

    // Apply village & date filters before computing summary counts so status cards stay consistent
    const scopedBase = assessedAll.filter((item) => {
      if (mooFilter && item.moo !== mooFilter) return false;
      if (dateFrom && (!item.screenDate || item.screenDate < dateFrom)) return false;
      if (dateTo && (!item.screenDate || item.screenDate > dateTo)) return false;
      return true;
    });

    const summary = {
      total: scopedBase.length,
      pendingSync: 0,
      ready: 0,
      needsReview: 0,
      needsResync: 0,
      approvedForLan: 0,
      lanConflict: 0,
      synced: 0,
      blockedTemp: 0,
      with1B: 0,
      withNcd35: 0,
    };

    for (const item of scopedBase) {
      if (item.queueStatus === 'ready') {
        summary.ready += 1;
        summary.pendingSync += 1;
      } else if (item.queueStatus === 'needs_review') {
        summary.needsReview += 1;
        summary.pendingSync += 1;
      } else if (item.queueStatus === 'needs_resync') {
        summary.needsResync += 1;
        summary.pendingSync += 1;
      } else if (item.queueStatus === 'approved_for_lan') {
        summary.approvedForLan += 1;
      } else if (item.queueStatus === 'lan_conflict') {
        summary.lanConflict += 1;
      } else if (item.queueStatus === 'synced') {
        summary.synced += 1;
      } else if (item.queueStatus === 'blocked_temp_person') {
        summary.blockedTemp += 1;
      }
      if (item.has1B) summary.with1B += 1;
      if (item.hasNcd35) summary.withNcd35 += 1;
    }

    const items = scopedBase.filter((item) => {
      if (statusFilter === 'pending') {
        if (!['ready', 'needs_review', 'needs_resync'].includes(item.queueStatus)) return false;
      } else if (statusFilter !== 'all' && item.queueStatus !== statusFilter) {
        return false;
      }

      if (scopeFilter === 'has_1b' && !item.has1B) return false;
      if (scopeFilter === 'ncd_35plus' && !item.hasNcd35) return false;

      if (qNorm) {
        const codesHay = (item.ppSpecialCodes || []).join(' ').toLowerCase();
        const hay = `${item.personId} ${item.cid} ${item.fullname} ${item.house} ม.${item.moo} ${item.vhv} ${codesHay}`.toLowerCase();
        const digitsOnly = qNorm.replace(/\D/g, '');
        const cidMatch = digitsOnly.length >= 4 && String(item.cid || '').includes(digitsOnly);
        if (!hay.includes(qNorm) && !cidMatch) return false;
      }
      return true;
    });

    const collator = new Intl.Collator('th', { numeric: true });
    items.sort(
      (a, b) =>
        String(b.screenDate || '').localeCompare(String(a.screenDate || '')) ||
        collator.compare(a.moo || '', b.moo || '') ||
        collator.compare(a.house || '', b.house || '') ||
        collator.compare(a.fname || a.fullname || '', b.fname || b.fullname || '')
    );

    const villages = [...villagesSet].sort(collator.compare);

    return authResponse({
      ok: true,
      fiscalYear: FISCAL_YEAR_2570,
      summary,
      villages,
      items,
    });
  } catch {
    return authResponse({ ok: false, error: 'โหลดคิวคัดกรอง 2570 สำหรับ HOSxP ไม่สำเร็จ' }, 503);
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
    body = await readBody(request, 65536);
  } catch {
    return authResponse({ ok: false, error: 'ข้อมูลคำขอไม่ถูกต้อง' }, 400);
  }

  const user = await currentUser();
  if (!user) return authResponse({ ok: false, error: 'กรุณาเข้าสู่ระบบ' }, 401);
  if (!['admin', 'staff'].includes(user.role)) {
    return authResponse(
      { ok: false, error: 'เฉพาะเจ้าหน้าที่หรือผู้ดูแลระบบเท่านั้นที่ยืนยันการส่งเข้า HOSxP ได้' },
      403
    );
  }

  const action = String(body?.action || '').trim();
  if (!['mark_synced', 'unmark_synced', 'approve_for_lan', 'cancel_lan_approval'].includes(action)) {
    return authResponse({ ok: false, error: 'คำสั่งไม่ถูกต้อง' }, 400);
  }

  const rawIds = [
    ...(Array.isArray(body?.personIds) ? body.personIds : []),
    body?.personId,
  ];
  const personIds = Array.from(
    new Set(rawIds.map((id) => String(id ?? '').trim()).filter(Boolean))
  );
  if (personIds.length === 0 || personIds.length > 100) {
    return authResponse(
      { ok: false, error: 'กรุณาระบุรายชื่อที่ต้องการบันทึก (1–100 คนต่อครั้ง)' },
      400
    );
  }

  if (['mark_synced', 'approve_for_lan'].includes(action) && personIds.some((id) => id.startsWith('P-'))) {
    const { url: lUrl, key: lKey } = databaseConfig(true);
    const postLinksMap = await loadIdentityLinksMap(lUrl, lKey, personIds);
    if (personIds.some((id) => isUnlinkedTempPerson(id, postLinksMap))) {
      return authResponse(
        {
          ok: false,
          error:
            'ไม่สามารถยืนยันส่ง HOSxP ให้รหัสชั่วคราว P-... ได้ กรุณาขึ้นทะเบียนและรวมรหัสก่อน',
        },
        400
      );
    }
  }

  const hosxpVn = String(body?.hosxpVn || '').trim().slice(0, 40);
  const note = String(body?.note || '').trim().slice(0, 200);
  const nowIso = new Date().toISOString();
  const actorName = user.displayName || user.username || 'staff';
  const nextStatus =
    action === 'mark_synced'
      ? 'synced'
      : action === 'approve_for_lan'
      ? 'approved_for_lan'
      : 'pending';

  try {
    const { url, key } = databaseConfig(true);
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    };

    if (action === 'approve_for_lan') {
      const encodedIds = personIds.map((id) => `"${id.replace(/"/g, '')}"`).join(',');
      const pq = new URLSearchParams({
        person_id: `in.(${encodedIds})`,
        select: 'person_id,cid',
      });
      const pRes = await fetch(`${url}/rest/v1/population?${pq}`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (!pRes.ok) {
        return authResponse(
          { ok: false, error: 'ตรวจสอบเลขบัตรประชาชนก่อนอนุมัติส่ง LAN ไม่สำเร็จ' },
          503
        );
      }
      const pRows = await pRes.json().catch(() => []);
      const cidMap = new Map(
        (Array.isArray(pRows) ? pRows : []).map((r) => [String(r.person_id || '').trim(), r.cid])
      );
      const invalidIds = personIds.filter((pid) => !cidMap.has(pid) || !isValidThaiCid(cidMap.get(pid)));
      if (invalidIds.length > 0) {
        return authResponse(
          {
            ok: false,
            error: `ไม่สามารถอนุมัติส่ง LAN ได้ เนื่องจากไม่พบข้อมูลหรือเลขบัตรประชาชน 13 หลักไม่ถูกต้อง: ${invalidIds.join(', ')}`,
            invalidPersonIds: invalidIds,
          },
          400
        );
      }
    }

    const logRows = personIds.map((pid) => {
      let detailsObj;
      if (action === 'mark_synced') {
        detailsObj = {
          fiscalYear: FISCAL_YEAR_2570,
          status: 'synced',
          source: 'manual',
          syncedAt: nowIso,
          syncedBy: actorName,
          hosxpVn,
          note,
        };
      } else if (action === 'approve_for_lan') {
        detailsObj = {
          fiscalYear: FISCAL_YEAR_2570,
          status: 'approved_for_lan',
          approvedAt: nowIso,
          approvedBy: actorName,
          syncedAt: nowIso,
          syncedBy: actorName,
          hosxpVn: '',
          note,
        };
      } else {
        detailsObj = {
          fiscalYear: FISCAL_YEAR_2570,
          status: 'pending',
          syncedAt: nowIso,
          syncedBy: actorName,
          hosxpVn: '',
          note,
        };
      }
      return {
        user_id: user.userId || null,
        username: actorName,
        action: 'SCREENING_2570_HOSXP_SYNC',
        details: JSON.stringify(detailsObj),
        target_id: pid,
      };
    });

    const logRes = await fetch(`${url}/rest/v1/activity_logs`, {
      method: 'POST',
      headers,
      body: JSON.stringify(logRows),
      signal: AbortSignal.timeout(15000),
    });

    if (!logRes.ok) {
      return authResponse(
        { ok: false, error: 'บันทึกสถานะคิวลงระบบไม่สำเร็จ กรุณาลองใหม่' },
        503
      );
    }

    return authResponse({
      ok: true,
      updatedCount: personIds.length,
      status: nextStatus,
      syncedAt: nowIso,
    });
  } catch {
    return authResponse(
      { ok: false, error: 'เชื่อมต่อระบบบันทึกสถานะคิวไม่สำเร็จ กรุณาลองใหม่' },
      503
    );
  }
}
