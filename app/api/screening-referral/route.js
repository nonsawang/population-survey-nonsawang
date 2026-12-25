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
  generateReferralRefNo,
  buildReferralAuditDetails,
} from '@/lib/screening-referral.mjs';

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
    signal: AbortSignal.timeout(12000),
    ...opts,
  });
  const body = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, body };
}

export async function GET(request) {
  try {
    const auth = await requireStaff();
    if (auth.error) return auth.error;

    const { searchParams } = new URL(request.url);
    const personId = String(searchParams.get('personId') || '').trim();
    const typeFilter = String(searchParams.get('type') || '').trim().toUpperCase();

    if (!personId) {
      return authResponse({ error: 'กรุณาระบุรหัสบุคคล' }, 400);
    }

    const { url, key } = databaseConfig(true);
    const headers = headersFor(key);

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
    return authResponse({ error: 'โหลดประวัติใบส่งตัวไม่สำเร็จ' }, 503);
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

    if (String(body?.action || '').trim() !== 'issue') {
      return authResponse({ error: 'ไม่รองรับคำสั่งนี้' }, 400);
    }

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
  } catch {
    return authResponse({ error: 'บันทึกประวัติใบส่งตัวไม่สำเร็จ' }, 503);
  }
}
