import {
  authResponse,
  currentUser,
  databaseConfig,
  getSessionToken,
  isReadOnly,
  readBody,
  readOnlyResponse,
  sameOrigin,
} from '@/lib/server-auth';
import {
  buildStationSummary,
  CARD_READ_TTL_DEFAULT_SECONDS,
  formatRemainingSeconds,
  isCardFresh,
  isStationOnline,
  normalizeCardPayload,
  sanitizeStationId,
} from '@/lib/remote-card-station.mjs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingTableError(status, body) {
  const code = String(body?.code || '');
  const msg = String(body?.message || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (status === 404 && /remote_card_(stations|requests)/i.test(msg))
  );
}

function serviceHeaders(key, extra = {}) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function fetchJson(url, options) {
  const res = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
    ...options,
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { ok: res.ok, status: res.status, body };
}

async function requireStaffUser() {
  const token = await getSessionToken();
  if (!token) return { error: authResponse({ error: 'กรุณาเข้าสู่ระบบ' }, 401) };
  const user = await currentUser(token);
  if (!user) return { error: authResponse({ error: 'กรุณาเข้าสู่ระบบ' }, 401) };
  if (!['staff', 'admin'].includes(user.role)) {
    return { error: authResponse({ error: 'เฉพาะเจ้าหน้าที่เท่านั้น' }, 403) };
  }
  return { user };
}

