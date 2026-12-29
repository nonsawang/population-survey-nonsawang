import { randomUUID } from 'node:crypto';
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
  LINE_GROUP_PUSH_ACTION,
  isValidLineGroupId,
  sanitizeLinePushText,
} from '@/lib/line-oa.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_TYPES = new Set([
  'survey_overview',
  'survey_village',
  'survey_partial',
  'survey_vhv',
  'missing_cid',
  'test',
  'general',
]);

function headersFor(key) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };
}

export async function POST(request) {
  try {
    if (!sameOrigin(request)) return authResponse({ error: 'FORBIDDEN' }, 403);
    if (isReadOnly()) return readOnlyResponse();

    const token = await getSessionToken();
    const user = token ? await currentUser(token) : await currentUser();
    if (!user) return authResponse({ error: 'กรุณาเข้าสู่ระบบ' }, 401);
    if (!['admin', 'staff'].includes(user.role)) {
      return authResponse({ error: 'เฉพาะเจ้าหน้าที่เท่านั้น' }, 403);
    }

    const accessToken = String(process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();
    if (!accessToken) {
      return authResponse(
        { error: 'ยังไม่ได้ตั้งค่า LINE_CHANNEL_ACCESS_TOKEN กรุณาตั้งค่าที่หน้า /hosxp-review#line-oa' },
        503
      );
    }

    let body;
    try {
      body = await readBody(request, 32768);
    } catch {
      return authResponse({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400);
    }

    const groupId = String(body?.groupId || '').trim();
    const groupName = String(body?.groupName || groupId).trim().slice(0, 100);
    const moo = String(body?.moo || '').trim().slice(0, 10);
    const rawType = String(body?.messageType || 'general').trim();
    const messageType = ALLOWED_TYPES.has(rawType) ? rawType : 'general';
    const cleanText = sanitizeLinePushText(body?.message);

    if (!isValidLineGroupId(groupId)) {
      return authResponse({ error: 'กรุณาเลือกกลุ่ม LINE ปลายทางให้ถูกต้อง' }, 400);
    }
    if (!cleanText) {
      return authResponse({ error: 'กรุณาระบุข้อความก่อนส่งเข้ากลุ่ม LINE' }, 400);
    }

    const lineRes = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'X-Line-Retry-Key': randomUUID(),
      },
      body: JSON.stringify({
        to: groupId,
        messages: [{ type: 'text', text: cleanText }],
      }),
      signal: AbortSignal.timeout(12000),
    });

    const sentAt = new Date().toISOString();
    const sentBy = user.displayName || user.username || 'staff';
    const lineJson = lineRes.ok ? null : await lineRes.json().catch(() => null);

    // Log strictly non-PII push metadata (never store raw message body or CID).
    try {
      const { url, key } = databaseConfig(true);
      await fetch(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers: headersFor(key),
        body: JSON.stringify([
          {
            user_id: user.userId || null,
            username: sentBy,
            action: LINE_GROUP_PUSH_ACTION,
            target_id: groupId,
            details: JSON.stringify({
              groupId,
              groupName,
              moo,
              messageType,
              charLength: cleanText.length,
              sentBy,
              sentAt,
              ok: lineRes.ok,
            }),
          },
        ]),
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      // Best-effort audit log
    }

    if (!lineRes.ok) {
      return authResponse(
        {
          error: lineJson?.message
            ? `LINE API ตอบกลับไม่สำเร็จ: ${lineJson.message}`
            : 'ส่งข้อความเข้ากลุ่ม LINE ไม่สำเร็จ กรุณาตรวจว่า Bot ยังอยู่ในกลุ่มและโควตาไม่เต็ม',
        },
        502
      );
    }

    return authResponse({
      ok: true,
      groupId,
      groupName,
      sentAt,
      charLength: cleanText.length,
    });
  } catch {
    return authResponse({ error: 'เกิดข้อผิดพลาดขณะส่งข้อความเข้ากลุ่ม LINE' }, 503);
  }
}
