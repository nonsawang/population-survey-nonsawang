import { databaseConfig, authResponse } from '@/lib/server-auth';
import {
  LINE_GROUP_REGISTRY_ACTION,
  isGroupRegisterCommand,
  isValidLineGroupId,
  reconstructLineGroupsFromLogs,
} from '@/lib/line-oa.mjs';
import { verifyLineSignature } from '@/lib/line-oa-signature.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function headersFor(key) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };
}

async function fetchGroupSummary(groupId, accessToken) {
  if (!accessToken) return '';
  try {
    const res = await fetch(
      `https://api.line.me/v2/bot/group/${encodeURIComponent(groupId)}/summary`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return '';
    const json = await res.json().catch(() => null);
    return String(json?.groupName || '').trim().slice(0, 100);
  } catch {
    return '';
  }
}

async function replyMessage(replyToken, text, accessToken) {
  if (!replyToken || !accessToken) return;
  try {
    await fetch('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        replyToken,
        messages: [{ type: 'text', text }],
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Best-effort free reply
  }
}

export async function POST(request) {
  const channelSecret = String(process.env.LINE_CHANNEL_SECRET || '').trim();
  const accessToken = String(process.env.LINE_CHANNEL_ACCESS_TOKEN || '').trim();

  if (!channelSecret) {
    return authResponse({ error: 'LINE_CHANNEL_SECRET_NOT_CONFIGURED' }, 503);
  }

  const rawBody = await request.text();
  const signature = request.headers.get('x-line-signature') || '';
  if (!verifyLineSignature(rawBody, signature, channelSecret)) {
    return authResponse({ error: 'INVALID_LINE_SIGNATURE' }, 401);
  }

  let payload;
  try {
    payload = JSON.parse(rawBody || '{}');
  } catch {
    return authResponse({ error: 'INVALID_JSON' }, 400);
  }

  const events = Array.isArray(payload?.events) ? payload.events : [];
  if (events.length === 0) {
    return authResponse({ ok: true, handled: 0 });
  }

  const { url, key } = databaseConfig(true);
  const existingRes = await fetch(
    `${url}/rest/v1/activity_logs?action=eq.${LINE_GROUP_REGISTRY_ACTION}&select=target_id,details,username,created_at&order=created_at.desc,id.desc&limit=500`,
    { headers: headersFor(key), cache: 'no-store', signal: AbortSignal.timeout(8000) }
  ).catch(() => null);
  const existingRows = existingRes && existingRes.ok ? await existingRes.json().catch(() => []) : [];
  const existingMap = new Map(
    reconstructLineGroupsFromLogs(existingRows).map((g) => [g.groupId, g])
  );

  let handled = 0;
  for (const ev of events) {
    const src = ev?.source || {};
    const sourceType = src.type === 'room' ? 'room' : src.type === 'group' ? 'group' : '';
    const groupId = String(src.groupId || src.roomId || '').trim();
    if (!sourceType || !isValidLineGroupId(groupId)) continue;

    const isRegister =
      ev.type === 'join' ||
      (ev.type === 'message' &&
        ev.message?.type === 'text' &&
        isGroupRegisterCommand(ev.message?.text));

    if (isRegister) {
      const prev = existingMap.get(groupId);
      const fetchedName =
        sourceType === 'group' ? await fetchGroupSummary(groupId, accessToken) : '';
      const groupName = fetchedName || prev?.groupName || (sourceType === 'room' ? 'ห้องแชท LINE' : 'กลุ่ม LINE อสม.');
      const entry = {
        groupId,
        groupName,
        sourceType,
        moo: prev?.moo || '',
        active: true,
        updatedBy: 'line-webhook',
        updatedAt: new Date().toISOString(),
      };
      await fetch(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers: headersFor(key),
        body: JSON.stringify([
          {
            username: 'line-webhook',
            action: LINE_GROUP_REGISTRY_ACTION,
            target_id: groupId,
            details: JSON.stringify(entry),
          },
        ]),
        signal: AbortSignal.timeout(8000),
      }).catch(() => {});
      existingMap.set(groupId, entry);
      await replyMessage(
        ev.replyToken,
        `✅ ผูกกลุ่ม "${groupName}" กับระบบสุขภาพโนนสว่างเรียบร้อยแล้ว\n\nเจ้าหน้าที่จะเลือกกลุ่มนี้เพื่อส่งสรุปงานสำรวจได้จากหน้า /tracking และตั้งค่าหมู่บ้านได้ที่ /hosxp-review#line-oa ครับ`,
        accessToken
      );
      handled += 1;
      continue;
    }

    if (ev.type === 'leave') {
      const prev = existingMap.get(groupId);
      await fetch(`${url}/rest/v1/activity_logs`, {
        method: 'POST',
        headers: headersFor(key),
        body: JSON.stringify([
          {
            username: 'line-webhook',
            action: LINE_GROUP_REGISTRY_ACTION,
            target_id: groupId,
            details: JSON.stringify({
              groupId,
              groupName: prev?.groupName || groupId,
              sourceType,
              moo: prev?.moo || '',
              active: false,
              updatedBy: 'line-webhook',
              updatedAt: new Date().toISOString(),
            }),
          },
        ]),
        signal: AbortSignal.timeout(8000),
      }).catch(() => {});
      handled += 1;
    }
  }

  return authResponse({ ok: true, handled });
}