export async function GET(request) {
  const auth = await requireStaffUser();
  if (auth.error) return auth.error;
  const { user } = auth;

  let cfg;
  try {
    cfg = databaseConfig(true);
  } catch {
    return authResponse({ error: 'ระบบฐานข้อมูลยังไม่พร้อมใช้งาน' }, 503);
  }

  const { searchParams } = new URL(request.url);
  const action = String(searchParams.get('action') || 'stations').trim();
  const baseUrl = cfg.url;
  const headers = serviceHeaders(cfg.key);

  if (action === 'stations') {
    const r = await fetchJson(
      `${baseUrl}/rest/v1/remote_card_stations?select=id,label,enabled,reader_name,reader_ready,last_seen,latest_seq,latest_card,latest_card_expires_at&enabled=eq.true&order=label.asc`,
      { headers }
    );
    if (!r.ok) {
      if (isMissingTableError(r.status, r.body)) {
        return authResponse({ ok: true, tableReady: false, stations: [] });
      }
      return authResponse({ error: 'โหลดรายการจุดอ่านบัตรไม่สำเร็จ' }, 502);
    }
    const nowMs = Date.now();
    const stations = (Array.isArray(r.body) ? r.body : [])
      .map((row) => buildStationSummary(row, nowMs))
      .filter(Boolean);
    return authResponse({ ok: true, tableReady: true, stations });
  }

  if (action === 'status') {
    const id = String(searchParams.get('id') || '').trim();
    if (!UUID_RE.test(id)) {
      return authResponse({ error: 'รหัสคำขอไม่ถูกต้อง' }, 400);
    }
    const r = await fetchJson(
      `${baseUrl}/rest/v1/remote_card_requests?select=id,station_id,actor_id,state,card_data,error_message,expires_at,completed_at&id=eq.${encodeURIComponent(id)}&actor_id=eq.${encodeURIComponent(user.userId)}&limit=1`,
      { headers }
    );
    if (!r.ok) {
      if (isMissingTableError(r.status, r.body)) {
        return authResponse({ error: 'ยังไม่ได้ติดตั้งตารางจุดอ่านบัตรกลาง' }, 503);
      }
      return authResponse({ error: 'ตรวจสอบสถานะคำขอไม่สำเร็จ' }, 502);
    }
    const row = Array.isArray(r.body) ? r.body[0] : null;
    if (!row) {
      return authResponse({ error: 'ไม่พบคำขออ่านบัตรนี้' }, 404);
    }

    const nowMs = Date.now();
    const fresh = isCardFresh(row.expires_at, nowMs);

    if (row.state === 'ready') {
      const card = fresh ? normalizeCardPayload(row.card_data) : null;
      if (!card) {
        await fetchJson(
          `${baseUrl}/rest/v1/remote_card_requests?id=eq.${encodeURIComponent(id)}&state=eq.ready`,
          {
            method: 'PATCH',
            headers,
            body: JSON.stringify({
              state: 'failed',
              card_data: null,
              error_message: fresh ? 'ข้อมูลบัตรไม่สมบูรณ์ กรุณาลองอ่านใหม่' : 'ผลอ่านบัตรหมดอายุแล้ว',
              completed_at: new Date(nowMs).toISOString(),
            }),
          }
        );
        return authResponse({
          ok: true,
          state: fresh ? 'failed' : 'expired',
          error: fresh
            ? 'ข้อมูลบัตรไม่สมบูรณ์ กรุณาลองอ่านใหม่'
            : 'ผลอ่านบัตรหมดอายุแล้ว กรุณากดอ่านใหม่อีกครั้ง',
        });
      }

      const consumeRes = await fetchJson(
        `${baseUrl}/rest/v1/remote_card_requests?id=eq.${encodeURIComponent(id)}&state=eq.ready&actor_id=eq.${encodeURIComponent(user.userId)}`,
        {
          method: 'PATCH',
          headers: serviceHeaders(cfg.key, { Prefer: 'return=representation' }),
          body: JSON.stringify({
            state: 'consumed',
            card_data: null,
          }),
        }
      );
      if (!consumeRes.ok || !Array.isArray(consumeRes.body) || consumeRes.body.length === 0) {
        return authResponse({
          ok: true,
          state: 'consumed',
          error: 'ผลอ่านบัตรนี้ถูกใช้งานไปแล้ว กรุณากดอ่านใหม่',
        });
      }

      return authResponse({
        ok: true,
        state: 'ready',
        card,
        expiresAt: row.expires_at,
        remainingSeconds: formatRemainingSeconds(row.expires_at, nowMs),
      });
    }

    if (row.state === 'pending' || row.state === 'reading') {
      if (!fresh) {
        await fetchJson(
          `${baseUrl}/rest/v1/remote_card_requests?id=eq.${encodeURIComponent(id)}&state=in.(pending,reading)`,
          {
            method: 'PATCH',
            headers,
            body: JSON.stringify({
              state: 'failed',
              card_data: null,
              error_message: 'คำขออ่านบัตรหมดเวลา กรุณากดลองใหม่อีกครั้ง',
              completed_at: new Date(nowMs).toISOString(),
            }),
          }
        );
        return authResponse({
          ok: true,
          state: 'expired',
          error: 'คำขออ่านบัตรหมดเวลา กรุณากดลองใหม่อีกครั้ง',
        });
      }
      return authResponse({ ok: true, state: row.state });
    }

    return authResponse({
      ok: true,
      state: row.state,
      error: row.error_message || (row.state === 'consumed' ? 'ผลอ่านบัตรนี้ถูกใช้งานไปแล้ว' : 'อ่านบัตรไม่สำเร็จ'),
    });
  }

  if (action === 'latest') {
    const stationId = sanitizeStationId(searchParams.get('stationId'));
    if (!stationId) {
      return authResponse({ error: 'รหัสจุดอ่านบัตรไม่ถูกต้อง' }, 400);
    }
    const rawAfterSeq = Number(searchParams.get('afterSeq') || 0);
    const afterSeq = Number.isFinite(rawAfterSeq) && rawAfterSeq >= 0 ? Math.floor(rawAfterSeq) : 0;

    const r = await fetchJson(
      `${baseUrl}/rest/v1/remote_card_stations?select=id,label,enabled,reader_ready,last_seen,latest_seq,latest_card,latest_card_at,latest_card_expires_at&id=eq.${encodeURIComponent(stationId)}&limit=1`,
      { headers }
    );
    if (!r.ok) {
      if (isMissingTableError(r.status, r.body)) {
        return authResponse({ error: 'ยังไม่ได้ติดตั้งตารางจุดอ่านบัตรกลาง' }, 503);
      }
      return authResponse({ error: 'ดึงผลบัตรล่าสุดไม่สำเร็จ' }, 502);
    }
    const row = Array.isArray(r.body) ? r.body[0] : null;
    if (!row || row.enabled !== true) {
      return authResponse({ error: 'ไม่พบจุดอ่านบัตรหรือจุดอ่านถูกปิดใช้งาน' }, 404);
    }

    const nowMs = Date.now();
    const online = isStationOnline(row, nowMs);
    const seq = Number(row.latest_seq || 0);
    const card =
      online && seq > afterSeq && isCardFresh(row.latest_card_expires_at, nowMs)
        ? normalizeCardPayload(row.latest_card)
        : null;

    if (card) {
      return authResponse({
        ok: true,
        online: true,
        readerReady: Boolean(row.reader_ready),
        seq,
        hasCard: true,
        card,
        readAt: row.latest_card_at,
        expiresAt: row.latest_card_expires_at,
        remainingSeconds: formatRemainingSeconds(row.latest_card_expires_at, nowMs),
      });
    }

    return authResponse({
      ok: true,
      online,
      readerReady: Boolean(row.reader_ready),
      seq,
      hasCard: false,
    });
  }

  return authResponse({ error: 'ไม่รองรับคำสั่งนี้' }, 400);
}

