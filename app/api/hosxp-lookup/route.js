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
  isValidThaiCid,
  maskCidForAudit,
  normalizeMoo,
  normalizeHosxpCandidate,
  buildPopulationInsertPayload,
} from '@/lib/hosxp-lookup.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingTableError(status, payload) {
  const code = String(payload?.code || '').toUpperCase();
  const msg = String(payload?.message || payload?.error || '').toUpperCase();
  return (
    status === 404 ||
    code === '42P01' ||
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('HOSXP_LOOKUP_REQUESTS')
  );
}

function formatExistingPerson(row) {
  if (!row) return null;
  return {
    personId: row.person_id,
    cid: cleanCidDigits(row.cid),
    name: `${row.title || ''}${row.fname || ''} ${row.lname || ''}`.trim(),
    birthDate: row.birth_date || '',
    house: row.house || '',
    moo: row.moo || '',
    vhv: row.vhv || '',
    residencyType: row.residency_type || '',
    status: row.status || '',
  };
}

async function findExistingPopulationByCid(url, key, cid) {
  const res = await fetch(
    `${url}/rest/v1/population?cid=eq.${encodeURIComponent(cid)}&select=person_id,cid,title,fname,lname,birth_date,house,moo,vhv,residency_type,status&limit=1`,
    {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    }
  );
  if (!res.ok) return null;
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

async function isPersonIdTaken(url, key, personId) {
  const res = await fetch(
    `${url}/rest/v1/population?person_id=eq.${encodeURIComponent(personId)}&select=person_id&limit=1`,
    {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    }
  );
  if (!res.ok) return true;
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) && rows.length > 0;
}

async function suggestVhvForAddress(url, key, moo, house) {
  const m = normalizeMoo(moo);
  const h = String(house || '').trim();
  if (!m || !h || h === '-') return '';
  const res = await fetch(
    `${url}/rest/v1/population?moo=eq.${encodeURIComponent(m)}&house=eq.${encodeURIComponent(h)}&select=vhv&limit=5`,
    {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    }
  );
  if (!res.ok) return '';
  const rows = await res.json().catch(() => []);
  if (!Array.isArray(rows)) return '';
  const match = rows.find((r) => {
    const v = String(r?.vhv || '').trim();
    return v && v !== '-' && v !== 'ไม่ระบุ';
  });
  return match ? String(match.vhv).trim() : '';
}

