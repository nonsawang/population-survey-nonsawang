import {
  authResponse,
  currentUser,
  databaseConfig,
  getSessionToken,
  sameOrigin,
  readBody,
  isReadOnly,
  readOnlyResponse,
} from '@/lib/server-auth';
import {
  isTempNewPersonId,
  isHosxpPersonId,
  findDuplicateMatches,
  buildMergedPopulationPatch,
} from '@/lib/person-duplicate-merge.mjs';
import {
  normalizeHouseNo,
  findSimilarHouses,
  normalizePersonNameToken,
} from '@/lib/new-house-utils.mjs';

export const dynamic = 'force-dynamic';

async function executeSingleDuplicateMerge({
  url,
  headers,
  user,
  token,
  dupPersonId,
  targetPersonId,
  moveTargetToDupHouse = false,
  reason = '',
}) {
  if (
    !isTempNewPersonId(dupPersonId) ||
    !isHosxpPersonId(targetPersonId) ||
    dupPersonId === targetPersonId
  ) {
    return {
      ok: false,
      status: 400,
      payload: {
        ok: false,
        error: 'รหัสไม่ถูกต้อง — ต้องรวมจากคนเพิ่มใหม่ (P-...) เข้าสู่รหัส HOSxP เท่านั้น',
      },
    };
  }

  const pairRes = await fetch(
    `${url}/rest/v1/population?${new URLSearchParams({
      person_id: `in.(${dupPersonId},${targetPersonId})`,
      select: '*',
      limit: '2',
    })}`,
    { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }
  );
  if (!pairRes.ok) {
    return {
      ok: false,
      status: 503,
      payload: { ok: false, error: 'ตรวจสอบข้อมูลทั้ง 2 รายการไม่สำเร็จ' },
    };
  }
  const pairRows = await pairRes.json();
  const dupRow = pairRows.find((r) => r.person_id === dupPersonId);
  const targetRow = pairRows.find((r) => r.person_id === targetPersonId);
  if (!dupRow) {
    return {
      ok: false,
      status: 404,
      payload: { ok: false, error: 'ไม่พบรายชื่อคนเพิ่มใหม่ (P-...) — อาจถูกรวมไปแล้ว' },
    };
  }
  if (!targetRow) {
    return {
      ok: false,
      status: 404,
      payload: { ok: false, error: 'ไม่พบรหัส HOSxP ปลายทางในระบบ' },
    };
  }

  const { patch, transferredFields } = buildMergedPopulationPatch(targetRow, dupRow, {
    moveTargetToDupHouse,
  });

  // Prefer atomic PostgreSQL RPC when installed; otherwise fall back cleanly to service-role REST.
  const rpcConfig = databaseConfig(false);
  if (token) {
    const rpcRes = await fetch(`${rpcConfig.url}/rest/v1/rpc/merge_duplicate_new_person`, {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      headers: {
        apikey: rpcConfig.key,
        Authorization: `Bearer ${rpcConfig.key}`,
        'Content-Type': 'application/json',
        'x-app-session': token,
      },
      body: JSON.stringify({
        p_dup_person_id: dupPersonId,
        p_target_person_id: targetPersonId,
        p_patch: patch,
        p_reason: reason || null,
      }),
    });
    const rpcPayload = await rpcRes.json().catch(() => ({}));
    if (rpcRes.ok) {
      return {
        ok: true,
        status: 200,
        payload: {
          ok: true,
          deletedPersonId: dupPersonId,
          targetPersonId,
          transferredFields,
          mode: 'rpc',
        },
      };
    }
    const rawMsg = String(rpcPayload?.message || rpcPayload?.error || '');
    const rawCode = String(rpcPayload?.code || '');
    const rpcMissing =
      rawCode === 'PGRST202' ||
      rawCode === '42883' ||
      rawMsg.includes('Could not find the function');
    if (!rpcMissing) {
      if (rawMsg.includes('FORBIDDEN')) {
        return { ok: false, status: 403, payload: { ok: false, error: 'ไม่มีสิทธิ์รวมรายชื่อ' } };
      }
      if (rawMsg.includes('INVALID_MERGE_IDS')) {
        return { ok: false, status: 400, payload: { ok: false, error: 'รหัสที่ระบุไม่ถูกต้อง' } };
      }
      if (rawMsg.includes('DUP_NOT_FOUND') || rawMsg.includes('TARGET_NOT_FOUND')) {
        return {
          ok: false,
          status: 404,
          payload: { ok: false, error: 'ไม่พบบุคคลที่ต้องการรวมแล้ว กรุณาโหลดหน้าใหม่' },
        };
      }
      return { ok: false, status: 503, payload: { ok: false, error: 'รวมข้อมูลไม่สำเร็จ กรุณาลองใหม่' } };
    }
  }

  // Zero-migration REST fallback
  const patchRes = await fetch(
    `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(targetPersonId)}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    }
  );
  if (!patchRes.ok) {
    return {
      ok: false,
      status: 503,
      payload: {
        ok: false,
        error: 'อัปเดตข้อมูลรหัส HOSxP หลักไม่สำเร็จ ยกเลิกการลบรายการซ้ำเพื่อความปลอดภัย',
      },
    };
  }

  // Best-effort re-point 2570 screening records if table exists
  try {
    const scrRes = await fetch(
      `${url}/rest/v1/annual_health_screenings_2570?${new URLSearchParams({
        person_id: `in.(${dupPersonId},${targetPersonId})`,
        select: 'id,person_id,fiscal_year',
      })}`,
      { headers, cache: 'no-store' }
    );
    if (scrRes.ok) {
      const scrRows = await scrRes.json();
      if (Array.isArray(scrRows) && scrRows.length) {
        const targetYears = new Set(
          scrRows.filter((r) => r.person_id === targetPersonId).map((r) => r.fiscal_year)
        );
        for (const sr of scrRows.filter((r) => r.person_id === dupPersonId)) {
          if (!targetYears.has(sr.fiscal_year)) {
            await fetch(
              `${url}/rest/v1/annual_health_screenings_2570?id=eq.${encodeURIComponent(sr.id)}`,
              {
                method: 'PATCH',
                headers,
                body: JSON.stringify({
                  person_id: targetPersonId,
                  updated_at: new Date().toISOString(),
                }),
              }
            ).catch(() => {});
          } else {
            await fetch(
              `${url}/rest/v1/annual_health_screenings_2570?id=eq.${encodeURIComponent(sr.id)}`,
              { method: 'DELETE', headers }
            ).catch(() => {});
          }
        }
      }
    }
  } catch {
    // optional table
  }

  await fetch(
    `${url}/rest/v1/house_transfer_requests?person_id=eq.${encodeURIComponent(dupPersonId)}`,
    { method: 'DELETE', headers }
  ).catch(() => {});

  const delRes = await fetch(
    `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(dupPersonId)}`,
    { method: 'DELETE', headers }
  );
  if (!delRes.ok) {
    const delErr = await delRes.json().catch(() => ({}));
    if (delRes.status === 409 || String(delErr?.code || '') === '23503') {
      return {
        ok: false,
        status: 409,
        payload: {
          ok: false,
          error:
            'มีประวัติอ้างอิงในระบบ (เช่น ประวัติยืนยันการสำรวจ) กรุณารัน migrations/20261124_merge_duplicate_new_person.sql ใน Supabase SQL Editor ก่อนรวมรายชื่อนี้',
        },
      };
    }
    return { ok: false, status: 503, payload: { ok: false, error: 'ลบรายการซ้ำไม่สำเร็จ กรุณาลองใหม่' } };
  }

  const dupFullname = `${dupRow.title || ''}${dupRow.fname || ''} ${dupRow.lname || ''}`.trim();
  const targetFullname = `${targetRow.title || ''}${targetRow.fname || ''} ${targetRow.lname || ''}`.trim();
  await fetch(`${url}/rest/v1/activity_logs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      user_id: user.userId || null,
      username: user.username || user.displayName || 'staff',
      action: 'MERGE_NEW_PERSON',
      details: `รวมข้อมูลและลบคนเพิ่มใหม่ ${dupFullname} (${dupPersonId}) เข้าสู่รหัส HOSxP ${targetFullname} (${targetPersonId}) บ้านเลขที่ ${
        patch.house || dupRow.house || '-'
      } ม.${patch.moo || dupRow.moo || '-'}${reason ? ` • เหตุผล: ${reason}` : ''}`,
      target_id: targetPersonId,
    }),
  }).catch(() => {});

  return {
    ok: true,
    status: 200,
    payload: {
      ok: true,
      deletedPersonId: dupPersonId,
      targetPersonId,
      transferredFields,
      mode: 'rest',
    },
  };
}