export async function POST(request) {
  if (!sameOrigin(request)) {
    return authResponse({ error: 'ไม่อนุญาตให้ส่งคำขอข้ามโดเมน' }, 403);
  }
  if (isReadOnly()) return readOnlyResponse();

  const auth = await requireStaffUser();
  if (auth.error) return auth.error;
  const { user } = auth;

  let body;
  try {
    body = await readBody(request, 2048);
  } catch {
    return authResponse({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400);
  }

  let cfg;
  try {
    cfg = databaseConfig(true);
  } catch {
    return authResponse({ error: 'ระบบฐานข้อมูลยังไม่พร้อมใช้งาน' }, 503);
  }

  const baseUrl = cfg.url;
  const headers = serviceHeaders(cfg.key);
  const action = String(body?.action || '').trim();
  const stationId = sanitizeStationId(body?.stationId);

  if (!stationId) {
    return authResponse({ error: 'กรุณาเลือกจุดอ่านบัตรให้ถูกต้อง' }, 400);
  }

  if (action === 'request') {
    const stRes = await fetchJson(
      `${baseUrl}/rest/v1/remote_card_stations?select=id,label,enabled,reader_ready,last_seen&id=eq.${encodeURIComponent(stationId)}&limit=1`,
      { headers }
    );
    if (!stRes.ok) {
      if (isMissingTableError(stRes.status, stRes.body)) {
        return authResponse(
          { error: 'ยังไม่ได้ติดตั้ง migration migrations/20261221_remote_card_station.sql ใน Supabase' },
          503
        );
      }
      return authResponse({ error: 'ตรวจสอบสถานะจุดอ่านบัตรไม่สำเร็จ' }, 502);
    }
    const station = Array.isArray(stRes.body) ? stRes.body[0] : null;
    if (!station || station.enabled !== true) {
      return authResponse({ error: 'ไม่พบจุดอ่านบัตรที่เลือก หรือถูกปิดใช้งาน' }, 404);
    }
    if (!isStationOnline(station)) {
      return authResponse(
        { error: `จุดอ่านบัตร "${station.label}" ออฟไลน์อยู่ กรุณาเปิดโปรแกรมตัวเชื่อมบนเครื่อง PC ก่อน` },
        409
      );
    }

    const nowMs = Date.now();
    const expiresAt = new Date(nowMs + CARD_READ_TTL_DEFAULT_SECONDS * 1000).toISOString();

    await fetchJson(
      `${baseUrl}/rest/v1/remote_card_requests?station_id=eq.${encodeURIComponent(stationId)}&actor_id=eq.${encodeURIComponent(user.userId)}&state=eq.pending`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          state: 'failed',
          card_data: null,
          error_message: 'ถูกแทนที่ด้วยคำขออ่านบัตรใหม่',
          completed_at: new Date(nowMs).toISOString(),
        }),
      }
    );

    const insRes = await fetchJson(`${baseUrl}/rest/v1/remote_card_requests`, {
      method: 'POST',
      headers: serviceHeaders(cfg.key, { Prefer: 'return=representation' }),
      body: JSON.stringify({
        station_id: stationId,
        actor_id: user.userId,
        actor_username: user.username || null,
        state: 'pending',
        expires_at: expiresAt,
      }),
    });
    if (!insRes.ok || !Array.isArray(insRes.body) || !insRes.body[0]?.id) {
      return authResponse({ error: 'ส่งคำขออ่านบัตรไปยังจุดกลางไม่สำเร็จ' }, 502);
    }

    return authResponse(
      {
        ok: true,
        requestId: insRes.body[0].id,
        stationId,
        expiresAt: insRes.body[0].expires_at || expiresAt,
      },
      201
    );
  }

  if (action === 'clear_latest') {
    const patchRes = await fetchJson(
      `${baseUrl}/rest/v1/remote_card_stations?id=eq.${encodeURIComponent(stationId)}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          latest_card: null,
          latest_card_expires_at: null,
        }),
      }
    );
    if (!patchRes.ok) {
      if (isMissingTableError(patchRes.status, patchRes.body)) {
        return authResponse({ error: 'ยังไม่ได้ติดตั้งตารางจุดอ่านบัตรกลาง' }, 503);
      }
      return authResponse({ error: 'ล้างผลอ่านบัตรล่าสุดไม่สำเร็จ' }, 502);
    }
    return authResponse({ ok: true });
  }

  return authResponse({ error: 'ไม่รองรับคำสั่งนี้' }, 400);
}
