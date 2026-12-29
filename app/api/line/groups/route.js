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
import { VALID_MOOS } from '@/lib/utils';
import {
  LINE_GROUP_PUSH_ACTION,
  LINE_GROUP_REGISTRY_ACTION,
  isValidLineGroupId,
  reconstructLineGroupsFromLogs,
} from '@/lib/line-oa.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function headersFor(key) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };
}

function parseDetails(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function requireStaff() {
  const token = await getSessionToken();
  const user = token ? await currentUser(token) : await currentUser();
  if (!user) return { error: authResponse({ error: 'กรุณาเข้าสู่ระบบ' }, 401) };
  if (!['admin', 'staff'].includes(user.role)) {
    return { error: authResponse({ error: 'เฉพาะเจ้าหน้าที่เท่านั้น' }, 403) };
  }
  return { user };
}

async function fetchQuota(accessToken) {
  if (!accessToken) return null;
  const authHdr = { Authorization: `Bearer ${accessToken}` };
  try {
    const [qRes, cRes] = await Promise.all([
      fetch('https://api.line.me/v2/bot/message/quota', {
        headers: authHdr,
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      }),
      fetch('https://api.line.me/v2/bot/message/quota/consumption', {
        headers: authHdr,
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      }),
    ]);
    const qJson = qRes.ok ? await qRes.json().catch(() => null) : null;
    const cJson = cRes.ok ? await cRes.json().catch(() => null) : null;
    if (!qJson && !cJson) return null;
    return {
      type: qJson?.type || 'limited',
      limit: typeof qJson?.value === 'number' ? qJson.value : null,
      used: typeof cJson?.totalUsage === 'number' ? cJson.totalUsage : 0,
    };
  } catch {
    return null;
  }
}

export async function GET(request) {
  try {
    const auth = await requireStaff();
    if (auth.error) return auth.error;

    const accessToken = String(process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();
    const channelSecret = String(process.env.LINE_CHANNEL_SECRET || '').trim();
    const hasAccessToken = Boolean(accessToken);
    const hasChannelSecret = Boolean(channelSecret);

    const { searchParams } = new URL(request.url);
    const includeQuota = searchParams.get('includeQuota') === '1';

    const { url, key } = databaseConfig(true);
    const [regRes, histRes, quota] = await Promise.all([
      fetch(
        `${url}/rest/v1/activity_logs?action=eq.${LINE_GROUP_REGISTRY_ACTION}&select=target_id,details,username,created_at&order=created_at.desc,id.desc&limit=500`,
        { headers: headersFor(key), cache: 'no-store', signal: AbortSignal.timeout(10000) }
      ),
      fetch(
        `${url}/rest/v1/activity_logs?action=eq.${LINE_GROUP_PUSH_ACTION}&select=id,details,username,created_at&order=created_at.desc,id.desc&limit=20`,
        { headers: headersFor(key), cache: 'no-store', signal: AbortSignal.timeout(10000) }
      ),
      includeQuota && hasAccessToken ? fetchQuota(accessToken) : Promise.resolve(null),
    ]);

    const regRows = regRes.ok ? await regRes.json().catch(() => []) : [];
    const histRows = histRes.ok ? await histRes.json().catch(() => []) : [];
    const groups = reconstructLineGroupsFromLogs(regRows);
    const history = (Array.isArray(histRows) ? histRows : [])
      .map((r) => {
        const d = parseDetails(r.details) || {};
        return {
          id: r.id,
          groupId: d.groupId || '',
          groupName: d.groupName || d.groupId || '-',
          moo: d.moo || '',
          messageType: d.messageType || 'general',
          charLength: Number(d.charLength || 0),
          sentBy: d.sentBy || r.username || '',
          sentAt: d.sentAt || r.created_at || null,
          ok: d.ok !== false,
        };
      });

    return authResponse({
      ok: true,
      configured: hasAccessToken,
      hasAccessToken,
      hasChannelSecret,
      webhookPath: '/api/line/webhook',
      quota,
      groups,
      history,
    });
  } catch {
    return authResponse({ error: 'โหลดข้อมูลกลุ่ม LINE ไม่สำเร็จ' }, 503);
  }
}

export async function POST(request) {
  try {
    if (!sameOrigin(request)) return authResponse({ error: 'FORBIDDEN' }, 403);
    if (isReadOnly()) return readOnlyResponse();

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
    const accessToken = String(process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();

    if (action === 'test_bot') {
      if (!accessToken) {
        return authResponse(
          { error: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN ใน Environment Variables ของเซิร์ฟเวอร์' },
          503
        );
      }
      const [infoRes, quota] = await Promise.all([
        fetch('https://api.line.me/v2/bot/info', {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: 'no-store',
          signal: AbortSignal.timeout(8000),
        }),
        fetchQuota(accessToken),
      ]);
      const infoJson = await infoRes.json().catch(() => null);
      if (!infoRes.ok) {
        return authResponse(
          { error: infoJson?.message || 'เชื่อมต่อ LINE Bot ไม่สำเร็จ กรุณาตรวจสอบ Access Token' },
          502
        );
      }
      return authResponse({
        ok: true,
        bot: {
          displayName: infoJson?.displayName || '',
          basicId: infoJson?.basicId || '',
          userId: infoJson?.userId || '',
        },
        quota,
      });
    }

    const { url, key } = databaseConfig(true);
    const actor = user.displayName || user.username || 'staff';

    if (action === 'upsert') {
      const groupId = String(body?.groupId || '').trim();
      const groupName = String(body?.groupName || '').trim().slice(0, 100);
      const rawMoo = String(body?.moo || '').trim();
      if (!isValidLineGroupId(groupId)) {
        return authResponse(
          { error: 'รูปแบบ Group ID ไม่ถูกต้อง (ต้องขึ้นต้นด้วย C หรือ R ตามด้วยเลขฐานสิบหก 32 ตัว)' },
          400
        );
      }
      if (rawMoo && !VALID_MOOS.includes(rawMoo)) {
        return authResponse({ error: 'หมู่บ้านไม่ถูกต้อง' }, 400);
      }
      const entry = {
        groupId,
        groupName: groupName || groupId,
        sourceType: groupId.toUpperCase().startsWith('R') ? 'room' : 'group',
        moo: rawMoo,
        active: true,
        updatedBy: actor,
        updatedAt: new Date().toISOString(),
      };
      const insRes = await fetch(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers: headersFor(key),
        body: JSON.stringify([
          {
            user_id: user.userId || null,
            username: actor,
            action: LINE_GROUP_REGISTRY_ACTION,
            target_id: groupId,
            details: JSON.stringify(entry),
          },
        ]),
        signal: AbortSignal.timeout(10000),
      });
      if (!insRes.ok) {
        return authResponse({ error: 'บันทึกกลุ่ม LINE ไม่สำเร็จ' }, 502);
      }
      return authResponse({ ok: true, group: entry });
    }

    if (action === 'remove') {
      const groupId = String(body?.groupId || '').trim();
      if (!isValidLineGroupId(groupId)) {
        return authResponse({ error: 'Group ID ไม่ถูกต้อง' }, 400);
      }
      const entry = {
        groupId,
        groupName: String(body?.groupName || groupId).trim().slice(0, 100),
        moo: '',
        active: false,
        updatedBy: actor,
        updatedAt: new Date().toISOString(),
      };
      const insRes = await fetch(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers: headersFor(key),
        body: JSON.stringify([
          {
            user_id: user.userId || null,
            username: actor,
            action: LINE_GROUP_REGISTRY_ACTION,
            target_id: groupId,
            details: JSON.stringify(entry),
          },
        ]),
        signal: AbortSignal.timeout(10000),
      });
      if (!insRes.ok) {
        return authResponse({ error: 'ลบกลุ่ม LINE ไม่สำเร็จ' }, 502);
      }
      return authResponse({ ok: true, groupId });
    }

    return authResponse({ error: 'ไม่รองรับคำสั่งนี้' }, 400);
  } catch {
    return authResponse({ error: 'ดำเนินการกับกลุ่ม LINE ไม่สำเร็จ' }, 503);
  }
}