function isValidThaiCid(value) {
  const s = String(value || '').trim();
  if (!/^\d{13}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(s[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(s[12]);
}

function normName(s) {
  return String(s || '')
    .trim()
    .replace(/\s+/g, ' ');
}

function isActiveRecord(row) {
  const discharge = Number(row.person_discharge_id);
  if ([1, 2, 3].includes(discharge)) return false;
  if (Number(row.status_model_version) !== 1 && String(row.residency_type) === '4') return false;
  return true;
}

async function loadIdentityLinksForNewPeople(url, headers, personIds) {
  const map = new Map();
  const ids = [...new Set((Array.isArray(personIds) ? personIds : []).filter(Boolean))];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const inList = chunk.map((id) => `"${String(id).replace(/"/g, '')}"`).join(',');
    try {
      const res = await fetch(
        `${url}/rest/v1/person_identity_links?person_id=in.(${encodeURIComponent(inList)})&select=person_id,hn,hosxp_person_id,verified_at`,
        {
          headers,
          cache: 'no-store',
          signal: AbortSignal.timeout(10000),
        }
      );
      if (res.ok) {
        const rows = await res.json().catch(() => []);
        if (Array.isArray(rows)) {
          for (const row of rows) {
            if (row?.person_id) map.set(row.person_id, row);
          }
        }
      }
    } catch {
      // Fail-safe: leave unlinked if person_identity_links is unavailable.
    }
  }
  return map;
}

async function loadLatestNewPeopleLogsMap(url, headers, action, personIds) {
  const map = new Map();
  const ids = [...new Set((Array.isArray(personIds) ? personIds : []).filter(Boolean))];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const inList = chunk.map((id) => `"${String(id).replace(/"/g, '')}"`).join(',');
    try {
      const res = await fetch(
        `${url}/rest/v1/activity_logs?action=eq.${encodeURIComponent(
          action
        )}&target_id=in.(${encodeURIComponent(
          inList
        )})&select=target_id,details,username,created_at&order=created_at.desc,id.desc&limit=1000`,
        {
          headers,
          cache: 'no-store',
          signal: AbortSignal.timeout(10000),
        }
      );
      if (res.ok) {
        const rows = await res.json().catch(() => []);
        if (Array.isArray(rows)) {
          for (const row of rows) {
            if (!row?.target_id || map.has(row.target_id)) continue;
            let parsed = row.details;
            if (typeof parsed === 'string') {
              try {
                parsed = JSON.parse(parsed);
              } catch {
                parsed = null;
              }
            }
            if (parsed && typeof parsed === 'object') {
              map.set(row.target_id, {
                ...parsed,
                _username: row.username || '',
                _createdAt: row.created_at || null,
              });
            }
          }
        }
      }
    } catch {
      // Fail-safe: return partial/empty map on read error.
    }
  }
  return map;
}

async function fetchAllPages(url, basePath, keyCol, headers, pageSize = 1000) {
  const all = [];
  let offset = 0;
  for (let i = 0; i < 15; i++) {
    const sep = basePath.includes('?') ? '&' : '?';
    const res = await fetch(`${url}${basePath}${sep}limit=${pageSize}&offset=${offset}`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) break;
    const chunk = await res.json();
    if (!Array.isArray(chunk) || !chunk.length) break;
    all.push(...chunk);
    if (chunk.length < pageSize) break;
    offset += pageSize;
  }
  return all;
}

export async function GET() {
  try {
    const user = await currentUser();
    if (!user) return authResponse({ error: 'กรุณาเข้าสู่ระบบ' }, 401);

    const { url, key } = databaseConfig(true);
    const headers = { apikey: key, Authorization: `Bearer ${key}` };

    const popQuery = new URLSearchParams({
      person_id: 'like.P-*',
      select:
        'person_id,cid,title,fname,lname,birth_date,moo,house,vhv,relation,residency_type,person_discharge_id,status_model_version,chronic,latitude,longitude,updated_at',
      order: 'moo.asc,house.asc,fname.asc',
      limit: '5000',
    });

    const candQuery = new URLSearchParams({
      population_id: 'like.P-*',
      select: 'population_id,target_id,base_status,display_status',
      limit: '5000',
    });

    const batchQuery = new URLSearchParams({
      completed_at: 'not.is.null',
      select: 'id,source_name,captured_at,expected_count',
      order: 'captured_at.desc',
      limit: '1',
    });

    const houseBatchQuery = new URLSearchParams({
      completed_at: 'not.is.null',
      select: 'id,captured_at',
      order: 'captured_at.desc',
      limit: '1',
    });

    const [popRes, candRes, batchRes, houseBatchRes] = await Promise.all([
      fetch(`${url}/rest/v1/population?${popQuery}`, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      }),
      fetch(`${url}/rest/v1/hosxp_review_candidates?${candQuery}`, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      }).catch(() => null),
      fetch(`${url}/rest/v1/hosxp_review_batches?${batchQuery}`, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      }).catch(() => null),
      fetch(`${url}/rest/v1/house_gps_batches?${houseBatchQuery}`, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      }).catch(() => null),
    ]);

    if (!popRes.ok) {
      return authResponse({ error: 'โหลดข้อมูลผู้ที่ถูกเพิ่มใหม่ไม่สำเร็จ' }, 503);
    }

    const rawPop = await popRes.json();
    const rawCands = candRes && candRes.ok ? await candRes.json() : [];
    const rawBatches = batchRes && batchRes.ok ? await batchRes.json() : [];
    const rawHouseBatches = houseBatchRes && houseBatchRes.ok ? await houseBatchRes.json() : [];
    const snapshot = rawBatches?.[0] || null;
    const houseBatch = rawHouseBatches?.[0] || null;

    // Load HOSxP house snapshot addresses, identity links (HN issued), follow-up reasons, and HOSxP match suggestions in parallel
    const hosxpHouseSet = new Set();
    const activePersonIds = (rawPop || []).filter(isActiveRecord).map((r) => r.person_id);
    const [snapHouses, linksMap, followupNotesMap, hosxpMatchMap] = await Promise.all([
      houseBatch?.id
        ? fetchAllPages(
            url,
            `/rest/v1/house_gps_snapshot?batch_id=eq.${encodeURIComponent(
              houseBatch.id
            )}&select=moo,address,house_id&order=house_id.asc`,
            'house_id',
            headers,
            1000
          )
        : Promise.resolve([]),
      loadIdentityLinksForNewPeople(url, headers, activePersonIds),
      loadLatestNewPeopleLogsMap(url, headers, 'MISSING_CID_FOLLOWUP_NOTE', activePersonIds),
      loadLatestNewPeopleLogsMap(url, headers, 'HOSXP_MISSING_CID_MATCH', activePersonIds),
    ]);
    for (const sh of snapHouses) {
      hosxpHouseSet.add(`${String(sh.moo || '').trim()}|${String(sh.address || '').trim()}`);
    }

    const candMap = new Map();
    if (Array.isArray(rawCands)) {
      for (const c of rawCands) {
        candMap.set(c.population_id, c);
      }
    }

    const cidCounts = new Map();
    for (const r of rawPop || []) {
      const c = String(r.cid || '').trim();
      if (isValidThaiCid(c)) cidCounts.set(c, (cidCounts.get(c) || 0) + 1);
    }

    const allowedMoos =
      user.role === 'vhv'
        ? new Set(
            String(user.moo || '')
              .split(',')
              .map((m) => m.trim())
              .filter(Boolean)
          )
        : null;
    const vhvDisplay = normName(user.displayName);

    const counts = {
      total: 0,
      linked_hn: 0,
      unlinked_total: 0,
      ready_for_hosxp: 0,
      missing_cid: 0,
      duplicate: 0,
      matched_in_hosxp: 0,
      new_houses: 0,
    };

    const villagesSet = new Set();
    const ownersSet = new Set();
    const rows = [];
    const newHousesMap = new Map();

    for (const r of rawPop || []) {
      if (!isActiveRecord(r)) continue;
      const rowMoo = String(r.moo || '').trim();
      const rowHouse = String(r.house || '').trim();
      const rowVhv = normName(r.vhv);

      if (allowedMoos) {
        if (!allowedMoos.has(rowMoo)) continue;
        if (vhvDisplay && rowVhv !== vhvDisplay) continue;
      }

      const cid = String(r.cid || '').trim();
      const validCid = isValidThaiCid(cid);
      const cand = candMap.get(r.person_id);

      let category = 'missing_cid';
      if (!validCid || cand?.base_status === 'invalid_cid') {
        category = 'missing_cid';
      } else if (
        cand?.base_status === 'duplicate' ||
        cand?.base_status === 'id_conflict' ||
        (cidCounts.get(cid) || 0) > 1
      ) {
        category = 'duplicate';
      } else if (cand?.target_id) {
        category = 'matched_in_hosxp';
      } else {
        category = 'ready_for_hosxp';
      }

      const houseKey = `${rowMoo}|${rowHouse}`;
      const houseInHosxp = hosxpHouseSet.size > 0 ? hosxpHouseSet.has(houseKey) : true;

      const linkRow = linksMap.get(r.person_id) || null;
      const isHnIssued = Boolean(linkRow);
      const rawNote = followupNotesMap.get(r.person_id) || null;
      const followupNote =
        rawNote && rawNote.reasonCode
          ? {
              reasonCode: String(rawNote.reasonCode).trim(),
              note: String(rawNote.note || '').trim(),
              reportedBy: String(rawNote.reportedBy || rawNote._username || '').trim(),
              reportedAt: rawNote.reportedAt || rawNote._createdAt || null,
            }
          : null;
      const rawMatch = hosxpMatchMap.get(r.person_id) || null;
      const hosxpMatchSuggestion =
        rawMatch && rawMatch.maskedCid
          ? {
              tier: String(rawMatch.tier || '').trim(),
              confidence: String(rawMatch.confidence || '').trim(),
              matchedHn: String(rawMatch.matchedHn || '').trim(),
              matchedHosxpPersonId: String(rawMatch.matchedHosxpPersonId || '').trim(),
              maskedCid: String(rawMatch.maskedCid || '').trim(),
              matchedBirthDate: String(rawMatch.matchedBirthDate || '').trim(),
              matchedHouse: String(rawMatch.matchedHouse || '').trim(),
              matchedMoo: String(rawMatch.matchedMoo || '').trim(),
            }
          : null;

      counts.total += 1;
      counts[category] += 1;
      if (isHnIssued) counts.linked_hn += 1;
      else counts.unlinked_total += 1;
      if (rowMoo) villagesSet.add(rowMoo);
      if (rowVhv) ownersSet.add(rowVhv);

      const personObj = {
        person_id: r.person_id,
        cid: validCid ? cid : cid && cid !== '-' ? cid : '',
        valid_cid: validCid,
        title: r.title || '',
        fname: r.fname || '',
        lname: r.lname || '',
        fullname: `${r.title || ''}${r.fname || ''} ${r.lname || ''}`.trim(),
        birth_date: r.birth_date || null,
        moo: rowMoo,
        house: rowHouse,
        vhv: rowVhv || 'ไม่ระบุ',
        relation: r.relation || 'ผู้อาศัย',
        residency_type: String(r.residency_type ?? ''),
        person_discharge_id: Number(r.person_discharge_id || 9),
        chronic: r.chronic || '-',
        updated_at: r.updated_at || null,
        category,
        house_in_hosxp: houseInHosxp,
        hosxp_person_id: cand?.target_id || null,
        hosxp_status: cand?.display_status || cand?.base_status || null,
        linked_hn: linkRow?.hn ? String(linkRow.hn).trim() : '',
        linked_hosxp_person_id: linkRow?.hosxp_person_id
          ? String(linkRow.hosxp_person_id).trim()
          : '',
        is_hn_issued: isHnIssued,
        followup_note: followupNote,
        hosxp_match_suggestion: hosxpMatchSuggestion,
      };
      rows.push(personObj);

      // Group newly added houses (houses containing P-... members that do NOT exist in HOSxP house_gps_snapshot)
      if (!houseInHosxp && rowMoo && rowHouse && rowHouse !== '-') {
        if (!newHousesMap.has(houseKey)) {
          newHousesMap.set(houseKey, {
            key: houseKey,
            moo: rowMoo,
            house: rowHouse,
            vhv: rowVhv || 'ไม่ระบุ',
            has_gps: false,
            latitude: null,
            longitude: null,
            members: [],
            ready_members: 0,
            missing_cid_members: 0,
            latest_updated_at: r.updated_at || null,
          });
        }
        const hEntry = newHousesMap.get(houseKey);
        hEntry.members.push(personObj);
        if (validCid) hEntry.ready_members += 1;
        else hEntry.missing_cid_members += 1;
        const lat = Number(r.latitude);
        const lng = Number(r.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
          hEntry.has_gps = true;
          hEntry.latitude = lat;
          hEntry.longitude = lng;
        }
      }
    }

    const collator = new Intl.Collator('th', { numeric: true });
    const newHouses = [...newHousesMap.values()].sort(
      (a, b) => collator.compare(a.moo, b.moo) || collator.compare(a.house, b.house)
    );
    counts.new_houses = newHouses.length;

    const villages = [...villagesSet].sort(collator.compare);
    const owners = [...ownersSet].sort(collator.compare);

    return authResponse({
      ok: true,
      counts,
      snapshot,
      houseSnapshotAt: houseBatch?.captured_at || null,
      villages,
      owners,
      rows,
      newHouses,
    });
  } catch {
    return authResponse({ error: 'เชื่อมต่อฐานข้อมูลไม่สำเร็จ' }, 503);
  }
}

