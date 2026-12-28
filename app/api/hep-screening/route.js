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
import { isValidThaiCid } from '@/lib/screening-2570-hosxp.mjs';
import {
  assessHepScreeningForHosxp,
  buildHepHosxpCodes,
  deriveCombinedHepSummary,
  normalizeVirusResult,
  parseHepCloseIntentRow,
} from '@/lib/hep-screening-hosxp.mjs';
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

function bangkokToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function isValidPastOrTodayDate(rawDate) {
  const s = String(rawDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return { ok: false, error: 'กรุณาระบุวันที่คัดกรองที่ถูกต้อง' };
  const parsed = new Date(`${s}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== s) {
    return { ok: false, error: 'กรุณาระบุวันที่คัดกรองที่ถูกต้อง' };
  }
  if (s > bangkokToday()) {
    return { ok: false, error: 'วันที่คัดกรองต้องไม่เกินวันนี้' };
  }
  return { ok: true, date: s };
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
    hep_screen: r.hep_screen || '',
    hep_date: r.hep_date || '',
    updated_at: r.updated_at || null,
  };
}

function normalizePersonName(raw) {
  return String(raw || '')
    .trim()
    .replace(/^(นางสาว|น\.ส\.|นาง|นาย|ด\.ช\.|ด\.ญ\.)\s*/, '')
    .replace(/\s+/g, ' ');
}

function isNameInVhvSet(person, vhvNameSet) {
  if (!person || !vhvNameSet || vhvNameSet.size === 0) return false;
  const norm = normalizePersonName(`${person.fname || ''} ${person.lname || ''}`);
  return Boolean(norm && vhvNameSet.has(norm));
}

async function loadVhvNameSet(url, headers) {
  const res = await fetchAllPages(url, '/rest/v1/vhv_data?select=name', headers, 1000, 5).catch(() => ({
    ok: false,
    rows: [],
  }));
  const set = new Set();
  if (res.ok) {
    for (const r of res.rows) {
      const n = normalizePersonName(r.name);
      if (n) set.add(n);
    }
  }
  return set;
}

function parseDetailRow(row) {
  const pid = String(row?.target_id || '').trim();
  const parsed = parseJsonSafe(row?.details);
  if (!pid || !parsed) return null;
  const hbvResult = normalizeVirusResult(parsed.hbvResult);
  const hcvResult = normalizeVirusResult(parsed.hcvResult);
  if (!hbvResult && !hcvResult) return null;
  return {
    personId: pid,
    hbvResult,
    hcvResult,
    screenDate: String(parsed.screenDate || String(row.created_at || '').slice(0, 10)).trim(),
    servicePlaceTypeId: Number(parsed.servicePlaceTypeId) === 1 ? 1 : 2,
    allowAnnualRepeat: typeof parsed.allowAnnualRepeat === 'boolean' ? parsed.allowAnnualRepeat : null,
    note: String(parsed.note || '').trim(),
    recordedBy: String(parsed.recordedBy || row.username || '').trim(),
    updatedAt: parsed.updatedAt || row.created_at || null,
  };
}

function parseSyncRow(row) {
  const pid = String(row?.target_id || '').trim();
  const parsed = parseJsonSafe(row?.details);
  if (!pid || !parsed) return null;
  const allowed = new Set(['synced', 'approved_for_lan', 'lan_conflict', 'pending']);
  const status = allowed.has(parsed.status) ? parsed.status : 'pending';
  return {
    personId: pid,
    syncState: {
      status,
      syncedAt: parsed.syncedAt || row.created_at || null,
      syncedBy: parsed.syncedBy || row.username || '',
      approvedAt:
        parsed.approvedAt || (status === 'approved_for_lan' ? row.created_at || null : null),
      approvedBy: parsed.approvedBy || '',
      conflictAt:
        parsed.conflictAt || (status === 'lan_conflict' ? row.created_at || null : null),
      hosxpVn: parsed.hosxpVn || '',
      note: parsed.note || '',
      source: parsed.source || '',
      errorCode: parsed.errorCode || '',
      errorMessage: parsed.errorMessage || '',
      writtenViruses: Array.isArray(parsed.writtenViruses) ? parsed.writtenViruses : [],
      skippedViruses: Array.isArray(parsed.skippedViruses) ? parsed.skippedViruses : [],
    },
  };
}

async function loadAnnualS4Map(url, headers, singlePersonIds = null) {
  const filterSuffix =
    Array.isArray(singlePersonIds) && singlePersonIds.length > 0
      ? `&person_id=in.(${singlePersonIds.map((id) => `"${id.replace(/"/g, '')}"`).join(',')})`
      : '';
  const logFilterSuffix =
    Array.isArray(singlePersonIds) && singlePersonIds.length > 0
      ? `&target_id=in.(${singlePersonIds.map((id) => `"${id.replace(/"/g, '')}"`).join(',')})`
      : '';

  const [tableRes, fallbackRes] = await Promise.all([
    fetchAllPages(
      url,
      `/rest/v1/annual_health_screenings_2570?fiscal_year=eq.${FISCAL_YEAR_2570}&select=person_id,screen_date,form_data,recorded_by,updated_at&order=screen_date.desc,updated_at.desc${filterSuffix}`,
      headers,
      1000,
      10
    ).catch(() => ({ ok: false, rows: [] })),
    fetchAllPages(
      url,
      `/rest/v1/activity_logs?action=eq.SCREENING_2570&select=target_id,details,username,created_at&order=created_at.desc,id.desc${logFilterSuffix}`,
      headers,
      1000,
      10
    ).catch(() => ({ ok: false, rows: [] })),
  ]);

  const s4Map = new Map();
  if (tableRes.ok) {
    for (const r of tableRes.rows) {
      const pid = String(r.person_id || '').trim();
      const s4 = r.form_data?.s4 || {};
      const hbvResult = normalizeVirusResult(s4.hbvResult);
      const hcvResult = normalizeVirusResult(s4.hbcResult ?? s4.hcvResult);
      if (!pid || (!hbvResult && !hcvResult)) continue;
      s4Map.set(pid, {
        hbvResult,
        hcvResult,
        screenDate: String(r.screen_date || r.form_data?.screenDate || '').trim(),
        recordedBy: r.recorded_by || '',
        updatedAt: r.updated_at || null,
      });
    }
  }

  if (fallbackRes.ok) {
    for (const row of fallbackRes.rows) {
      const pid = String(row.target_id || '').trim();
      if (!pid || s4Map.has(pid)) continue;
      const parsed = parseJsonSafe(row.details);
      if (!parsed?.formData) continue;
      if (parsed.fiscalYear && Number(parsed.fiscalYear) !== FISCAL_YEAR_2570) continue;
      const s4 = parsed.formData.s4 || {};
      const hbvResult = normalizeVirusResult(s4.hbvResult);
      const hcvResult = normalizeVirusResult(s4.hbcResult ?? s4.hcvResult);
      if (!hbvResult && !hcvResult) continue;
      s4Map.set(pid, {
        hbvResult,
        hcvResult,
        screenDate: String(
          parsed.screenDate || parsed.formData.screenDate || String(row.created_at || '').slice(0, 10)
        ).trim(),
        recordedBy: parsed.recordedBy || row.username || '',
        updatedAt: parsed.updatedAt || row.created_at || null,
      });
    }
  }

  return s4Map;
}

export async function GET(request) {
  try {
    const user = await currentUser();
    if (!user) return authResponse({ ok: false, error: 'กรุณาเข้าสู่ระบบ' }, 401);
    if (!['admin', 'staff', 'manager'].includes(user.role)) {
      return authResponse(
        { ok: false, error: 'ข้อมูลคิวตรวจและคัดกรอง HBV/HCV สำหรับเจ้าหน้าที่เท่านั้น' },
        403
      );
    }

    const { url, key } = databaseConfig(true);
    const headers = { apikey: key, Authorization: `Bearer ${key}` };

    const searchParams = request?.url
      ? new URL(request.url).searchParams
      : new URLSearchParams();
    const singlePersonId = String(searchParams.get('personId') || '').trim();

    if (singlePersonId) {
      const encodedId = encodeURIComponent(singlePersonId);
      const [popRes, detailRes, syncRes, closeRes, s4Map, vhvNameSet] = await Promise.all([
        fetch(
          `${url}/rest/v1/population?person_id=eq.${encodedId}&select=person_id,cid,title,fname,lname,birth_date,moo,house,vhv,hep_screen,hep_date,updated_at&limit=1`,
          { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
        ),
        fetch(
          `${url}/rest/v1/activity_logs?action=eq.HEP_SCREENING_DETAIL&target_id=eq.${encodedId}&select=target_id,details,username,created_at&order=created_at.desc,id.desc&limit=1`,
          { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
        ),
        fetch(
          `${url}/rest/v1/activity_logs?action=eq.HEP_HOSXP_SYNC&target_id=eq.${encodedId}&select=target_id,details,username,created_at&order=created_at.desc,id.desc&limit=1`,
          { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
        ),
        fetch(
          `${url}/rest/v1/activity_logs?action=eq.HEP_CLOSE_INTENT&target_id=eq.${encodedId}&select=target_id,details,user_id,username,created_at&order=created_at.desc,id.desc&limit=5`,
          { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
        ),
        loadAnnualS4Map(url, headers, [singlePersonId]),
        loadVhvNameSet(url, headers),
      ]);

      if (!popRes.ok) {
        return authResponse({ ok: false, error: 'โหลดข้อมูลผู้รับบริการไม่สำเร็จ' }, 503);
      }
      const popRows = await popRes.json().catch(() => []);
      const popRow = Array.isArray(popRows) && popRows[0] ? mapPopulationRow(popRows[0]) : null;
      if (!popRow) {
        return authResponse({ ok: false, error: 'ไม่พบข้อมูลผู้รับบริการรายนี้' }, 404);
      }

      const detailRows = detailRes.ok ? await detailRes.json().catch(() => []) : [];
      const syncRows = syncRes.ok ? await syncRes.json().catch(() => []) : [];
      const closeRows = closeRes.ok ? await closeRes.json().catch(() => []) : [];
      const detailRecord = detailRows[0] ? parseDetailRow(detailRows[0]) : null;
      const syncParsed = syncRows[0] ? parseSyncRow(syncRows[0]) : null;
      const parsedCloses = (Array.isArray(closeRows) ? closeRows : [])
        .map(parseHepCloseIntentRow)
        .filter(Boolean);
      const hosxpVn = String(syncParsed?.syncState?.hosxpVn || '').trim();
      const closeState =
        parsedCloses.find((c) => (hosxpVn ? c.vn === hosxpVn : Boolean(c.vn))) ||
        parsedCloses[0] ||
        null;

      const item = assessHepScreeningForHosxp({
        person: popRow,
        detailRecord,
        annualS4Record: s4Map.get(singlePersonId) || null,
        syncState: syncParsed?.syncState || null,
        closeState,
      });
      const isVhvPerson = isNameInVhvSet(popRow, vhvNameSet);
      const allowAnnualRepeat =
        detailRecord?.allowAnnualRepeat !== null && detailRecord?.allowAnnualRepeat !== undefined
          ? detailRecord.allowAnnualRepeat
          : isVhvPerson;

      return authResponse({ ok: true, item: { ...item, isVhvPerson, allowAnnualRepeat } });
    }

    const statusFilter = String(searchParams.get('status') || 'all').trim();
    const virusFilter = String(searchParams.get('virus') || 'all').trim();
    const mooFilter = String(searchParams.get('moo') || '').trim();
    const dateFrom = String(searchParams.get('dateFrom') || '').trim();
    const dateTo = String(searchParams.get('dateTo') || '').trim();
    const qNorm = String(searchParams.get('q') || '')
      .trim()
      .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
      .toLowerCase();

    const [detailLogRes, s4Map, legacyPopRes, syncLogRes, closeLogRes, vhvNameSet] = await Promise.all([
      fetchAllPages(
        url,
        '/rest/v1/activity_logs?action=eq.HEP_SCREENING_DETAIL&select=target_id,details,username,created_at&order=created_at.desc,id.desc',
        headers,
        1000,
        10
      ).catch(() => ({ ok: false, rows: [] })),
      loadAnnualS4Map(url, headers),
      fetchAllPages(
        url,
        '/rest/v1/population?hep_screen=not.is.null&select=person_id,cid,title,fname,lname,birth_date,moo,house,vhv,hep_screen,hep_date,updated_at',
        headers,
        1000,
        10
      ).catch(() => ({ ok: false, rows: [] })),
      fetchAllPages(
        url,
        '/rest/v1/activity_logs?action=eq.HEP_HOSXP_SYNC&select=target_id,details,username,created_at&order=created_at.desc,id.desc',
        headers,
        1000,
        10
      ).catch(() => ({ ok: false, rows: [] })),
      fetchAllPages(
        url,
        '/rest/v1/activity_logs?action=eq.HEP_CLOSE_INTENT&select=target_id,details,user_id,username,created_at&order=created_at.desc,id.desc',
        headers,
        1000,
        10
      ).catch(() => ({ ok: false, rows: [] })),
      loadVhvNameSet(url, headers),
    ]);

    const detailMap = new Map();
    if (detailLogRes.ok) {
      for (const row of detailLogRes.rows) {
        const parsed = parseDetailRow(row);
        if (!parsed || detailMap.has(parsed.personId)) continue;
        detailMap.set(parsed.personId, parsed);
      }
    }

    const syncMap = new Map();
    if (syncLogRes.ok) {
      for (const row of syncLogRes.rows) {
        const parsed = parseSyncRow(row);
        if (!parsed || syncMap.has(parsed.personId)) continue;
        syncMap.set(parsed.personId, parsed.syncState);
      }
    }

    const closeMap = new Map();
    if (closeLogRes.ok) {
      for (const row of closeLogRes.rows) {
        const parsed = parseHepCloseIntentRow(row);
        if (!parsed) continue;
        if (!closeMap.has(parsed.personId)) closeMap.set(parsed.personId, []);
        closeMap.get(parsed.personId).push(parsed);
      }
    }

    const popById = new Map();
    const unionIds = new Set([...detailMap.keys(), ...s4Map.keys()]);

    if (legacyPopRes.ok) {
      for (const r of legacyPopRes.rows) {
        const mapped = mapPopulationRow(r);
        if (!mapped.personId) continue;
        const val = String(mapped.hep_screen || '').trim();
        if (['ปกติ', 'ผิดปกติ'].includes(val) || unionIds.has(mapped.personId)) {
          popById.set(mapped.personId, mapped);
          unionIds.add(mapped.personId);
        }
      }
    }

    const missingPopIds = [...unionIds].filter((id) => !popById.has(id));
    for (let i = 0; i < missingPopIds.length; i += 100) {
      const chunk = missingPopIds.slice(i, i + 100);
      const encodedIds = chunk.map((id) => `"${id.replace(/"/g, '')}"`).join(',');
      const pq = new URLSearchParams({
        person_id: `in.(${encodedIds})`,
        select:
          'person_id,cid,title,fname,lname,birth_date,moo,house,vhv,hep_screen,hep_date,updated_at',
      });
      const pRes = await fetch(`${url}/rest/v1/population?${pq}`, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (!pRes.ok) {
        return authResponse(
          { ok: false, error: 'โหลดข้อมูลประชากรสำหรับคิวคัดกรอง HBV/HCV ไม่สำเร็จ' },
          503
        );
      }
      const pRows = await pRes.json().catch(() => []);
      if (Array.isArray(pRows)) {
        for (const r of pRows) {
          const mapped = mapPopulationRow(r);
          if (mapped.personId) popById.set(mapped.personId, mapped);
        }
      }
    }

    const linksMap = await loadIdentityLinksMap(url, key, unionIds);
    const villagesSet = new Set();
    const assessedAll = [];
    for (const pid of unionIds) {
      const person = popById.get(pid) || { personId: pid, moo: '', house: '' };
      const syncState = syncMap.get(pid) || null;
      const hosxpVn = String(syncState?.hosxpVn || '').trim();
      const closeList = closeMap.get(pid) || [];
      const closeState =
        closeList.find((c) => (hosxpVn ? c.vn === hosxpVn : Boolean(c.vn))) ||
        closeList[0] ||
        null;
      const detailRecord = detailMap.get(pid) || null;
      const item = assessHepScreeningForHosxp({
        person,
        detailRecord,
        annualS4Record: s4Map.get(pid) || null,
        syncState,
        closeState,
        linkedHn: linksMap.get(pid)?.hn || '',
      });
      const isVhvPerson = isNameInVhvSet(person, vhvNameSet);
      const allowAnnualRepeat =
        detailRecord?.allowAnnualRepeat !== null && detailRecord?.allowAnnualRepeat !== undefined
          ? detailRecord.allowAnnualRepeat
          : isVhvPerson;
      if (item.moo) villagesSet.add(item.moo);
      assessedAll.push({ ...item, isVhvPerson, allowAnnualRepeat });
    }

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
      needsSplit: 0,
      needsResync: 0,
      positiveCount: 0,
      approvedForLan: 0,
      lanConflict: 0,
      synced: 0,
      closedRights: 0,
      blockedTemp: 0,
      bothTested: 0,
      hbvOnly: 0,
      hcvOnly: 0,
    };

    for (const item of scopedBase) {
      if (item.queueStatus === 'ready') {
        summary.ready += 1;
        summary.pendingSync += 1;
      } else if (item.queueStatus === 'needs_split') {
        summary.needsSplit += 1;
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
        if (['written', 'manual_hosxp'].includes(item.closeInfo?.state)) {
          summary.closedRights += 1;
        }
      } else if (item.queueStatus === 'blocked_temp_person') {
        summary.blockedTemp += 1;
      }

      if (item.hasPositive) summary.positiveCount += 1;
      if (item.hosxp?.testedScope === 'both') summary.bothTested += 1;
      else if (item.hosxp?.testedScope === 'hbv_only') summary.hbvOnly += 1;
      else if (item.hosxp?.testedScope === 'hcv_only') summary.hcvOnly += 1;
    }

    const items = scopedBase.filter((item) => {
      if (statusFilter === 'pending') {
        if (!['ready', 'needs_split', 'needs_resync'].includes(item.queueStatus)) return false;
      } else if (statusFilter === 'positive') {
        if (!item.hasPositive) return false;
      } else if (statusFilter !== 'all' && item.queueStatus !== statusFilter) {
        return false;
      }

      if (virusFilter !== 'all' && item.hosxp?.testedScope !== virusFilter) {
        return false;
      }

      if (qNorm) {
        const codesHay = [
          ...(item.hosxp?.ppCodes || []),
          ...(item.hosxp?.labCodes || []),
          ...(item.hosxp?.feeCodes || []),
        ]
          .join(' ')
          .toLowerCase();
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
        (b.hasPositive ? 1 : 0) - (a.hasPositive ? 1 : 0) ||
        String(b.screenDate || '').localeCompare(String(a.screenDate || '')) ||
        collator.compare(a.moo || '', b.moo || '') ||
        collator.compare(a.house || '', b.house || '') ||
        collator.compare(a.fname || a.fullname || '', b.fname || b.fullname || '')
    );

    const villages = [...villagesSet].sort(collator.compare);

    return authResponse({
      ok: true,
      summary,
      villages,
      items,
    });
  } catch {
    return authResponse({ ok: false, error: 'โหลดคิวคัดกรอง HBV/HCV ไม่สำเร็จ' }, 503);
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
      { ok: false, error: 'เฉพาะเจ้าหน้าที่หรือผู้ดูแลระบบเท่านั้นที่บันทึกหรืออนุมัติผล HBV/HCV ได้' },
      403
    );
  }

  const action = String(body?.action || '').trim();
  const actorName = user.displayName || user.username || 'staff';
  const nowIso = new Date().toISOString();

  if (action === 'save_detail') {
    const personId = String(body?.personId || '').trim();
    if (!personId) {
      return authResponse({ ok: false, error: 'กรุณาระบุรหัสผู้รับบริการ' }, 400);
    }

    const rawHbv = String(body?.hbvResult ?? '').trim();
    const rawHcv = String(body?.hcvResult ?? '').trim();
    const hbvResult = normalizeVirusResult(rawHbv);
    const hcvResult = normalizeVirusResult(rawHcv);

    if ((rawHbv && !hbvResult) || (rawHcv && !hcvResult)) {
      return authResponse({ ok: false, error: 'ผลการตรวจ HBV/HCV ไม่ถูกต้อง' }, 400);
    }
    if (!hbvResult && !hcvResult) {
      return authResponse(
        { ok: false, error: 'กรุณาเลือกผลการคัดกรอง HBV หรือ HCV อย่างน้อย 1 รายการ' },
        400
      );
    }

    const dateCheck = isValidPastOrTodayDate(body?.screenDate);
    if (!dateCheck.ok) {
      return authResponse({ ok: false, error: dateCheck.error }, 400);
    }
    const screenDate = dateCheck.date;
    const servicePlaceTypeId = Number(body?.servicePlaceTypeId) === 1 ? 1 : 2;
    const allowAnnualRepeat = Boolean(body?.allowAnnualRepeat);
    const note = String(body?.note || '').trim().slice(0, 200);
    const combinedResult = deriveCombinedHepSummary(hbvResult, hcvResult);

    try {
      const { url, key } = databaseConfig(true);
      const headers = {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      };

      const popPatchRes = await fetch(
        `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(personId)}`,
        {
          method: 'PATCH',
          headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify({
            hep_screen: combinedResult,
            hep_date: screenDate,
            updated_at: nowIso,
          }),
          signal: AbortSignal.timeout(15000),
        }
      );

      if (!popPatchRes.ok) {
        return authResponse({ ok: false, error: 'บันทึกผลสรุป HBV/HCV ลงทะเบียนไม่สำเร็จ' }, 503);
      }
      const patchedRows = await popPatchRes.json().catch(() => []);
      if (!Array.isArray(patchedRows) || patchedRows.length !== 1) {
        return authResponse({ ok: false, error: 'ไม่พบรายชื่อผู้รับบริการที่ต้องการบันทึก' }, 404);
      }

      const logRes = await fetch(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify([
          {
            user_id: user.userId || null,
            username: actorName,
            action: 'HEP_SCREENING_DETAIL',
            target_id: personId,
            details: JSON.stringify({
              hbvResult,
              hcvResult,
              combinedResult,
              screenDate,
              servicePlaceTypeId,
              allowAnnualRepeat,
              note,
              recordedBy: actorName,
              updatedAt: nowIso,
            }),
          },
        ]),
        signal: AbortSignal.timeout(15000),
      });

      if (!logRes.ok) {
        return authResponse(
          { ok: false, error: 'บันทึกรายละเอียดแยกผล HBV/HCV ไม่สำเร็จ กรุณาลองใหม่' },
          503
        );
      }

      return authResponse({
        ok: true,
        personId,
        hbvResult,
        hcvResult,
        combinedResult,
        screenDate,
        servicePlaceTypeId,
        allowAnnualRepeat,
        hosxp: buildHepHosxpCodes({ hbvResult, hcvResult }),
      });
    } catch {
      return authResponse(
        { ok: false, error: 'เชื่อมต่อระบบบันทึกผล HBV/HCV ไม่สำเร็จ กรุณาลองใหม่' },
        503
      );
    }
  }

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
      const detailQuery = new URLSearchParams({
        action: 'eq.HEP_SCREENING_DETAIL',
        target_id: `in.(${encodedIds})`,
        select: 'target_id,details,username,created_at',
        order: 'created_at.desc,id.desc',
      });

      const [pRes, detRes, s4Map] = await Promise.all([
        fetch(`${url}/rest/v1/population?${pq}`, {
          headers: { apikey: key, Authorization: `Bearer ${key}` },
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
        }),
        fetch(`${url}/rest/v1/activity_logs?${detailQuery}`, {
          headers: { apikey: key, Authorization: `Bearer ${key}` },
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
        }),
        loadAnnualS4Map(url, { apikey: key, Authorization: `Bearer ${key}` }, personIds),
      ]);

      if (!pRes.ok || !detRes.ok) {
        return authResponse(
          { ok: false, error: 'ตรวจสอบเลขบัตรและผลแยก HBV/HCV ก่อนอนุมัติไม่สำเร็จ' },
          503
        );
      }

      const pRows = await pRes.json().catch(() => []);
      const cidMap = new Map(
        (Array.isArray(pRows) ? pRows : []).map((r) => [String(r.person_id || '').trim(), r.cid])
      );
      const invalidCidIds = personIds.filter(
        (pid) => !cidMap.has(pid) || !isValidThaiCid(cidMap.get(pid))
      );
      if (invalidCidIds.length > 0) {
        return authResponse(
          {
            ok: false,
            error: `ไม่สามารถอนุมัติส่ง LAN ได้ เนื่องจากไม่พบข้อมูลหรือเลขบัตรประชาชน 13 หลักไม่ถูกต้อง: ${invalidCidIds.join(', ')}`,
            invalidPersonIds: invalidCidIds,
          },
          400
        );
      }

      const detRows = await detRes.json().catch(() => []);
      const detMap = new Map();
      for (const r of Array.isArray(detRows) ? detRows : []) {
        const parsed = parseDetailRow(r);
        if (parsed && !detMap.has(parsed.personId)) detMap.set(parsed.personId, parsed);
      }

      const needsSplitPersonIds = personIds.filter(
        (pid) => !detMap.has(pid) && !s4Map.has(pid)
      );
      if (needsSplitPersonIds.length > 0) {
        return authResponse(
          {
            ok: false,
            error: `ไม่สามารถอนุมัติส่ง LAN ได้ เนื่องจากยังไม่ได้ระบุผลแยก HBV/HCV (เป็นข้อมูลรวมเดิม): ${needsSplitPersonIds.join(', ')}`,
            needsSplitPersonIds,
          },
          400
        );
      }
    }

    const logRows = personIds.map((pid) => {
      let detailsObj;
      if (action === 'mark_synced') {
        detailsObj = {
          status: 'synced',
          source: 'manual',
          syncedAt: nowIso,
          syncedBy: actorName,
          hosxpVn,
          note,
        };
      } else if (action === 'approve_for_lan') {
        detailsObj = {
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
        action: 'HEP_HOSXP_SYNC',
        target_id: pid,
        details: JSON.stringify(detailsObj),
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
        { ok: false, error: 'บันทึกสถานะคิว HBV/HCV ลงระบบไม่สำเร็จ กรุณาลองใหม่' },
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
      { ok: false, error: 'เชื่อมต่อระบบบันทึกสถานะคิว HBV/HCV ไม่สำเร็จ กรุณาลองใหม่' },
      503
    );
  }
}
