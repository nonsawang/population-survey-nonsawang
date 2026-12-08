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
  cleanCidDigits,
  buildVhvUsername,
  normalizeVhvName,
  parseMooList,
  computeVhvSyncDiff,
  groupHousesFromPopulation,
  analyzeVhvSyncHealth,
} from '@/lib/vhv-admin-utils.mjs';

export const dynamic = 'force-dynamic';

const ADMIN_ERROR_LABELS = {
  PASSWORD_TOO_SHORT: 'รหัสผ่านต้องมีความยาวอย่างน้อย 8 ตัวอักษร',
  VILLAGE_REQUIRED: 'กรุณาระบุหมู่รับผิดชอบของ อสม. เป็นตัวเลขเท่านั้น (เช่น 1 หรือ 1,2)',
  USERNAME_EXISTS: 'บัญชีผู้ใช้นี้ (หรือเลขบัตร 6 หลักท้ายของ อสม. นี้) มีอยู่ในระบบแล้ว',
  INVALID_USER: 'ข้อมูลไม่ครบหรือไม่ถูกต้อง กรุณาตรวจสอบชื่อ-สกุล, Username และรหัสผ่าน',
  ADMIN_REQUIRED: 'ต้องเข้าสู่ระบบด้วยบัญชี Admin เท่านั้น',
  LAST_ADMIN: 'ไม่สามารถปิดใช้งานหรือเปลี่ยนสิทธิ์ Admin คนสุดท้ายของระบบได้',
  USER_NOT_FOUND: 'ไม่พบบัญชีผู้ใช้งานนี้ในระบบ',
};

function serviceHeaders(key, extra = {}) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function requireAdmin() {
  const token = await getSessionToken();
  const user = await currentUser(token);
  if (!user) {
    return { errorResponse: authResponse({ ok: false, error: 'กรุณาเข้าสู่ระบบใหม่' }, 401) };
  }
  if (user.role !== 'admin') {
    return { errorResponse: authResponse({ ok: false, error: 'หน้านี้สำหรับ Admin เท่านั้น' }, 403) };
  }
  return { user, token };
}

async function callSaveUserRpc({ url, anonKey, token, payload }) {
  const res = await fetch(`${url}/rest/v1/rpc/app_admin_save_user`, {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      'Content-Type': 'application/json',
      ...(token ? { 'x-app-session': token } : {}),
    },
    body: JSON.stringify(payload),
  });
  const rpcData = await res.json().catch(() => ({}));
  const rawCode = String(rpcData?.message || rpcData?.error || '');
  if (!res.ok || rpcData?.error) {
    const matchedKey = Object.keys(ADMIN_ERROR_LABELS).find((k) => rawCode.includes(k));
    const message = matchedKey ? ADMIN_ERROR_LABELS[matchedKey] : rawCode || 'บันทึกบัญชีผู้ใช้ไม่สำเร็จ';
    return {
      ok: false,
      status: matchedKey === 'ADMIN_REQUIRED' ? 403 : 400,
      error: message,
      code: matchedKey || null,
    };
  }
  return { ok: true, id: rpcData?.id || payload.p_id || null };
}

async function fetchAllVhvData({ url, headers }) {
  const res = await fetch(
    `${url}/rest/v1/vhv_data?${new URLSearchParams({ select: 'name,moo', limit: '2000' })}`,
    { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }
  );
  if (!res.ok) return [];
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) ? rows : [];
}

async function syncVhvDataRows({ url, headers, toDelete = [], toEnsure = [], activeOtherUsers = [] }) {
  const currentRows = await fetchAllVhvData({ url, headers });
  const existingKeys = new Set(
    currentRows.map((r) => `${String(r.name || '').trim()}::${String(r.moo || '').trim()}`)
  );
  const existingNormKeys = new Set(
    currentRows.map((r) => `${normalizeVhvName(r.name)}::${String(r.moo || '').trim()}`)
  );

  const otherOwnedKeys = new Set();
  for (const u of activeOtherUsers) {
    const uName = normalizeVhvName(u.display_name);
    if (!uName) continue;
    for (const m of parseMooList(u.moo)) {
      otherOwnedKeys.add(`${uName}::${m}`);
    }
  }

  let deletedCount = 0;
  for (const item of toDelete) {
    const rawName = String(item.name || '').trim();
    const normName = normalizeVhvName(rawName);
    const moo = String(item.moo || '').trim();
    if (!rawName || !moo) continue;
    if (otherOwnedKeys.has(`${normName}::${moo}`)) continue;

    // Delete any exact or whitespace-variant match in vhv_data
    const matchingNames = new Set(
      currentRows
        .filter((r) => String(r.moo || '').trim() === moo && normalizeVhvName(r.name) === normName)
        .map((r) => String(r.name || ''))
    );
    if (existingKeys.has(`${rawName}::${moo}`)) matchingNames.add(rawName);

    for (const delName of matchingNames) {
      const delRes = await fetch(
        `${url}/rest/v1/vhv_data?${new URLSearchParams({
          name: `eq.${delName}`,
          moo: `eq.${moo}`,
        })}`,
        { method: 'DELETE', headers, signal: AbortSignal.timeout(10000) }
      );
      if (delRes.ok) deletedCount += 1;
    }
  }

  let insertedCount = 0;
  for (const item of toEnsure) {
    const name = normalizeVhvName(item.name);
    const moo = String(item.moo || '').trim();
    if (!name || !moo) continue;
    const normKey = `${name}::${moo}`;
    if (existingNormKeys.has(normKey)) continue;
    const insRes = await fetch(`${url}/rest/v1/vhv_data`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({ name, moo }),
      signal: AbortSignal.timeout(10000),
    });
    if (insRes.ok) {
      existingNormKeys.add(normKey);
      insertedCount += 1;
    }
  }

  return { deletedCount, insertedCount };
}