export async function POST(request) {
  try {
    if (!sameOrigin(request)) return authResponse({ error: 'FORBIDDEN' }, 403);
    const user = await currentUser();
    if (!user) return authResponse({ error: 'กรุณาเข้าสู่ระบบ' }, 401);

    const body = await readBody(request);
    const action = body?.action;
    const { url, key } = databaseConfig(true);
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    };

    if (action === 'check_cid') {
      const cleanCid = String(body.cid || '')
        .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
        .replace(/\D/g, '');
      if (!isValidThaiCid(cleanCid)) {
        return authResponse(
          { ok: false, error: 'เลขบัตรประชาชนไม่ถูกต้อง (ตรวจ 13 หลักและ Checksum)' },
          400
        );
      }

      const q = new URLSearchParams({
        cid: `eq.${cleanCid}`,
        select:
          'person_id,title,fname,lname,birth_date,moo,house,vhv,chronic,residency_type,person_discharge_id',
        limit: '5',
      });
      const res = await fetch(`${url}/rest/v1/population?${q}`, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return authResponse({ ok: false, error: 'ตรวจสอบเลขบัตรไม่สำเร็จ' }, 503);
      const found = (await res.json()).filter(
        (r) => !body.excludePersonId || r.person_id !== body.excludePersonId
      );

      if (found.length > 0) {
        const p = found[0];
        return authResponse({
          ok: true,
          exists: true,
          person: {
            person_id: p.person_id,
            title: p.title || '',
            fname: p.fname || '',
            lname: p.lname || '',
            fullname: `${p.title || ''}${p.fname || ''} ${p.lname || ''}`.trim(),
            birth_date: p.birth_date || null,
            moo: String(p.moo || ''),
            house: String(p.house || ''),
            vhv: p.vhv || 'ไม่ระบุ',
            chronic: p.chronic || 'ปกติ (ไม่มีโรค)',
          },
        });
      }
      return authResponse({ ok: true, exists: false });
    }

    if (action === 'update_identity') {
      if (isReadOnly()) return readOnlyResponse();
      if (!['admin', 'staff', 'vhv'].includes(user.role)) {
        return authResponse({ ok: false, error: 'ไม่มีสิทธิ์แก้ไขข้อมูล' }, 403);
      }

      const personId = String(body.personId || '').trim();
      const cleanCid = String(body.cid || '')
        .replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 3664))
        .replace(/\D/g, '');
      const birthDate = body.birthDate ? String(body.birthDate).trim() : null;

      if (!personId) {
        return authResponse({ ok: false, error: 'ไม่พบรหัสบุคคล' }, 400);
      }
      if (!isValidThaiCid(cleanCid)) {
        return authResponse(
          { ok: false, error: 'เลขบัตรประชาชน 13 หลักไม่ถูกต้อง กรุณาตรวจสอบตัวเลขอีกครั้ง' },
          400
        );
      }
      if (birthDate && !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
        return authResponse({ ok: false, error: 'รูปแบบวันเกิดไม่ถูกต้อง' }, 400);
      }

      const targetQuery = new URLSearchParams({
        person_id: `eq.${personId}`,
        select: 'person_id,moo,house,vhv,fname,lname',
        limit: '1',
      });
      const targetRes = await fetch(`${url}/rest/v1/population?${targetQuery}`, {
        headers,
        cache: 'no-store',
      });
      const targetRows = targetRes.ok ? await targetRes.json() : [];
      const target = targetRows?.[0];
      if (!target) {
        return authResponse({ ok: false, error: 'ไม่พบรายชื่อนี้ในระบบ' }, 404);
      }

      if (user.role === 'vhv') {
        const allowedMoos = String(user.moo || '')
          .split(',')
          .map((m) => m.trim())
          .filter(Boolean);
        if (!allowedMoos.includes(String(target.moo || '').trim())) {
          return authResponse({ ok: false, error: 'แก้ไขได้เฉพาะบุคคลในหมู่ที่รับผิดชอบ' }, 403);
        }
      }

      const dupQuery = new URLSearchParams({
        cid: `eq.${cleanCid}`,
        person_id: `neq.${personId}`,
        select: 'person_id,title,fname,lname,moo,house',
        limit: '2',
      });
      const dupRes = await fetch(`${url}/rest/v1/population?${dupQuery}`, {
        headers,
        cache: 'no-store',
      });
      const dups = dupRes.ok ? await dupRes.json() : [];
      if (dups.length > 0) {
        const d = dups[0];
        return authResponse(
          {
            ok: false,
            duplicate: true,
            error: `เลขบัตรนี้มีอยู่ในระบบแล้ว คือ "${d.title || ''}${d.fname || ''} ${
              d.lname || ''
            }" (บ้านเลขที่ ${d.house || '-'} หมู่ ${d.moo || '-'})`,
            existing: d,
          },
          409
        );
      }

      const updatePayload = {
        cid: cleanCid,
        ...(birthDate ? { birth_date: birthDate } : {}),
        updated_at: new Date().toISOString(),
      };

      const updateRes = await fetch(
        `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(personId)}`,
        {
          method: 'PATCH',
          headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify(updatePayload),
        }
      );
      if (!updateRes.ok) {
        return authResponse({ ok: false, error: 'บันทึกเลขบัตรไม่สำเร็จ' }, 503);
      }

      await fetch(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          user_id: user.userId || null,
          username: user.username || user.displayName || 'user',
          action: 'UPDATE_NEW_PERSON_CID',
          details: `บันทึกเลขบัตร 13 หลัก/วันเกิด ให้ผู้เพิ่มใหม่ ${target.fname || ''} (บ้าน ${
            target.house || '-'
          } ม.${target.moo || '-'})`,
          target_id: personId,
        }),
      }).catch(() => {});

      return authResponse({
        ok: true,
        person_id: personId,
        cid: cleanCid,
        birth_date: birthDate,
      });
    }

    if (action === 'find_merge_candidates') {
      if (!['admin', 'staff'].includes(user.role)) {
        return authResponse(
          { ok: false, error: 'อนุญาตเฉพาะเจ้าหน้าที่หรือผู้ดูแลระบบเท่านั้น' },
          403
        );
      }

      const dupPersonId = String(body.dupPersonId || body.personId || '').trim();
      if (!isTempNewPersonId(dupPersonId)) {
        return authResponse(
          { ok: false, error: 'รหัสคนเพิ่มใหม่ไม่ถูกต้อง (ต้องขึ้นต้นด้วย P-)' },
          400
        );
      }

      const dupRes = await fetch(
        `${url}/rest/v1/population?${new URLSearchParams({
          person_id: `eq.${dupPersonId}`,
          select: '*',
          limit: '1',
        })}`,
        { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }
      );
      if (!dupRes.ok) {
        return authResponse({ ok: false, error: 'โหลดข้อมูลคนเพิ่มใหม่ไม่สำเร็จ' }, 503);
      }
      const dupRows = await dupRes.json();
      const dupRow = dupRows?.[0];
      if (!dupRow) {
        return authResponse({ ok: false, error: 'ไม่พบข้อมูลคนเพิ่มใหม่รหัสนี้ในระบบ' }, 404);
      }

      const dupMoo = String(dupRow.moo || '').trim();
      const dupHouse = String(dupRow.house || '').trim();
      const dupFname = String(dupRow.fname || '').trim();
      const dupBirth = String(dupRow.birth_date || '').trim().slice(0, 10);
      const dupCid = String(dupRow.cid || '').trim();
      const cleanSearch = String(body.search || '')
        .trim()
        .replace(/[^\p{L}\p{N}\s./-]/gu, '')
        .trim()
        .slice(0, 60);

      const queryPool = [];
      const runPopQuery = (paramsObj) =>
        fetch(
          `${url}/rest/v1/population?${new URLSearchParams({
            ...paramsObj,
            person_id: 'not.like.P-*',
            select: '*',
          })}`,
          { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }
        )
          .then((r) => (r.ok ? r.json() : []))
          .catch(() => []);

      if (dupMoo && dupHouse && dupHouse !== '-') {
        queryPool.push(runPopQuery({ moo: `eq.${dupMoo}`, house: `eq.${dupHouse}`, limit: '50' }));
      }
      if (dupFname) {
        queryPool.push(runPopQuery({ fname: `eq.${dupFname}`, limit: '25' }));
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(dupBirth)) {
        queryPool.push(runPopQuery({ birth_date: `eq.${dupBirth}`, limit: '25' }));
      }
      if (isValidThaiCid(dupCid)) {
        queryPool.push(runPopQuery({ cid: `eq.${dupCid}`, limit: '5' }));
      }
      if (cleanSearch.length >= 2) {
        const tokens = cleanSearch.split(/\s+/).filter(Boolean);
        const firstTok = tokens[0] || cleanSearch;
        const restTok = tokens.slice(1).join(' ');
        const orClauses = [`fname.ilike.*${firstTok}*`, `lname.ilike.*${restTok || firstTok}*`];
        if (tokens.length === 1) {
          orClauses.push(`cid.eq.${firstTok}`, `person_id.eq.${firstTok}`);
        }
        queryPool.push(runPopQuery({ or: `(${orClauses.join(',')})`, limit: '20' }));
      }

      const chunks = await Promise.all(queryPool);
      const poolMap = new Map();
      for (const chunk of chunks) {
        for (const row of chunk || []) {
          if (row?.person_id && isHosxpPersonId(row.person_id) && !poolMap.has(row.person_id)) {
            poolMap.set(row.person_id, row);
          }
        }
      }

      const poolRows = [...poolMap.values()];
      const scored = findDuplicateMatches(dupRow, poolRows);
      const scoredIds = new Set(scored.map((m) => m.personId));

      const formatCandidate = (raw, matchMeta) => {
        const cMoo = String(raw.moo || '').trim();
        const cHouse = String(raw.house || '').trim();
        const sameHouse = Boolean(dupMoo && dupHouse && cMoo === dupMoo && cHouse === dupHouse);
        const sameFields = buildMergedPopulationPatch(raw, dupRow, {
          moveTargetToDupHouse: false,
        }).transferredFields;
        const moveFields = buildMergedPopulationPatch(raw, dupRow, {
          moveTargetToDupHouse: true,
        }).transferredFields;
        return {
          person_id: raw.person_id,
          cid: raw.cid || '',
          title: raw.title || '',
          fname: raw.fname || '',
          lname: raw.lname || '',
          fullname: `${raw.title || ''}${raw.fname || ''} ${raw.lname || ''}`.trim(),
          birth_date: raw.birth_date || null,
          moo: cMoo,
          house: cHouse,
          vhv: raw.vhv || 'ไม่ระบุ',
          relation: raw.relation || 'ผู้อาศัย',
          residency_type: String(raw.residency_type ?? ''),
          chronic: raw.chronic || '-',
          sameHouse,
          score: matchMeta.score,
          matchCode: matchMeta.matchCode,
          matchReason: matchMeta.matchReason,
          transferFieldsSameHouse: sameFields,
          transferFieldsWithMove: moveFields,
        };
      };

      const candidates = scored.map((m) => formatCandidate(m.raw, m));
      if (cleanSearch.length >= 2) {
        for (const raw of poolRows) {
          if (scoredIds.has(raw.person_id)) continue;
          candidates.push(
            formatCandidate(raw, {
              score: 10,
              matchCode: 'manual_search',
              matchReason: 'ค้นหาด้วยตนเอง',
            })
          );
        }
      }

      return authResponse({
        ok: true,
        dup: {
          person_id: dupRow.person_id,
          cid: dupRow.cid || '',
          title: dupRow.title || '',
          fname: dupRow.fname || '',
          lname: dupRow.lname || '',
          fullname: `${dupRow.title || ''}${dupRow.fname || ''} ${dupRow.lname || ''}`.trim(),
          birth_date: dupRow.birth_date || null,
          moo: dupMoo,
          house: dupHouse,
          vhv: dupRow.vhv || 'ไม่ระบุ',
          relation: dupRow.relation || 'ผู้อาศัย',
          residency_type: String(dupRow.residency_type ?? ''),
          chronic: dupRow.chronic || '-',
        },
        candidates,
      });
    }

    if (action === 'check_name') {
      if (!['admin', 'staff', 'vhv'].includes(user.role)) {
        return authResponse({ ok: false, error: 'ไม่มีสิทธิ์ใช้งาน' }, 403);
      }
      const cleanFname = String(body.fname || '')
        .replace(/[*(),\r\n]/g, '')
        .trim()
        .replace(/\s+/g, ' ');
      const cleanLname = String(body.lname || '')
        .replace(/[*(),\r\n]/g, '')
        .trim()
        .replace(/\s+/g, ' ');
      const excludePersonId = String(body.excludePersonId || '').trim();
      const currentMoo = String(body.currentMoo || '').trim();
      const currentHouse = String(body.currentHouse || '').trim();

      if (cleanFname.length < 2) {
        return authResponse({ ok: true, matches: [] });
      }

      const qParams = {
        fname: `ilike.*${cleanFname}*`,
        select:
          'person_id,cid,title,fname,lname,birth_date,moo,house,vhv,chronic,residency_type,person_discharge_id,status_model_version',
        limit: '25',
      };
      if (cleanLname.length >= 2) {
        qParams.lname = `ilike.*${cleanLname}*`;
      }

      const res = await fetch(`${url}/rest/v1/population?${new URLSearchParams(qParams)}`, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return authResponse({ ok: false, error: 'ตรวจสอบชื่อซ้ำไม่สำเร็จ' }, 503);
      const rawRows = await res.json();

      const allowedMoos =
        user.role === 'vhv'
          ? new Set(
              String(user.moo || '')
                .split(',')
                .map((m) => m.trim())
                .filter(Boolean)
            )
          : null;

      const normF = normalizePersonNameToken(cleanFname);
      const normL = normalizePersonNameToken(cleanLname);

      const matches = (rawRows || [])
        .filter(
          (r) =>
            isActiveRecord(r) &&
            (!excludePersonId || r.person_id !== excludePersonId) &&
            !(
              currentMoo &&
              currentHouse &&
              String(r.moo || '').trim() === currentMoo &&
              String(r.house || '').trim() === currentHouse
            )
        )
        .map((r) => {
          const rowMoo = String(r.moo || '').trim();
          const inScope = !allowedMoos || allowedMoos.has(rowMoo);
          const exactMatch =
            normalizePersonNameToken(r.fname) === normF &&
            (!normL || normalizePersonNameToken(r.lname) === normL);
          const isTemp = isTempNewPersonId(r.person_id);
          const fullname = `${r.title || ''}${r.fname || ''} ${r.lname || ''}`.trim();
          if (!inScope) {
            return {
              person_id: r.person_id,
              fullname,
              moo: rowMoo,
              house: String(r.house || '').trim(),
              isTemp,
              inScope: false,
              exactMatch,
            };
          }
          return {
            person_id: r.person_id,
            cid: r.cid || '',
            title: r.title || '',
            fname: r.fname || '',
            lname: r.lname || '',
            fullname,
            birth_date: r.birth_date || null,
            moo: rowMoo,
            house: String(r.house || '').trim(),
            vhv: r.vhv || 'ไม่ระบุ',
            chronic: r.chronic || 'ปกติ (ไม่มีโรค)',
            isTemp,
            inScope: true,
            exactMatch,
          };
        })
        .sort(
          (a, b) =>
            Number(b.exactMatch) - Number(a.exactMatch) ||
            Number(b.inScope) - Number(a.inScope) ||
            Number(a.isTemp) - Number(b.isTemp)
        )
        .slice(0, 8);

      return authResponse({ ok: true, matches });
    }

    if (action === 'check_similar_houses') {
      if (!['admin', 'staff', 'vhv'].includes(user.role)) {
        return authResponse({ ok: false, error: 'ไม่มีสิทธิ์ใช้งาน' }, 403);
      }
      const targetMoo = String(body.moo || '').trim();
      const targetHouse = String(body.house || '').trim();
      if (!targetMoo || !targetHouse) {
        return authResponse({ ok: true, normalizedHouse: '', matches: [] });
      }
      if (user.role === 'vhv') {
        const allowedMoos = String(user.moo || '')
          .split(',')
          .map((m) => m.trim())
          .filter(Boolean);
        if (!allowedMoos.includes(targetMoo)) {
          return authResponse({ ok: false, error: 'ไม่มีสิทธิ์เข้าถึงหมู่ ' + targetMoo }, 403);
        }
      }

      const mooRows = await fetchAllPages(
        url,
        `/rest/v1/population?moo=eq.${encodeURIComponent(
          targetMoo
        )}&select=house,relation,title,fname,lname,latitude,longitude,person_discharge_id,status_model_version,residency_type&order=person_id.asc`,
        'person_id',
        headers,
        1000
      );

      const houseMap = new Map();
      for (const r of mooRows) {
        if (!isActiveRecord(r)) continue;
        const hNo = String(r.house || '').trim();
        if (!hNo || hNo === '-') continue;
        if (!houseMap.has(hNo)) {
          houseMap.set(hNo, {
            house: hNo,
            moo: targetMoo,
            memberCount: 0,
            headName: '',
            hasGps: false,
          });
        }
        const entry = houseMap.get(hNo);
        entry.memberCount += 1;
        const full = `${r.title || ''}${r.fname || ''} ${r.lname || ''}`.trim();
        if (String(r.relation || '').trim() === 'เจ้าบ้าน' || !entry.headName) {
          entry.headName = full;
        }
        const lat = Number(r.latitude);
        const lng = Number(r.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
          entry.hasGps = true;
        }
      }

      const matches = findSimilarHouses(targetHouse, [...houseMap.values()], 6);
      return authResponse({
        ok: true,
        normalizedHouse: normalizeHouseNo(targetHouse),
        matches,
      });
    }

    if (action === 'merge_duplicate') {
      if (isReadOnly()) return readOnlyResponse();
      if (!['admin', 'staff'].includes(user.role)) {
        return authResponse(
          { ok: false, error: 'อนุญาตเฉพาะเจ้าหน้าที่หรือผู้ดูแลระบบเท่านั้น' },
          403
        );
      }

      const token = await getSessionToken();
      const result = await executeSingleDuplicateMerge({
        url,
        headers,
        user,
        token,
        dupPersonId: String(body.dupPersonId || '').trim(),
        targetPersonId: String(body.targetPersonId || '').trim(),
        moveTargetToDupHouse: Boolean(body.moveTargetToDupHouse),
        reason: String(body.reason || '').trim().slice(0, 300),
      });
      return authResponse(result.payload, result.status);
    }

    if (action === 'batch_merge') {
      if (isReadOnly()) return readOnlyResponse();
      if (!['admin', 'staff'].includes(user.role)) {
        return authResponse(
          { ok: false, error: 'อนุญาตเฉพาะเจ้าหน้าที่หรือผู้ดูแลระบบเท่านั้น' },
          403
        );
      }
      const pairs = Array.isArray(body.pairs) ? body.pairs : [];
      if (pairs.length < 1 || pairs.length > 50) {
        return authResponse(
          { ok: false, error: 'กรุณาระบุรายการที่จะรวมระหว่าง 1 ถึง 50 รายการต่อครั้ง' },
          400
        );
      }
      const reason = String(body.reason || 'รวมอัตโนมัติรายการที่จับคู่ HOSxP แล้ว').trim().slice(0, 300);
      const token = await getSessionToken();
      const seenDup = new Set();
      const results = [];
      let mergedCount = 0;
      let failedCount = 0;

      for (const pair of pairs) {
        const dupPersonId = String(pair?.dupPersonId || '').trim();
        const targetPersonId = String(pair?.targetPersonId || '').trim();
        if (!dupPersonId || seenDup.has(dupPersonId)) continue;
        seenDup.add(dupPersonId);
        const res = await executeSingleDuplicateMerge({
          url,
          headers,
          user,
          token,
          dupPersonId,
          targetPersonId,
          moveTargetToDupHouse: Boolean(pair?.moveTargetToDupHouse),
          reason,
        });
        if (res.ok) {
          mergedCount += 1;
          results.push({
            dupPersonId,
            targetPersonId,
            ok: true,
            transferredFields: res.payload.transferredFields || [],
          });
        } else {
          failedCount += 1;
          results.push({
            dupPersonId,
            targetPersonId,
            ok: false,
            error: res.payload?.error || 'รวมข้อมูลไม่สำเร็จ',
          });
        }
      }

      return authResponse({ ok: true, mergedCount, failedCount, results });
    }

    if (action === 'merge_house_preview' || action === 'merge_house') {
      if (!['admin', 'staff'].includes(user.role)) {
        return authResponse(
          { ok: false, error: 'อนุญาตเฉพาะเจ้าหน้าที่หรือผู้ดูแลระบบเท่านั้น' },
          403
        );
      }
      if (action === 'merge_house' && isReadOnly()) return readOnlyResponse();

      const targetMoo = String(body.moo || '').trim();
      const fromHouse = String(body.fromHouse || '').trim();
      const toHouse = String(body.toHouse || '').trim();
      const reason = String(body.reason || '').trim().slice(0, 300);

      if (!targetMoo || !fromHouse || !toHouse || fromHouse === '-' || toHouse === '-') {
        return authResponse({ ok: false, error: 'กรุณาระบุหมู่ บ้านต้นทาง และบ้านปลายทางให้ครบถ้วน' }, 400);
      }
      if (fromHouse === toHouse) {
        return authResponse({ ok: false, error: 'บ้านต้นทางและบ้านปลายทางต้องไม่ซ้ำกัน' }, 400);
      }

      const [fromRes, toRes] = await Promise.all([
        fetch(
          `${url}/rest/v1/population?${new URLSearchParams({
            moo: `eq.${targetMoo}`,
            house: `eq.${fromHouse}`,
            select: '*',
            limit: '200',
          })}`,
          { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }
        ),
        fetch(
          `${url}/rest/v1/population?${new URLSearchParams({
            moo: `eq.${targetMoo}`,
            house: `eq.${toHouse}`,
            select: '*',
            limit: '200',
          })}`,
          { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }
        ),
      ]);
      if (!fromRes.ok || !toRes.ok) {
        return authResponse({ ok: false, error: 'ตรวจสอบข้อมูลบ้านไม่สำเร็จ' }, 503);
      }

      const allFromRows = (await fromRes.json()) || [];
      const allToRows = (await toRes.json()) || [];
      const fromRows = allFromRows.filter(isActiveRecord);
      const toRows = allToRows.filter(isActiveRecord);

      const toVhvRow = toRows.find((r) => r.vhv && String(r.vhv).trim() && String(r.vhv).trim() !== 'ไม่ระบุ');
      const toVhv = toVhvRow ? String(toVhvRow.vhv).trim() : '';
      const toGpsRow = toRows.find((r) => {
        const lat = Number(r.latitude);
        const lng = Number(r.longitude);
        return Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0;
      });
      const toGps = toGpsRow
        ? { latitude: Number(toGpsRow.latitude), longitude: Number(toGpsRow.longitude) }
        : null;

      const hosxpToRows = toRows.filter((r) => isHosxpPersonId(r.person_id));
      const duplicateWarnings = [];
      for (const pRow of fromRows.filter((r) => isTempNewPersonId(r.person_id))) {
        const matches = findDuplicateMatches(pRow, hosxpToRows);
        if (matches.length > 0) {
          const top = matches[0];
          duplicateWarnings.push({
            dupPersonId: pRow.person_id,
            dupFullname: `${pRow.title || ''}${pRow.fname || ''} ${pRow.lname || ''}`.trim(),
            targetPersonId: top.personId,
            targetFullname: `${top.raw.title || ''}${top.raw.fname || ''} ${top.raw.lname || ''}`.trim(),
            matchReason: top.matchReason,
          });
        }
      }

      if (action === 'merge_house_preview') {
        return authResponse({
          ok: true,
          moo: targetMoo,
          fromHouse,
          toHouse,
          fromCount: fromRows.length,
          toCount: toRows.length,
          toExists: toRows.length > 0,
          toVhv: toVhv || 'ไม่ระบุ',
          toHasGps: Boolean(toGps),
          duplicateWarnings,
        });
      }

      if (allFromRows.length === 0) {
        return authResponse({ ok: false, error: `ไม่พบข้อมูลบ้านเลขที่ ${fromHouse} ม.${targetMoo}` }, 404);
      }
      if (toRows.length === 0) {
        return authResponse(
          { ok: false, error: `ไม่พบบ้านเลขที่ปลายทาง ${toHouse} ม.${targetMoo} (ต้องรวมเข้าบ้านที่มีอยู่ในระบบเท่านั้น)` },
          400
        );
      }

      const housePatch = {
        house: toHouse,
        ...(toVhv ? { vhv: toVhv } : {}),
        ...(toGps ? { latitude: toGps.latitude, longitude: toGps.longitude } : {}),
        updated_at: new Date().toISOString(),
      };

      const moveRes = await fetch(
        `${url}/rest/v1/population?${new URLSearchParams({
          moo: `eq.${targetMoo}`,
          house: `eq.${fromHouse}`,
        })}`,
        {
          method: 'PATCH',
          headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify(housePatch),
        }
      );
      if (!moveRes.ok) {
        return authResponse({ ok: false, error: 'รวมบ้านไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' }, 503);
      }

      await fetch(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          user_id: user.userId || null,
          username: user.username || user.displayName || 'staff',
          action: 'MERGE_HOUSE',
          details: `รวมบ้านเลขที่ผิด ${fromHouse} → ${toHouse} (หมู่ ${targetMoo}) จำนวน ${allFromRows.length} รายการ${
            reason ? ` • เหตุผล: ${reason}` : ''
          }`,
          target_id: `${targetMoo}-${toHouse}`,
        }),
      }).catch(() => {});

      return authResponse({
        ok: true,
        movedCount: fromRows.length || allFromRows.length,
        moo: targetMoo,
        fromHouse,
        toHouse,
        targetVhv: toVhv || 'คงเดิม',
      });
    }

    if (action === 'delete_new_person') {
      if (isReadOnly()) return readOnlyResponse();
      if (!['admin', 'staff'].includes(user.role)) {
        return authResponse(
          { ok: false, error: 'อนุญาตเฉพาะเจ้าหน้าที่หรือผู้ดูแลระบบเท่านั้น' },
          403
        );
      }

      const personId = String(body.personId || '').trim();
      const reason = String(body.reason || '').trim().slice(0, 300);

      if (!isTempNewPersonId(personId)) {
        return authResponse(
          { ok: false, error: 'ลบได้เฉพาะคนเพิ่มใหม่ชั่วคราว (P-...) เท่านั้น ห้ามลบรหัส HOSxP' },
          400
        );
      }
      if (reason.length < 3) {
        return authResponse({ ok: false, error: 'กรุณาระบุเหตุผลการลบอย่างน้อย 3 ตัวอักษร' }, 400);
      }

      const targetRes = await fetch(
        `${url}/rest/v1/population?${new URLSearchParams({
          person_id: `eq.${personId}`,
          select: 'person_id,title,fname,lname,moo,house',
          limit: '1',
        })}`,
        { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }
      );
      if (!targetRes.ok) {
        return authResponse({ ok: false, error: 'ตรวจสอบรายการที่ต้องการลบไม่สำเร็จ' }, 503);
      }
      const targetRow = (await targetRes.json())?.[0];
      if (!targetRow) {
        return authResponse({ ok: false, error: 'ไม่พบรายชื่อนี้ในระบบ — อาจถูกลบไปแล้ว' }, 404);
      }

      await fetch(
        `${url}/rest/v1/house_transfer_requests?person_id=eq.${encodeURIComponent(personId)}`,
        { method: 'DELETE', headers }
      ).catch(() => {});
      await fetch(
        `${url}/rest/v1/annual_health_screenings_2570?person_id=eq.${encodeURIComponent(personId)}`,
        { method: 'DELETE', headers }
      ).catch(() => {});

      const delRes = await fetch(
        `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(personId)}`,
        { method: 'DELETE', headers }
      );
      if (!delRes.ok) {
        const delErr = await delRes.json().catch(() => ({}));
        if (delRes.status === 409 || String(delErr?.code || '') === '23503') {
          return authResponse(
            {
              ok: false,
              error: 'มีประวัติอ้างอิงในระบบ (เช่น ประวัติยืนยันสำรวจ) กรุณาใช้ปุ่ม "รวมและลบซ้ำ" แทน',
            },
            409
          );
        }
        return authResponse({ ok: false, error: 'ลบรายการไม่สำเร็จ กรุณาลองใหม่' }, 503);
      }

      const fullname = `${targetRow.title || ''}${targetRow.fname || ''} ${targetRow.lname || ''}`.trim();
      await fetch(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          user_id: user.userId || null,
          username: user.username || user.displayName || 'staff',
          action: 'DELETE_NEW_PERSON',
          details: `ลบรายการคนเพิ่มใหม่ที่คีย์ผิด ${fullname} (${personId}) บ้าน ${targetRow.house || '-'} ม.${
            targetRow.moo || '-'
          } • เหตุผล: ${reason}`,
          target_id: personId,
        }),
      }).catch(() => {});

      return authResponse({ ok: true, deletedPersonId: personId });
    }

    if (action === 'save_temp_house_gps') {
      if (isReadOnly()) return readOnlyResponse();
      if (!['admin', 'staff', 'vhv'].includes(user.role)) {
        return authResponse({ ok: false, error: 'ไม่มีสิทธิ์บันทึกพิกัด' }, 403);
      }

      const targetMoo = String(body.moo ?? '').trim();
      const targetHouse = String(body.house ?? '').trim();
      const hasRawLat = body.latitude !== null && body.latitude !== undefined && body.latitude !== '';
      const hasRawLng = body.longitude !== null && body.longitude !== undefined && body.longitude !== '';
      const hasRawAcc = body.accuracy !== null && body.accuracy !== undefined && body.accuracy !== '';
      const rawLat = hasRawLat ? Number(body.latitude) : NaN;
      const rawLng = hasRawLng ? Number(body.longitude) : NaN;
      const accuracy = hasRawAcc ? Number(body.accuracy) : NaN;

      if (!targetMoo || !targetHouse || targetHouse === '-') {
        return authResponse({ ok: false, error: 'กรุณาระบุหมู่และบ้านเลขที่ให้ถูกต้อง' }, 400);
      }
      if (user.role === 'vhv') {
        const allowedMoos = String(user.moo || '')
          .split(',')
          .map((m) => m.trim())
          .filter(Boolean);
        if (!allowedMoos.includes(targetMoo)) {
          return authResponse({ ok: false, error: 'ไม่มีสิทธิ์เข้าถึงหมู่ ' + targetMoo }, 403);
        }
      }
      if (
        !Number.isFinite(rawLat) ||
        !Number.isFinite(rawLng) ||
        !Number.isFinite(accuracy) ||
        rawLat < -90 ||
        rawLat > 90 ||
        rawLng < -180 ||
        rawLng > 180 ||
        (rawLat === 0 && rawLng === 0) ||
        accuracy < 0 ||
        accuracy > 100
      ) {
        return authResponse(
          { ok: false, error: 'ค่าพิกัดหรือความคลาดเคลื่อนไม่ถูกต้อง (ต้องคลาดเคลื่อนไม่เกิน 100 เมตร)' },
          400
        );
      }

      const latitude = Math.round(rawLat * 1e7) / 1e7;
      const longitude = Math.round(rawLng * 1e7) / 1e7;

      // Never bypass HOSxP GPS queue if the house already exists in HOSxP house_gps_snapshot
      const batchRes = await fetch(
        `${url}/rest/v1/house_gps_batches?${new URLSearchParams({
          completed_at: 'not.is.null',
          select: 'id',
          order: 'captured_at.desc',
          limit: '1',
        })}`,
        { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }
      ).catch(() => null);
      if (batchRes?.ok) {
        const batches = await batchRes.json().catch(() => []);
        const latestBatchId = batches?.[0]?.id;
        if (latestBatchId) {
          const snapRes = await fetch(
            `${url}/rest/v1/house_gps_snapshot?${new URLSearchParams({
              batch_id: `eq.${latestBatchId}`,
              moo: `eq.${targetMoo}`,
              address: `eq.${targetHouse}`,
              select: 'house_id',
              limit: '1',
            })}`,
            { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }
          ).catch(() => null);
          if (snapRes?.ok) {
            const snapRows = await snapRes.json().catch(() => []);
            if (Array.isArray(snapRows) && snapRows.length > 0) {
              return authResponse(
                {
                  ok: false,
                  code: 'HOUSE_IN_HOSXP',
                  error: 'บ้านนี้มีอยู่ในฐาน HOSxP แล้ว กรุณาใช้ระบบปักพิกัดปกติ',
                },
                409
              );
            }
          }
        }
      }

      const existsRes = await fetch(
        `${url}/rest/v1/population?${new URLSearchParams({
          moo: `eq.${targetMoo}`,
          house: `eq.${targetHouse}`,
          select: 'person_id',
          limit: '1',
        })}`,
        { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }
      );
      if (!existsRes.ok) {
        return authResponse({ ok: false, error: 'ตรวจสอบข้อมูลบ้านในระบบไม่สำเร็จ' }, 503);
      }
      const existingRows = await existsRes.json().catch(() => []);
      if (!Array.isArray(existingRows) || existingRows.length === 0) {
        return authResponse(
          { ok: false, error: 'ไม่พบบ้านเลขที่นี้ในฐานสำรวจ กรุณาเพิ่มสมาชิกก่อนปักพิกัด' },
          404
        );
      }

      const patchRes = await fetch(
        `${url}/rest/v1/population?${new URLSearchParams({
          moo: `eq.${targetMoo}`,
          house: `eq.${targetHouse}`,
          select: 'person_id',
        })}`,
        {
          method: 'PATCH',
          headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify({ latitude, longitude }),
          signal: AbortSignal.timeout(15000),
        }
      );
      if (!patchRes.ok) {
        return authResponse({ ok: false, error: 'บันทึกพิกัดชั่วคราวไม่สำเร็จ กรุณาลองใหม่' }, 503);
      }
      const patched = await patchRes.json().catch(() => []);
      const updatedCount = Array.isArray(patched) ? patched.length : existingRows.length;

      await fetch(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          user_id: user.userId || null,
          username: user.username || user.displayName || 'vhv',
          action: 'TEMP_HOUSE_GPS',
          details: `ปักพิกัดชั่วคราวบ้านใหม่ ม.${targetMoo} บ้านเลขที่ ${targetHouse} (${latitude}, ${longitude} ±${Math.round(
            accuracy
          )} ม.) • อัปเดต ${updatedCount} คน`,
          target_id: `${targetMoo}:${targetHouse}`,
        }),
      }).catch(() => {});

      return authResponse({
        ok: true,
        mode: 'temp_new_house_gps',
        moo: targetMoo,
        house: targetHouse,
        latitude,
        longitude,
        accuracy: Math.round(accuracy * 10) / 10,
        updatedCount,
      });
    }

    if (action === 'report_missing_cid_reason') {
      if (isReadOnly()) return readOnlyResponse();
      if (!['admin', 'staff', 'vhv'].includes(user.role)) {
        return authResponse({ ok: false, error: 'ไม่มีสิทธิ์แจ้งสถานะติดตาม' }, 403);
      }

      const personId = String(body.personId || '').trim();
      const reasonCode = String(body.reasonCode || '').trim();
      const note = String(body.note || '').trim().slice(0, 200);
      const allowedReasons = new Set([
        '',
        'newborn_pending',
        'foreign_no_thai_cid',
        'moved_or_not_found',
        'duplicate_entry',
        'refused_or_lost_card',
      ]);

      if (!personId || !personId.startsWith('P-')) {
        return authResponse({ ok: false, error: 'รหัสบุคคลไม่ถูกต้อง' }, 400);
      }
      if (!allowedReasons.has(reasonCode)) {
        return authResponse({ ok: false, error: 'รหัสเหตุผลไม่ถูกต้อง' }, 400);
      }

      const targetRes = await fetch(
        `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(
          personId
        )}&select=person_id,moo,house&limit=1`,
        { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }
      );
      const targetRows = targetRes.ok ? await targetRes.json().catch(() => []) : [];
      const target = targetRows?.[0];
      if (!target) {
        return authResponse({ ok: false, error: 'ไม่พบรายชื่อนี้ในระบบ' }, 404);
      }

      if (user.role === 'vhv') {
        const allowedMoos = String(user.moo || '')
          .split(',')
          .map((m) => m.trim())
          .filter(Boolean);
        if (!allowedMoos.includes(String(target.moo || '').trim())) {
          return authResponse({ ok: false, error: 'แจ้งสถานะได้เฉพาะบุคคลในหมู่ที่รับผิดชอบ' }, 403);
        }
      }

      const reportedBy = user.displayName || user.username || user.role;
      const reportedAt = new Date().toISOString();
      const insRes = await fetch(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify([
          {
            user_id: user.userId || null,
            username: reportedBy,
            action: 'MISSING_CID_FOLLOWUP_NOTE',
            target_id: personId,
            details: JSON.stringify({ reasonCode, note, reportedBy, reportedAt }),
          },
        ]),
        signal: AbortSignal.timeout(10000),
      });
      if (!insRes.ok) {
        return authResponse({ ok: false, error: 'บันทึกสถานะติดตามไม่สำเร็จ' }, 502);
      }
      return authResponse({
        ok: true,
        followup_note: reasonCode ? { reasonCode, note, reportedBy, reportedAt } : null,
      });
    }

    return authResponse({ error: 'INVALID_ACTION' }, 400);
  } catch {
    return authResponse({ error: 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่' }, 503);
  }
}