async function resolveUniquePersonId(url, key, candidate) {
  if (candidate.hn) {
    const taken = await isPersonIdTaken(url, key, candidate.hn);
    if (!taken) return candidate.hn;
  }
  if (/^\d+$/.test(candidate.hosxpPersonId)) {
    const hId = `H-${candidate.hosxpPersonId}`;
    const taken = await isPersonIdTaken(url, key, hId);
    if (!taken) return hId;
  }
  return `P-${randomUUID()}`;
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

export async function GET(request) {
  try {
    const auth = await requireStaff();
    if (auth.error) return auth.error;
    const { user } = auth;

    const { searchParams } = new URL(request.url);
    const action = String(searchParams.get('action') || 'status').trim();
    const id = String(searchParams.get('id') || '').trim();

    if (action !== 'status' || !UUID_RE.test(id)) {
      return authResponse({ error: 'รหัสคำขอไม่ถูกต้อง' }, 400);
    }

    const { url, key } = databaseConfig(true);
    const res = await fetch(
      `${url}/rest/v1/hosxp_lookup_requests?id=eq.${encodeURIComponent(id)}&select=id,actor_id,state,result_data,error,expires_at&limit=1`,
      {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      }
    );
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      if (isMissingTableError(res.status, payload)) {
        return authResponse({ ok: true, tableReady: false });
      }
      return authResponse({ error: 'ตรวจสอบสถานะไม่สำเร็จ' }, 503);
    }

    const row = Array.isArray(payload) ? payload[0] : null;
    if (!row) {
      return authResponse({ error: 'ไม่พบคำขอค้นหา' }, 404);
    }
    if (user.role !== 'admin' && row.actor_id && row.actor_id !== user.userId) {
      return authResponse({ error: 'ไม่มีสิทธิ์ดูคำขอนี้' }, 403);
    }

    if (row.state === 'expired' || (row.expires_at && new Date(row.expires_at).getTime() <= Date.now())) {
      return authResponse({ ok: true, tableReady: true, state: 'expired' });
    }

    if (row.state === 'found') {
      const candidate = normalizeHosxpCandidate(row.result_data);
      if (!candidate) {
        return authResponse({ ok: true, tableReady: true, state: 'failed', error: 'ข้อมูลจาก HOSxP ไม่สมบูรณ์' });
      }
      const existingRow = await findExistingPopulationByCid(url, key, candidate.cid);
      const suggestedVhv = existingRow ? '' : await suggestVhvForAddress(url, key, candidate.moo, candidate.house);
      return authResponse({
        ok: true,
        tableReady: true,
        state: 'found',
        candidate,
        alreadyInSupabase: Boolean(existingRow),
        existingPerson: formatExistingPerson(existingRow),
        suggestedVhv,
        expiresAt: row.expires_at,
      });
    }

    return authResponse({
      ok: true,
      tableReady: true,
      state: row.state,
      error: row.error || '',
    });
  } catch {
    return authResponse({ error: 'เกิดข้อผิดพลาดในการตรวจสอบคำขอค้นหา' }, 503);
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
      body = await readBody(request, 4096);
    } catch {
      return authResponse({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400);
    }

    const action = String(body?.action || '').trim();
    const { url, key } = databaseConfig(true);

    if (action === 'request') {
      const cid = cleanCidDigits(body?.cid);
      if (!isValidThaiCid(cid)) {
        return authResponse({ error: 'เลขบัตรประชาชน 13 หลักไม่ถูกต้อง' }, 400);
      }

      const existingRow = await findExistingPopulationByCid(url, key, cid);
      if (existingRow) {
        return authResponse({
          ok: true,
          tableReady: true,
          alreadyInSupabase: true,
          existingPerson: formatExistingPerson(existingRow),
        });
      }

      const insertRes = await fetch(`${url}/rest/v1/hosxp_lookup_requests`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify([
          {
            query_cid: cid,
            actor_id: user.userId || null,
            actor_username: user.username || 'staff',
            state: 'pending',
          },
        ]),
        signal: AbortSignal.timeout(10000),
      });
      const inserted = await insertRes.json().catch(() => null);
      if (!insertRes.ok) {
        if (isMissingTableError(insertRes.status, inserted)) {
          return authResponse({ ok: true, tableReady: false });
        }
        return authResponse({ error: 'ส่งคำขอค้นหา HOSxP ไม่สำเร็จ' }, 503);
      }
      const created = Array.isArray(inserted) ? inserted[0] : inserted;
      return authResponse({
        ok: true,
        tableReady: true,
        alreadyInSupabase: false,
        requestId: created?.id,
        expiresAt: created?.expires_at,
      });
    }

    if (action === 'import') {
      const requestId = String(body?.requestId || '').trim();
      if (!UUID_RE.test(requestId)) {
        return authResponse({ error: 'รหัสคำขอไม่ถูกต้อง' }, 400);
      }

      const reqRes = await fetch(
        `${url}/rest/v1/hosxp_lookup_requests?id=eq.${encodeURIComponent(requestId)}&select=id,actor_id,state,result_data,expires_at&limit=1`,
        {
          headers: { apikey: key, Authorization: `Bearer ${key}` },
          cache: 'no-store',
          signal: AbortSignal.timeout(10000),
        }
      );
      const reqPayload = await reqRes.json().catch(() => null);
      if (!reqRes.ok) {
        if (isMissingTableError(reqRes.status, reqPayload)) {
          return authResponse({ ok: true, tableReady: false });
        }
        return authResponse({ error: 'อ่านคำขอไม่สำเร็จ' }, 503);
      }
      const reqRow = Array.isArray(reqPayload) ? reqPayload[0] : null;
      if (!reqRow) {
        return authResponse({ error: 'ไม่พบคำขอค้นหา' }, 404);
      }
      if (user.role !== 'admin' && reqRow.actor_id && reqRow.actor_id !== user.userId) {
        return authResponse({ error: 'ไม่มีสิทธิ์นำเข้ารายการนี้' }, 403);
      }
      if (reqRow.state !== 'found' || (reqRow.expires_at && new Date(reqRow.expires_at).getTime() <= Date.now())) {
        return authResponse({ error: 'คำขอนี้หมดอายุหรือยังไม่พร้อมนำเข้า กรุณาค้นหาใหม่' }, 409);
      }

      const candidate = normalizeHosxpCandidate(reqRow.result_data);
      if (!candidate) {
        return authResponse({ error: 'ข้อมูลจาก HOSxP ไม่ครบถ้วนหรือไม่ผ่านการตรวจเลขบัตร' }, 400);
      }

      const existingRow = await findExistingPopulationByCid(url, key, candidate.cid);
      if (existingRow) {
        return authResponse({
          ok: true,
          alreadyExisted: true,
          person: formatExistingPerson(existingRow),
        });
      }

      const rawResidency = String(body?.residencyType ?? candidate.defaultResidencyType).trim();
      const residencyType = ['1', '3', '4'].includes(rawResidency) ? rawResidency : candidate.defaultResidencyType;
      const moo = body?.moo !== undefined ? body.moo : candidate.moo;
      const house = body?.house !== undefined ? body.house : candidate.house;
      const vhv = body?.vhv !== undefined ? body.vhv : '-';

      if ((residencyType === '1' || residencyType === '3') && !HOSXP_VALID_MOOS.includes(normalizeMoo(moo))) {
        return authResponse({ error: 'กรุณาเลือกหมู่บ้านในเขตรับผิดชอบให้ถูกต้อง' }, 400);
      }

      const personId = await resolveUniquePersonId(url, key, candidate);
      let insertPayload;
      try {
        insertPayload = buildPopulationInsertPayload(candidate, {
          personId,
          residencyType,
          moo,
          house,
          vhv,
        });
      } catch (err) {
        return authResponse(
          { error: err?.message === 'INVALID_MOO_FOR_IN_AREA' ? 'หมู่บ้านในเขตไม่ถูกต้อง' : 'ข้อมูลไม่ครบถ้วน' },
          400
        );
      }

      const popRes = await fetch(`${url}/rest/v1/population`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify([insertPayload]),
        signal: AbortSignal.timeout(15000),
      });
      if (!popRes.ok) {
        const popErr = await popRes.json().catch(() => null);
        return authResponse(
          { error: popErr?.message ? `บันทึกเข้าฐานไม่สำเร็จ: ${popErr.message}` : 'บันทึกเข้าฐานข้อมูลไม่สำเร็จ' },
          409
        );
      }

      let linked = false;
      if (/^\d+$/.test(candidate.hosxpPersonId) && candidate.hn && candidate.birthDate) {
        try {
          const linkRes = await fetch(`${url}/rest/v1/rpc/hosxp_registry_link`, {
            method: 'POST',
            headers: {
              apikey: key,
              Authorization: `Bearer ${key}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              p_rows: [
                {
                  person_id: personId,
                  cid: candidate.cid,
                  hn: candidate.hn,
                  hosxp_person_id: candidate.hosxpPersonId,
                  birth_date: candidate.birthDate,
                },
              ],
            }),
            signal: AbortSignal.timeout(10000),
          });
          if (linkRes.ok) {
            const linkData = await linkRes.json().catch(() => null);
            linked = Boolean(Number(linkData?.linked || 0) > 0 || Number(linkData?.existing || 0) > 0);
          }
        } catch {
          // Best-effort link; person is already safely imported in population.
        }
      }

      // Wipe temporary PII snapshot from lookup queue
      await fetch(`${url}/rest/v1/hosxp_lookup_requests?id=eq.${encodeURIComponent(requestId)}`, {
        method: 'PATCH',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ result_data: null }),
        signal: AbortSignal.timeout(10000),
      }).catch(() => {});

      // Best-effort non-PII audit log
      await fetch(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          {
            user_id: user.userId || null,
            username: user.username || 'staff',
            action: 'HOSXP_ON_DEMAND_IMPORT',
            target_id: personId,
            details: JSON.stringify({
              source: candidate.source,
              hn: candidate.hn,
              hosxpPersonId: candidate.hosxpPersonId,
              residencyType: insertPayload.residency_type,
              moo: insertPayload.moo,
              linked,
              maskedCid: maskCidForAudit(candidate.cid),
            }),
          },
        ]),
        signal: AbortSignal.timeout(10000),
      }).catch(() => {});

      return authResponse({
        ok: true,
        alreadyExisted: false,
        person: {
          personId,
          cid: candidate.cid,
          name: `${insertPayload.title}${insertPayload.fname} ${insertPayload.lname}`.trim(),
          birthDate: insertPayload.birth_date || '',
          house: insertPayload.house,
          moo: insertPayload.moo,
          vhv: insertPayload.vhv,
          residencyType: insertPayload.residency_type,
          linked,
        },
      });
    }

    return authResponse({ error: 'ไม่รองรับคำสั่งนี้' }, 400);
  } catch {
    return authResponse({ error: 'เกิดข้อผิดพลาดในการติดต่อเซิร์ฟเวอร์' }, 503);
  }
}