async function writeAuditLog({ url, headers, user, action, details, targetId = null }) {
  await fetch(`${url}/rest/v1/activity_logs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      user_id: user.userId || null,
      username: user.username || user.displayName || 'admin',
      action,
      details,
      target_id: targetId ? String(targetId) : null,
    }),
  }).catch(() => {});
}

async function fetchAllVhvAccounts({ url, headers }) {
  const res = await fetch(
    `${url}/rest/v1/app_users?${new URLSearchParams({
      role: 'eq.vhv',
      select: 'id,username,display_name,role,moo,is_active,last_login,created_at,line_user_id',
      order: 'is_active.desc,display_name.asc',
      limit: '500',
    })}`,
    { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }
  );
  if (!res.ok) return null;
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) ? rows : [];
}

async function fetchSingleVhv({ url, headers, vhvId }) {
  const res = await fetch(
    `${url}/rest/v1/app_users?${new URLSearchParams({
      id: `eq.${vhvId}`,
      select: 'id,username,display_name,role,moo,is_active,last_login,created_at,line_user_id',
      limit: '1',
    })}`,
    { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) }
  );
  if (!res.ok) return { ok: false, status: 503, row: null };
  const rows = await res.json().catch(() => []);
  return { ok: true, status: 200, row: Array.isArray(rows) ? rows[0] || null : null };
}

async function fetchPopulationAll({ url, headers, select = 'person_id,vhv,moo,house', vhvFilter = null }) {
  const rows = [];
  let lastPersonId = null;
  for (let page = 0; page < 40; page += 1) {
    const params = new URLSearchParams({
      select,
      order: 'person_id.asc',
      limit: '1000',
    });
    if (vhvFilter !== null) params.set('vhv', `eq.${vhvFilter}`);
    if (lastPersonId !== null) params.set('person_id', `gt.${lastPersonId}`);
    const popRes = await fetch(`${url}/rest/v1/population?${params}`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    if (!popRes.ok) return { ok: false, rows: [] };
    const batch = await popRes.json().catch(() => []);
    if (!Array.isArray(batch) || batch.length === 0) break;
    rows.push(...batch);
    const nextId = String(batch[batch.length - 1]?.person_id || '');
    if (batch.length < 1000 || !nextId || nextId === lastPersonId) break;
    lastPersonId = nextId;
  }
  return { ok: true, rows };
}

async function executeSplitReassignments({
  url,
  headers,
  sourceNames,
  assignments,
  activeVhvsById,
  activeOtherUsers = [],
}) {
  if (!Array.isArray(assignments) || assignments.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'กรุณากำหนดบ้านที่จะโอนอย่างน้อย 1 หลัง',
    };
  }

  const normalizedSourceNames = Array.from(
    new Set(
      (sourceNames || []).flatMap((n) => [String(n || ''), normalizeVhvName(n)]).filter(Boolean)
    )
  );
  if (normalizedSourceNames.length === 0) {
    return { ok: false, status: 400, error: 'ไม่พบชื่อ อสม. ต้นทาง' };
  }

  // Validate and deduplicate by house key
  const deduped = new Map();
  for (const item of assignments) {
    const moo = String(item?.moo ?? '').trim();
    const house = String(item?.house ?? '').trim();
    const targetVhvId = String(item?.targetVhvId ?? '').trim();
    if (!moo || !house || !targetVhvId) {
      return {
        ok: false,
        status: 400,
        error: 'ข้อมูลบ้านหรือ อสม. ปลายทางไม่ครบถ้วน',
      };
    }
    const targetUser = activeVhvsById.get(targetVhvId);
    if (!targetUser || targetUser.is_active === false || targetUser.role !== 'vhv') {
      return {
        ok: false,
        status: 400,
        error: 'พบ อสม. ปลายทางที่ไม่อยู่ในสถานะใช้งาน',
      };
    }
    deduped.set(`${moo}::${house}`, { moo, house, targetUser });
  }

  const items = Array.from(deduped.values());
  const movedPersonIds = new Set();
  const movedHouseKeys = new Set();
  const breakdownMap = new Map();
  const ensurePairsMap = new Map();

  for (let i = 0; i < items.length; i += 5) {
    const chunk = items.slice(i, i + 5);
    const results = await Promise.all(
      chunk.map(async ({ moo, house, targetUser }) => {
        const targetName =
          normalizeVhvName(targetUser.display_name) || String(targetUser.display_name || '').trim();
        let anyFailed = false;
        const matchedRows = [];

        for (const srcName of normalizedSourceNames) {
          const patchRes = await fetch(
            `${url}/rest/v1/population?${new URLSearchParams({
              vhv: `eq.${srcName}`,
              moo: `eq.${moo}`,
              house: `eq.${house}`,
              select: 'person_id,moo,house',
            })}`,
            {
              method: 'PATCH',
              headers: { ...headers, Prefer: 'return=representation' },
              body: JSON.stringify({ vhv: targetName }),
              signal: AbortSignal.timeout(15000),
            }
          );
          if (!patchRes.ok) {
            anyFailed = true;
            break;
          }
          const patched = await patchRes.json().catch(() => []);
          if (Array.isArray(patched)) matchedRows.push(...patched);
        }

        return { anyFailed, matchedRows, targetUser, targetName, moo };
      })
    );

    for (const resItem of results) {
      if (resItem.anyFailed) {
        return {
          ok: false,
          status: 503,
          error: 'โอนบ้านบางหลังไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
        };
      }
      const { targetUser, targetName, matchedRows, moo } = resItem;
      for (const m of [...parseMooList(targetUser.moo), moo]) {
        if (m) ensurePairsMap.set(`${targetName}::${m}`, { name: targetName, moo: m });
      }

      if (matchedRows.length === 0) continue;
      let entry = breakdownMap.get(targetUser.id);
      if (!entry) {
        entry = {
          targetVhvId: targetUser.id,
          targetVhvName: targetName,
          houses: new Set(),
          persons: new Set(),
        };
        breakdownMap.set(targetUser.id, entry);
      }
      for (const r of matchedRows) {
        const pid = String(r?.person_id || '');
        const rMoo = String(r?.moo || moo).trim();
        const rHouse = String(r?.house || '').trim();
        if (pid) {
          movedPersonIds.add(pid);
          entry.persons.add(pid);
        }
        if (rHouse) {
          const hk = `${rMoo}::${rHouse}`;
          movedHouseKeys.add(hk);
          entry.houses.add(hk);
        }
      }
    }
  }

  if (ensurePairsMap.size > 0) {
    await syncVhvDataRows({
      url,
      headers,
      toDelete: [],
      toEnsure: Array.from(ensurePairsMap.values()),
      activeOtherUsers,
    });
  }

  const breakdown = Array.from(breakdownMap.values()).map((b) => ({
    targetVhvId: b.targetVhvId,
    targetVhvName: b.targetVhvName,
    houseCount: b.houses.size,
    personCount: b.persons.size,
  }));

  return {
    ok: true,
    reassignedPersons: movedPersonIds.size,
    reassignedHouses: movedHouseKeys.size,
    breakdown,
  };
}

export async function GET(request) {
  try {
    const auth = await requireAdmin();
    if (auth.errorResponse) return auth.errorResponse;

    const { url, key } = databaseConfig(true);
    const headers = serviceHeaders(key);
    const searchParams = request?.url
      ? new URL(request.url).searchParams
      : new URLSearchParams();
    const mode = String(searchParams.get('mode') || '').trim();

    if (mode === 'houses') {
      const vhvId = String(searchParams.get('vhvId') || '').trim();
      let rawName = String(searchParams.get('vhvName') || '').trim();
      if (vhvId) {
        const lookup = await fetchSingleVhv({ url, headers, vhvId });
        if (!lookup.ok) {
          return authResponse({ ok: false, error: 'โหลดข้อมูล อสม. ไม่สำเร็จ' }, 503);
        }
        if (!lookup.row) {
          return authResponse({ ok: false, error: 'ไม่พบบัญชี อสม. นี้ในระบบ' }, 404);
        }
        rawName = String(lookup.row.display_name || '');
      }
      if (!rawName) {
        return authResponse({ ok: false, error: 'กรุณาระบุชื่อหรือรหัส อสม.' }, 400);
      }

      const candidateNames = Array.from(
        new Set([rawName, normalizeVhvName(rawName)].filter(Boolean))
      );
      const personById = new Map();
      for (const nameFilter of candidateNames) {
        const resPop = await fetchPopulationAll({
          url,
          headers,
          select: 'person_id,moo,house,vhv,title,fname,lname,relation',
          vhvFilter: nameFilter,
        });
        if (!resPop.ok) {
          return authResponse({ ok: false, error: 'โหลดรายชื่อบ้านของ อสม. ไม่สำเร็จ' }, 503);
        }
        for (const r of resPop.rows) {
          if (r?.person_id) personById.set(String(r.person_id), r);
        }
      }

      const uniqueRows = Array.from(personById.values());
      const houses = groupHousesFromPopulation(uniqueRows);
      return authResponse({
        ok: true,
        vhvName: normalizeVhvName(rawName),
        houses,
        totalHouses: houses.length,
        totalPersons: uniqueRows.length,
      });
    }

    if (mode === 'sync_check') {
      const [vhvUsers, vhvDataRows, popRes] = await Promise.all([
        fetchAllVhvAccounts({ url, headers }),
        fetchAllVhvData({ url, headers }),
        fetchPopulationAll({ url, headers, select: 'person_id,vhv,moo,house' }),
      ]);
      if (!vhvUsers || !popRes.ok) {
        return authResponse({ ok: false, error: 'สแกนสุขภาพข้อมูล อสม. ไม่สำเร็จ' }, 503);
      }
      const health = analyzeVhvSyncHealth({
        vhvUsers,
        vhvDataRows,
        populationRows: popRes.rows,
      });
      const activeVhvs = vhvUsers
        .filter((u) => u.is_active !== false)
        .map((u) => ({
          id: u.id,
          username: u.username,
          display_name: u.display_name,
          moo: u.moo || '',
        }));
      return authResponse({
        ok: true,
        ...health,
        activeVhvs,
      });
    }

    const [vhvUsers, vhvDataRows, popRes] = await Promise.all([
      fetchAllVhvAccounts({ url, headers }),
      fetchAllVhvData({ url, headers }),
      fetchPopulationAll({ url, headers, select: 'person_id,vhv,moo,house' }),
    ]);

    if (!vhvUsers) {
      return authResponse({ ok: false, error: 'โหลดข้อมูล อสม. ไม่สำเร็จ' }, 503);
    }
    if (!popRes.ok) {
      return authResponse({ ok: false, error: 'โหลดยอดบ้านที่ อสม. ดูแลไม่สำเร็จ' }, 503);
    }

    const workloadMap = new Map();
    for (const r of popRes.rows) {
      const vName = normalizeVhvName(r.vhv);
      if (!vName || vName === '-' || vName === 'ไม่ระบุ') continue;
      let entry = workloadMap.get(vName);
      if (!entry) {
        entry = { personCount: 0, houses: new Set() };
        workloadMap.set(vName, entry);
      }
      entry.personCount += 1;
      const moo = String(r.moo || '').trim();
      const house = String(r.house || '').trim();
      if (house) entry.houses.add(`${moo}::${house}`);
    }

    // Best-effort count of pending cross-village transfer requests referencing a VHV
    const pendingTransferMap = new Map();
    try {
      const trRes = await fetch(
        `${url}/rest/v1/house_transfer_requests?${new URLSearchParams({
          state: 'eq.pending',
          select: 'from_vhv,to_vhv',
          limit: '1000',
        })}`,
        { headers, cache: 'no-store', signal: AbortSignal.timeout(5000) }
      );
      if (trRes.ok) {
        const trRows = await trRes.json().catch(() => []);
        if (Array.isArray(trRows)) {
          for (const tr of trRows) {
            const fromV = normalizeVhvName(tr.from_vhv);
            const toV = normalizeVhvName(tr.to_vhv);
            if (fromV && fromV !== 'ไม่ระบุ') {
              pendingTransferMap.set(fromV, (pendingTransferMap.get(fromV) || 0) + 1);
            }
            if (toV && toV !== 'ไม่ระบุ' && toV !== fromV) {
              pendingTransferMap.set(toV, (pendingTransferMap.get(toV) || 0) + 1);
            }
          }
        }
      }
    } catch {
      // Optional table — ignore errors gracefully
    }

    const vhvDataKeySet = new Set(
      vhvDataRows.map((r) => `${normalizeVhvName(r.name)}::${String(r.moo || '').trim()}`)
    );

    let totalHouses = 0;
    let activeCount = 0;
    let inactiveCount = 0;
    let lineLinkedCount = 0;

    const vhvs = vhvUsers.map((u) => {
      const normName = normalizeVhvName(u.display_name);
      const moos = parseMooList(u.moo);
      const workload = workloadMap.get(normName);
      const houseCount = workload ? workload.houses.size : 0;
      const personCount = workload ? workload.personCount : 0;
      const pendingTransfers = pendingTransferMap.get(normName) || 0;
      const isActive = u.is_active !== false;
      const lineLinked = Boolean(u.line_user_id);
      const inVhvData =
        Boolean(normName) &&
        moos.length > 0 &&
        moos.every((m) => vhvDataKeySet.has(`${normName}::${m}`));

      if (isActive) activeCount += 1;
      else inactiveCount += 1;
      if (lineLinked) lineLinkedCount += 1;
      totalHouses += houseCount;

      return {
        id: u.id,
        username: u.username,
        display_name: u.display_name,
        role: u.role,
        moo: u.moo || '',
        is_active: isActive,
        last_login: u.last_login || null,
        created_at: u.created_at || null,
        line_linked: lineLinked,
        house_count: houseCount,
        person_count: personCount,
        pending_transfers: pendingTransfers,
        in_vhv_data: inVhvData,
      };
    });

    return authResponse({
      ok: true,
      vhvs,
      vhvDataCount: vhvDataRows.length,
      summary: {
        total: vhvs.length,
        active: activeCount,
        inactive: inactiveCount,
        lineLinked: lineLinkedCount,
        totalHouses,
      },
    });
  } catch {
    return authResponse({ ok: false, error: 'โหลดข้อมูล อสม. ไม่สำเร็จ' }, 503);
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
    return authResponse({ ok: false, error: 'ข้อมูลที่ส่งมาไม่ถูกต้อง' }, 400);
  }

  const auth = await requireAdmin();
  if (auth.errorResponse) return auth.errorResponse;
  const { user, token } = auth;

  try {
    const { url, key } = databaseConfig(true);
    const { url: anonUrl, key: anonKey } = databaseConfig(false);
    const headers = serviceHeaders(key);
    const action = String(body?.action || '').trim();

    if (action === 'save_vhv') {
      const id = body.id ? String(body.id).trim() : null;
      const displayName = normalizeVhvName(body.displayName);
      const moos = parseMooList(body.moo);
      const mooCsv = moos.join(',');
      const cid = cleanCidDigits(body.cid);
      const isActive = body.isActive !== false;

      if (!displayName) {
        return authResponse({ ok: false, error: 'กรุณากรอกชื่อ-สกุลของ อสม.' }, 400);
      }
      if (!moos.length) {
        return authResponse(
          { ok: false, error: 'กรุณาระบุหมู่รับผิดชอบเป็นตัวเลขเท่านั้น (เช่น 1 หรือ 1,2)' },
          400
        );
      }
      if (!id && cid.length !== 13) {
        return authResponse(
          { ok: false, error: 'กรุณากรอกเลขบัตรประชาชนของ อสม. ให้ครบ 13 หลัก' },
          400
        );
      }
      if (id && cid && cid.length !== 13) {
        return authResponse(
          { ok: false, error: 'หากต้องการเปลี่ยนรหัสผ่าน/เลขบัตร กรุณากรอกให้ครบ 13 หลัก' },
          400
        );
      }

      let previous = null;
      if (id) {
        const prevLookup = await fetchSingleVhv({ url, headers, vhvId: id });
        if (!prevLookup.ok) {
          return authResponse({ ok: false, error: 'ตรวจสอบข้อมูล อสม. เดิมไม่สำเร็จ' }, 503);
        }
        previous = prevLookup.row;
        if (!previous) {
          return authResponse({ ok: false, error: 'ไม่พบบัญชี อสม. นี้ในระบบ' }, 404);
        }
        if (previous.role !== 'vhv') {
          return authResponse({ ok: false, error: 'บัญชีนี้ไม่ใช่บทบาท อสม.' }, 400);
        }
      }

      const allVhvs = await fetchAllVhvAccounts({ url, headers });
      if (!allVhvs) {
        return authResponse({ ok: false, error: 'ตรวจสอบรายชื่อ อสม. ไม่สำเร็จ' }, 503);
      }

      if (isActive) {
        const duplicateActive = allVhvs.find(
          (u) =>
            u.id !== id &&
            u.is_active !== false &&
            normalizeVhvName(u.display_name) === displayName
        );
        if (duplicateActive) {
          return authResponse(
            {
              ok: false,
              error: `มี อสม. ชื่อ "${displayName}" เปิดใช้งานอยู่แล้ว (${duplicateActive.username})`,
            },
            400
          );
        }
      }

      const username = previous ? previous.username : buildVhvUsername(cid);
      const rpcRes = await callSaveUserRpc({
        url: anonUrl,
        anonKey,
        token,
        payload: {
          p_id: id,
          p_username: username,
          p_display_name: displayName,
          p_role: 'vhv',
          p_moo: mooCsv,
          p_active: isActive,
          p_password: cid || null,
        },
      });
      if (!rpcRes.ok) {
        return authResponse({ ok: false, error: rpcRes.error, code: rpcRes.code }, rpcRes.status);
      }

      const savedId = rpcRes.id || id;
      const activeOtherUsers = allVhvs.filter((u) => u.id !== savedId && u.is_active !== false);
      const diff = computeVhvSyncDiff({
        oldName: previous ? previous.display_name : '',
        oldMoos: previous ? parseMooList(previous.moo) : [],
        newName: displayName,
        newMoos: moos,
        isActive,
      });

      // Also remove legacy whitespace mismatch row if any
      if (previous && String(previous.display_name || '').trim() !== displayName) {
        for (const m of parseMooList(previous.moo)) {
          diff.toDelete.push({ name: previous.display_name, moo: m });
        }
      }

      await syncVhvDataRows({
        url,
        headers,
        toDelete: diff.toDelete,
        toEnsure: diff.toEnsure,
        activeOtherUsers,
      });

      let renamedPopulationCount = 0;
      const oldNormName = previous ? normalizeVhvName(previous.display_name) : '';
      if (previous && oldNormName && oldNormName !== displayName) {
        const candidateNames = Array.from(
          new Set([String(previous.display_name || ''), oldNormName].filter(Boolean))
        );
        const updatedPersonIds = new Set();
        for (const srcName of candidateNames) {
          const patchRes = await fetch(
            `${url}/rest/v1/population?${new URLSearchParams({
              vhv: `eq.${srcName}`,
              select: 'person_id',
            })}`,
            {
              method: 'PATCH',
              headers: { ...headers, Prefer: 'return=representation' },
              body: JSON.stringify({ vhv: displayName }),
              signal: AbortSignal.timeout(15000),
            }
          );
          if (!patchRes.ok) {
            return authResponse(
              {
                ok: false,
                error: 'บันทึกบัญชีแล้ว แต่เปลี่ยนชื่อ อสม. ในฐานข้อมูลบ้านไม่สำเร็จ กรุณาลองบันทึกซ้ำ',
              },
              503
            );
          }
          const patched = await patchRes.json().catch(() => []);
          if (Array.isArray(patched)) {
            for (const row of patched) {
              if (row?.person_id) updatedPersonIds.add(row.person_id);
            }
          }
        }
        renamedPopulationCount = updatedPersonIds.size;
      }

      await writeAuditLog({
        url,
        headers,
        user,
        action: previous ? 'ADMIN_UPDATE_VHV' : 'ADMIN_CREATE_VHV',
        details: previous
          ? `แก้ไข อสม. ${displayName} (${username}) หมู่ ${mooCsv} สถานะ:${isActive ? 'ใช้งาน' : 'ปิด'}${
              oldNormName && oldNormName !== displayName
                ? ` • เปลี่ยนชื่อจาก ${oldNormName} (ซิงก์ ${renamedPopulationCount} คน)`
                : ''
            }`
          : `เพิ่ม อสม. ใหม่ ${displayName} (${username}) หมู่ ${mooCsv} พร้อมเพิ่มรายชื่อใน vhv_data`,
        targetId: savedId,
      });

      return authResponse({
        ok: true,
        id: savedId,
        username,
        displayName,
        moo: mooCsv,
        isActive,
        renamedPopulationCount,
      });
    }

    if (action === 'offboard_vhv') {
      const vhvId = String(body.vhvId || '').trim();
      const transferMode = String(body.transferMode || '').trim();
      const targetVhvId = body.targetVhvId ? String(body.targetVhvId).trim() : '';
      const reason = normalizeVhvName(body.reason);

      if (!vhvId || !['transfer_all', 'split', 'unassign_only'].includes(transferMode)) {
        return authResponse({ ok: false, error: 'กรุณาระบุ อสม. และวิธีโอนงานให้ถูกต้อง' }, 400);
      }

      const srcLookup = await fetchSingleVhv({ url, headers, vhvId });
      if (!srcLookup.ok) {
        return authResponse({ ok: false, error: 'ตรวจสอบข้อมูล อสม. ไม่สำเร็จ' }, 503);
      }
      const sourceUser = srcLookup.row;
      if (!sourceUser) {
        return authResponse({ ok: false, error: 'ไม่พบบัญชี อสม. ที่ต้องการถอดถอน' }, 404);
      }
      if (sourceUser.role !== 'vhv') {
        return authResponse({ ok: false, error: 'บัญชีนี้ไม่ใช่บทบาท อสม.' }, 400);
      }

      const allVhvs = await fetchAllVhvAccounts({ url, headers });
      if (!allVhvs) {
        return authResponse({ ok: false, error: 'โหลดรายชื่อ อสม. ไม่สำเร็จ' }, 503);
      }
      const activeOtherUsers = allVhvs.filter(
        (u) => u.id !== sourceUser.id && u.is_active !== false
      );

      let targetUser = null;
      let targetVhvName = null;
      let transferredPersons = 0;
      let transferredHouses = 0;
      let splitBreakdown = [];

      if (transferMode === 'transfer_all') {
        if (!targetVhvId || targetVhvId === vhvId) {
          return authResponse({ ok: false, error: 'กรุณาเลือก อสม. คนใหม่ที่จะรับโอนบ้าน' }, 400);
        }
        const tgtLookup = await fetchSingleVhv({ url, headers, vhvId: targetVhvId });
        if (!tgtLookup.ok) {
          return authResponse({ ok: false, error: 'ตรวจสอบข้อมูล อสม. ปลายทางไม่สำเร็จ' }, 503);
        }
        targetUser = tgtLookup.row;
        if (!targetUser || targetUser.role !== 'vhv' || targetUser.is_active === false) {
          return authResponse(
            { ok: false, error: 'อสม. ปลายทางไม่อยู่ในสถานะใช้งาน' },
            400
          );
        }

        targetVhvName = normalizeVhvName(targetUser.display_name);
        const sourceNames = Array.from(
          new Set([String(sourceUser.display_name || ''), normalizeVhvName(sourceUser.display_name)].filter(Boolean))
        );
        const movedPersonIds = new Set();
        const movedHouseKeys = new Set();
        const transferredMoos = new Set(parseMooList(targetUser.moo));

        for (const srcName of sourceNames) {
          const patchRes = await fetch(
            `${url}/rest/v1/population?${new URLSearchParams({
              vhv: `eq.${srcName}`,
              select: 'person_id,moo,house',
            })}`,
            {
              method: 'PATCH',
              headers: { ...headers, Prefer: 'return=representation' },
              body: JSON.stringify({ vhv: targetVhvName }),
              signal: AbortSignal.timeout(15000),
            }
          );
          if (!patchRes.ok) {
            return authResponse(
              { ok: false, error: 'โอนรายชื่อบ้านให้ อสม. คนใหม่ไม่สำเร็จ ยกเลิกการถอดถอน' },
              503
            );
          }
          const movedRows = await patchRes.json().catch(() => []);
          if (Array.isArray(movedRows)) {
            for (const mr of movedRows) {
              if (mr?.person_id) movedPersonIds.add(mr.person_id);
              const m = String(mr?.moo || '').trim();
              const h = String(mr?.house || '').trim();
              if (m) transferredMoos.add(m);
              if (h) movedHouseKeys.add(`${m}::${h}`);
            }
          }
        }
        transferredPersons = movedPersonIds.size;
        transferredHouses = movedHouseKeys.size;

        // Ensure target VHV exists in vhv_data for their assigned moos and any transferred house moos
        await syncVhvDataRows({
          url,
          headers,
          toDelete: [],
          toEnsure: Array.from(transferredMoos).map((moo) => ({ name: targetVhvName, moo })),
          activeOtherUsers,
        });
      } else if (transferMode === 'split') {
        const activeVhvsById = new Map(activeOtherUsers.map((u) => [u.id, u]));
        const splitRes = await executeSplitReassignments({
          url,
          headers,
          sourceNames: [sourceUser.display_name],
          assignments: body.assignments,
          activeVhvsById,
          activeOtherUsers,
        });
        if (!splitRes.ok) {
          return authResponse({ ok: false, error: splitRes.error }, splitRes.status);
        }
        transferredPersons = splitRes.reassignedPersons;
        transferredHouses = splitRes.reassignedHouses;
        splitBreakdown = splitRes.breakdown;
      }

      // Remove outgoing VHV from vhv_data (across all moos currently in vhv_data or sourceUser.moo)
      const currentVhvData = await fetchAllVhvData({ url, headers });
      const normSrcName = normalizeVhvName(sourceUser.display_name);
      const srcMoos = new Set(parseMooList(sourceUser.moo));
      for (const row of currentVhvData) {
        if (normalizeVhvName(row.name) === normSrcName && String(row.moo || '').trim()) {
          srcMoos.add(String(row.moo).trim());
        }
      }
      const deleteItems = Array.from(srcMoos).map((moo) => ({ name: normSrcName, moo }));
      await syncVhvDataRows({
        url,
        headers,
        toDelete: deleteItems,
        toEnsure: [],
        activeOtherUsers,
      });

      // Deactivate account and revoke all active sessions via app_admin_save_user
      const rpcRes = await callSaveUserRpc({
        url: anonUrl,
        anonKey,
        token,
        payload: {
          p_id: sourceUser.id,
          p_username: sourceUser.username,
          p_display_name: sourceUser.display_name,
          p_role: 'vhv',
          p_moo: parseMooList(sourceUser.moo).join(',') || '1',
          p_active: false,
          p_password: null,
        },
      });
      if (!rpcRes.ok) {
        return authResponse({ ok: false, error: rpcRes.error, code: rpcRes.code }, rpcRes.status);
      }

      // Clear LINE binding so old LINE account can no longer log in directly
      const unlinkRes = await fetch(
        `${url}/rest/v1/app_users?${new URLSearchParams({ id: `eq.${sourceUser.id}` })}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ line_user_id: null }),
          signal: AbortSignal.timeout(10000),
        }
      );
      if (!unlinkRes.ok) {
        return authResponse(
          { ok: false, error: 'ปิดบัญชีแล้ว แต่ยกเลิกการผูก LINE ไม่สำเร็จ กรุณากดยกเลิกผูก LINE อีกครั้ง' },
          503
        );
      }

      const splitSummaryText = splitBreakdown
        .map((b) => `${b.targetVhvName} (${b.houseCount} หลัง)`)
        .join(', ');
      await writeAuditLog({
        url,
        headers,
        user,
        action: 'ADMIN_OFFBOARD_VHV',
        details:
          transferMode === 'transfer_all'
            ? `ถอดถอน อสม. ${sourceUser.display_name} (${sourceUser.username}) และโอนบ้าน ${transferredHouses} หลัง (${transferredPersons} คน) ให้ ${targetVhvName}${
                reason ? ` • เหตุผล: ${reason}` : ''
              }`
            : transferMode === 'split'
              ? `ถอดถอน อสม. ${sourceUser.display_name} (${sourceUser.username}) และแบ่งโอนบ้าน ${transferredHouses} หลัง (${transferredPersons} คน): ${splitSummaryText}${
                  reason ? ` • เหตุผล: ${reason}` : ''
                }`
              : `ถอดถอน อสม. ${sourceUser.display_name} (${sourceUser.username}) โดยยังไม่โอนบ้าน${
                  reason ? ` • เหตุผล: ${reason}` : ''
                }`,
        targetId: sourceUser.id,
      });

      return authResponse({
        ok: true,
        transferredPersons,
        transferredHouses,
        targetVhvName,
        splitBreakdown,
        lineUnlinked: true,
        sessionsRevoked: true,
      });
    }

    if (action === 'reassign_houses') {
      const sourceVhvId = body.sourceVhvId ? String(body.sourceVhvId).trim() : '';
      const rawSourceName = String(body.sourceVhvName || '').trim();
      const reason = normalizeVhvName(body.reason);

      let sourceNames = [];
      let sourceLabel = '';
      if (sourceVhvId) {
        const srcLookup = await fetchSingleVhv({ url, headers, vhvId: sourceVhvId });
        if (!srcLookup.ok) {
          return authResponse({ ok: false, error: 'ตรวจสอบข้อมูล อสม. ต้นทางไม่สำเร็จ' }, 503);
        }
        if (!srcLookup.row) {
          return authResponse({ ok: false, error: 'ไม่พบบัญชี อสม. ต้นทาง' }, 404);
        }
        if (srcLookup.row.role !== 'vhv') {
          return authResponse({ ok: false, error: 'บัญชีนี้ไม่ใช่บทบาท อสม.' }, 400);
        }
        sourceNames = [srcLookup.row.display_name];
        sourceLabel = `${srcLookup.row.display_name} (${srcLookup.row.username})`;
      } else if (rawSourceName) {
        sourceNames = [rawSourceName];
        sourceLabel = rawSourceName;
      } else {
        return authResponse({ ok: false, error: 'กรุณาระบุ อสม. ต้นทาง' }, 400);
      }

      const allVhvs = await fetchAllVhvAccounts({ url, headers });
      if (!allVhvs) {
        return authResponse({ ok: false, error: 'โหลดรายชื่อ อสม. ไม่สำเร็จ' }, 503);
      }
      const activeUsers = allVhvs.filter((u) => u.is_active !== false);
      const activeVhvsById = new Map(
        activeUsers.filter((u) => u.id !== sourceVhvId).map((u) => [u.id, u])
      );

      const splitRes = await executeSplitReassignments({
        url,
        headers,
        sourceNames,
        assignments: body.assignments,
        activeVhvsById,
        activeOtherUsers: activeUsers,
      });
      if (!splitRes.ok) {
        return authResponse({ ok: false, error: splitRes.error }, splitRes.status);
      }

      const breakdownText = splitRes.breakdown
        .map((b) => `${b.targetVhvName} (${b.houseCount} หลัง)`)
        .join(', ');
      await writeAuditLog({
        url,
        headers,
        user,
        action: 'ADMIN_REASSIGN_VHV_HOUSES',
        details: `แบ่งโอนบ้านจาก ${sourceLabel} จำนวน ${splitRes.reassignedHouses} หลัง (${splitRes.reassignedPersons} คน)${
          breakdownText ? ` → ${breakdownText}` : ''
        }${reason ? ` • เหตุผล: ${reason}` : ''}`,
        targetId: sourceVhvId || sourceLabel,
      });

      return authResponse({
        ok: true,
        reassignedHouses: splitRes.reassignedHouses,
        reassignedPersons: splitRes.reassignedPersons,
        breakdown: splitRes.breakdown,
      });
    }

    if (action === 'fix_orphan_name') {
      const clearToUnspecified = Boolean(body.clearToUnspecified);
      const targetVhvId = body.targetVhvId ? String(body.targetVhvId).trim() : '';
      const rawInputs = [
        ...(Array.isArray(body.rawNames) ? body.rawNames : []),
        body.rawName,
      ];
      const namesToFix = Array.from(
        new Set(rawInputs.map((s) => String(s ?? '')).filter((s) => s.trim()))
      );
      if (namesToFix.length === 0) {
        return authResponse({ ok: false, error: 'กรุณาระบุชื่อ อสม. ตกค้างที่ต้องการแก้ไข' }, 400);
      }

      let targetName = 'ไม่ระบุ';
      let targetMoos = [];
      if (!clearToUnspecified) {
        if (!targetVhvId) {
          return authResponse({ ok: false, error: 'กรุณาเลือก อสม. ปลายทาง' }, 400);
        }
        const tgtLookup = await fetchSingleVhv({ url, headers, vhvId: targetVhvId });
        if (!tgtLookup.ok) {
          return authResponse({ ok: false, error: 'ตรวจสอบข้อมูล อสม. ปลายทางไม่สำเร็จ' }, 503);
        }
        const targetUser = tgtLookup.row;
        if (!targetUser || targetUser.role !== 'vhv' || targetUser.is_active === false) {
          return authResponse(
            { ok: false, error: 'อสม. ปลายทางไม่อยู่ในสถานะใช้งาน' },
            400
          );
        }
        targetName = normalizeVhvName(targetUser.display_name);
        targetMoos = parseMooList(targetUser.moo);
      }

      const updatedPersonIds = new Set();
      const updatedHouseKeys = new Set();
      const touchedMoos = new Set();

      for (const srcName of namesToFix) {
        const patchRes = await fetch(
          `${url}/rest/v1/population?${new URLSearchParams({
            vhv: `eq.${srcName}`,
            select: 'person_id,moo,house',
          })}`,
          {
            method: 'PATCH',
            headers: { ...headers, Prefer: 'return=representation' },
            body: JSON.stringify({ vhv: targetName }),
            signal: AbortSignal.timeout(15000),
          }
        );
        if (!patchRes.ok) {
          return authResponse({ ok: false, error: 'อัปเดตชื่อ อสม. ในฐานข้อมูลบ้านไม่สำเร็จ' }, 503);
        }
        const patched = await patchRes.json().catch(() => []);
        if (Array.isArray(patched)) {
          for (const row of patched) {
            if (row?.person_id) updatedPersonIds.add(String(row.person_id));
            const m = String(row?.moo ?? '').trim();
            const h = String(row?.house ?? '').trim();
            if (m) touchedMoos.add(m);
            if (h) updatedHouseKeys.add(`${m}::${h}`);
          }
        }
      }

      const allVhvs = await fetchAllVhvAccounts({ url, headers });
      const activeUsers = (allVhvs || []).filter((u) => u.is_active !== false);
      const currentVhvData = await fetchAllVhvData({ url, headers });
      const normFixNames = new Set(namesToFix.map((n) => normalizeVhvName(n)));

      const toDelete = [];
      for (const row of currentVhvData) {
        const rowName = String(row?.name ?? '');
        const rowNorm = normalizeVhvName(rowName);
        const rowMoo = String(row?.moo ?? '').trim();
        if (!rowMoo) continue;
        if (namesToFix.includes(rowName) || normFixNames.has(rowNorm)) {
          toDelete.push({ name: rowName, moo: rowMoo });
        }
      }

      const toEnsure = [];
      if (!clearToUnspecified && targetName) {
        for (const moo of new Set([...targetMoos, ...touchedMoos])) {
          if (moo) toEnsure.push({ name: targetName, moo });
        }
      }

      await syncVhvDataRows({
        url,
        headers,
        toDelete,
        toEnsure,
        activeOtherUsers: activeUsers,
      });

      await writeAuditLog({
        url,
        headers,
        user,
        action: 'ADMIN_SYNC_FIX_ORPHAN_VHV',
        details: `ซิงก์ชื่อตกค้าง "${namesToFix[0]}" → "${targetName}" (${updatedHouseKeys.size} หลัง / ${updatedPersonIds.size} คน)`,
        targetId: targetVhvId || targetName,
      });

      return authResponse({
        ok: true,
        updatedPersons: updatedPersonIds.size,
        updatedHouses: updatedHouseKeys.size,
        targetVhvName: targetName,
      });
    }

    if (action === 'cleanup_vhv_data') {
      const removeRows = Array.isArray(body.removeRows) ? body.removeRows : [];
      const syncMissingActive = Boolean(body.syncMissingActive);

      const allVhvs = await fetchAllVhvAccounts({ url, headers });
      if (!allVhvs) {
        return authResponse({ ok: false, error: 'โหลดรายชื่อ อสม. ไม่สำเร็จ' }, 503);
      }
      const activeUsers = allVhvs.filter((u) => u.is_active !== false);

      const toDelete = removeRows
        .map((r) => ({ name: String(r?.name ?? '').trim(), moo: String(r?.moo ?? '').trim() }))
        .filter((r) => r.name && r.moo);

      const toEnsure = [];
      if (syncMissingActive) {
        for (const u of activeUsers) {
          const normName = normalizeVhvName(u.display_name);
          if (!normName) continue;
          for (const moo of parseMooList(u.moo)) {
            toEnsure.push({ name: normName, moo });
          }
        }
      }

      const syncRes = await syncVhvDataRows({
        url,
        headers,
        toDelete,
        toEnsure,
        activeOtherUsers: activeUsers,
      });

      await writeAuditLog({
        url,
        headers,
        user,
        action: 'ADMIN_SYNC_VHV_DATA',
        details: `ทำความสะอาด Dropdown vhv_data (ลบค้าง ${syncRes.deletedCount} รายการ, เพิ่มขาด ${syncRes.insertedCount} รายการ)`,
      });

      return authResponse({
        ok: true,
        deletedCount: syncRes.deletedCount,
        insertedCount: syncRes.insertedCount,
      });
    }

    if (action === 'reactivate_vhv') {
      const vhvId = String(body.vhvId || '').trim();
      if (!vhvId) {
        return authResponse({ ok: false, error: 'กรุณาระบุบัญชี อสม.' }, 400);
      }
      const lookup = await fetchSingleVhv({ url, headers, vhvId });
      if (!lookup.ok) {
        return authResponse({ ok: false, error: 'ตรวจสอบข้อมูล อสม. ไม่สำเร็จ' }, 503);
      }
      const sourceUser = lookup.row;
      if (!sourceUser) {
        return authResponse({ ok: false, error: 'ไม่พบบัญชี อสม. นี้ในระบบ' }, 404);
      }
      if (sourceUser.role !== 'vhv') {
        return authResponse({ ok: false, error: 'บัญชีนี้ไม่ใช่บทบาท อสม.' }, 400);
      }

      const normName = normalizeVhvName(sourceUser.display_name);
      const moos = parseMooList(body.moo || sourceUser.moo);
      const finalMooCsv = moos.join(',') || '1';
      const finalMoos = parseMooList(finalMooCsv);

      const rpcRes = await callSaveUserRpc({
        url: anonUrl,
        anonKey,
        token,
        payload: {
          p_id: sourceUser.id,
          p_username: sourceUser.username,
          p_display_name: normName,
          p_role: 'vhv',
          p_moo: finalMooCsv,
          p_active: true,
          p_password: null,
        },
      });
      if (!rpcRes.ok) {
        return authResponse({ ok: false, error: rpcRes.error, code: rpcRes.code }, rpcRes.status);
      }

      await syncVhvDataRows({
        url,
        headers,
        toDelete: [],
        toEnsure: finalMoos.map((moo) => ({ name: normName, moo })),
      });

      await writeAuditLog({
        url,
        headers,
        user,
        action: 'ADMIN_REACTIVATE_VHV',
        details: `เปิดใช้งานบัญชี อสม. ${normName} (${sourceUser.username}) หมู่ ${finalMooCsv} อีกครั้งและซิงก์ vhv_data`,
        targetId: sourceUser.id,
      });

      return authResponse({
        ok: true,
        id: sourceUser.id,
        displayName: normName,
        moo: finalMooCsv,
      });
    }

    if (action === 'unlink_line') {
      const vhvId = String(body.vhvId || '').trim();
      if (!vhvId) {
        return authResponse({ ok: false, error: 'กรุณาระบุบัญชี อสม.' }, 400);
      }
      const lookup = await fetchSingleVhv({ url, headers, vhvId });
      if (!lookup.ok) {
        return authResponse({ ok: false, error: 'ตรวจสอบข้อมูล อสม. ไม่สำเร็จ' }, 503);
      }
      const targetUser = lookup.row;
      if (!targetUser) {
        return authResponse({ ok: false, error: 'ไม่พบบัญชี อสม. นี้ในระบบ' }, 404);
      }
      if (targetUser.role !== 'vhv') {
        return authResponse({ ok: false, error: 'บัญชีนี้ไม่ใช่บทบาท อสม.' }, 400);
      }

      const patchRes = await fetch(
        `${url}/rest/v1/app_users?${new URLSearchParams({ id: `eq.${vhvId}` })}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ line_user_id: null }),
          signal: AbortSignal.timeout(10000),
        }
      );
      if (!patchRes.ok) {
        return authResponse({ ok: false, error: 'ยกเลิกการผูก LINE ไม่สำเร็จ' }, 503);
      }

      // Invoke app_admin_save_user with unchanged fields so active sessions are revoked too
      await callSaveUserRpc({
        url: anonUrl,
        anonKey,
        token,
        payload: {
          p_id: targetUser.id,
          p_username: targetUser.username,
          p_display_name: targetUser.display_name,
          p_role: 'vhv',
          p_moo: parseMooList(targetUser.moo).join(',') || '1',
          p_active: targetUser.is_active !== false,
          p_password: null,
        },
      });

      await writeAuditLog({
        url,
        headers,
        user,
        action: 'ADMIN_UNLINK_LINE',
        details: `ยกเลิกการผูก LINE ของ อสม. ${targetUser.display_name} (${targetUser.username}) และตัดเซสชันเดิม`,
        targetId: targetUser.id,
      });

      return authResponse({
        ok: true,
        id: targetUser.id,
        displayName: targetUser.display_name,
      });
    }

    return authResponse({ ok: false, error: 'คำสั่งไม่ถูกต้อง' }, 400);
  } catch {
    return authResponse({ ok: false, error: 'ดำเนินการจัดการ อสม. ไม่สำเร็จ กรุณาลองใหม่' }, 503);
  }
}
