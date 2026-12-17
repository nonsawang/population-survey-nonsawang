import { randomUUID } from 'node:crypto';
import {
  sameOrigin,
  isReadOnly,
  authResponse,
  readBody,
  currentUser,
  dbRpc,
  getSessionToken,
  databaseConfig,
} from '@/lib/server-auth';
import { cleanCidDigits } from '@/lib/screening-2570-hosxp.mjs';
import { loadSinglePersonHepSnapshot } from '@/lib/hep-screening-server.mjs';

export const runtime = 'nodejs';

const ERROR_MESSAGES = {
  CLOSE_PERMISSION_REQUIRED: 'บัญชีนี้ยังไม่ได้รับสิทธิ์ปิดสิทธิ์ กรุณาติดต่อผู้ดูแลระบบ',
  MANUAL_APPROVAL_REQUIRED: 'กรุณาติ๊กยืนยันการตรวจสอบข้อมูลก่อนกดปิดสิทธิ์',
  CARD_IDENTITY_MISMATCH: 'เลขบัตรประชาชนที่อ่านได้ไม่ตรงกับข้อมูลในฐานข้อมูล',
  CURRENT_DAY_FIT_REQUIRED: 'ต้องมีผลตรวจ FIT (ปกติ/ผิดปกติ) ที่บันทึกในวันนี้ก่อนปิดสิทธิ์',
  FIT_APPROVAL_REQUIRED: 'รายการนี้ยังไม่ได้อนุมัติผลคัดกรอง กรุณากดอนุมัติผลก่อน',
  FIT_PREPARATION_REQUIRED: 'รายการนี้ยังไม่ได้เตรียมข้อมูลส่ง HOSxP กรุณากดเตรียมรายการก่อน',
  FIT_VISIT_REQUIRED: 'ยังไม่มีเลข VN จาก HOSxP (รอตัวเชื่อม LAN นำเข้า Visit ก่อนกดปิดสิทธิ์)',
  FIT_INTENT_CHANGED: 'ข้อมูลรายการเปลี่ยนแปลงจากที่เคยขอปิดสิทธิ์ไว้ กรุณาตรวจสอบรายการ',
  CURRENT_DAY_HEP_REQUIRED: 'ต้องบันทึกผลแยก HBV / HCV ของวันนี้ก่อนปิดสิทธิ์',
  HEP_APPROVAL_REQUIRED: 'รายการนี้ยังไม่ได้อนุมัติผล HBV/HCV ส่ง LAN กรุณาอนุมัติผลก่อน',
  HEP_VISIT_REQUIRED: 'ยังไม่มีเลข VN จาก HOSxP (รอตัวเชื่อม LAN นำเข้า Visit ก่อนกดปิดสิทธิ์)',
};

export async function POST(request) {
  if (!sameOrigin(request) || isReadOnly()) {
    return authResponse({ error: 'ไม่อนุญาตให้ส่งรายการ' }, 403);
  }

  let body;
  try {
    body = await readBody(request, 2048);
  } catch {
    return authResponse({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400);
  }

  const kpi = typeof body?.kpi === 'string' && body.kpi.trim() ? body.kpi.trim() : 'FOBT';

  if (kpi !== 'HEP' && process.env.NHSO_AGENT_QUEUE_ENABLED === 'true') {
    return authResponse({ error: 'กรุณาอ่านบัตรและยืนยันผ่านเส้นทาง Agent' }, 409);
  }
  // Deployment flag is not permission to transmit: only records staff intent.
  if (process.env.NHSO_CLOSE_MANUAL_QUEUE_ENABLED !== 'true') {
    return authResponse({ error: 'ระบบรับคำสั่งปิดสิทธิ์ยังไม่เปิดใช้งาน' }, 503);
  }

  const token = await getSessionToken();
  if (!token) return authResponse({ error: 'กรุณาเข้าสู่ระบบ' }, 401);

  if (kpi === 'HEP') {
    const personId = typeof body?.personId === 'string' ? body.personId.trim() : '';
    const cardCid = cleanCidDigits(body?.cardCid);
    if (!personId || personId.length > 100 || !/^\d{13}$/.test(cardCid) || body?.confirm !== true) {
      return authResponse({ error: 'กรุณาอ่านบัตรและตรวจรายการก่อนยืนยัน' }, 400);
    }
    try {
      const user = await currentUser(token);
      if (!user || !['staff', 'admin'].includes(user.role)) {
        return authResponse({ error: 'เฉพาะเจ้าหน้าที่' }, 403);
      }
      const allowed = await dbRpc('nhso_close_allowed', {}, { token });
      if (allowed !== true) {
        return authResponse(
          { error: ERROR_MESSAGES.CLOSE_PERMISSION_REQUIRED, code: 'CLOSE_PERMISSION_REQUIRED' },
          403
        );
      }

      const { url, key } = databaseConfig(true);
      const snap = await loadSinglePersonHepSnapshot(url, key, personId);
      if (!snap || cleanCidDigits(snap.item.cid) !== cardCid) {
        return authResponse(
          { error: ERROR_MESSAGES.CARD_IDENTITY_MISMATCH, code: 'CARD_IDENTITY_MISMATCH' },
          409
        );
      }
      if (!snap.hasTodayHep) {
        return authResponse(
          { error: ERROR_MESSAGES.CURRENT_DAY_HEP_REQUIRED, code: 'CURRENT_DAY_HEP_REQUIRED' },
          409
        );
      }
      if (!snap.isApproved) {
        return authResponse(
          { error: ERROR_MESSAGES.HEP_APPROVAL_REQUIRED, code: 'HEP_APPROVAL_REQUIRED' },
          409
        );
      }
      const vn = String(snap.item.syncInfo.hosxpVn || '').trim();
      if (!snap.isImported || !vn) {
        return authResponse(
          { error: ERROR_MESSAGES.HEP_VISIT_REQUIRED, code: 'HEP_VISIT_REQUIRED' },
          409
        );
      }

      if (snap.intent && snap.intent.vn === vn && snap.intent.id) {
        return authResponse(
          {
            id: snap.intent.id,
            state: snap.intent.state,
            sent: false,
            message: 'รายการนี้อยู่ในระบบปิดสิทธิ์ HBV/HCV แล้ว',
          },
          202
        );
      }

      const intentId = randomUUID();
      const nowIso = new Date().toISOString();
      const details = {
        intentId,
        personId,
        vn,
        screenDate: snap.item.screenDate,
        cardCid,
        hbvResult: snap.item.hbvResult,
        hcvResult: snap.item.hcvResult,
        writtenViruses: snap.writtenViruses,
        expectedAmount: snap.estimatedAmount,
        actorId: user.userId,
        actorUsername: user.username,
        state: 'pending',
        requestedAt: nowIso,
        updatedAt: nowIso,
      };

      const logRes = await fetch(`${url}/rest/v1/activity_logs`, {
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
            action: 'HEP_CLOSE_INTENT',
            target_id: personId,
            details: JSON.stringify(details),
          },
        ]),
        signal: AbortSignal.timeout(15000),
      });

      if (!logRes.ok) {
        return authResponse({ error: 'รับคำสั่งไม่สำเร็จ กรุณาลองใหม่' }, 503);
      }

      return authResponse(
        {
          id: intentId,
          state: 'pending',
          sent: false,
          message:
            'รับคำสั่งเข้าคิวปิดสิทธิ์ HBV/HCV เรียบร้อยแล้ว ตัวเชื่อม LAN จะตรวจสอบ Visit และส่งปิดสิทธิ์ไปยัง สปสช.',
        },
        202
      );
    } catch {
      return authResponse({ error: 'รับคำสั่งไม่สำเร็จ กรุณาตรวจการเชื่อมต่อแล้วลองใหม่' }, 503);
    }
  }

  // Existing FOBT flow (unchanged)
  if (
    typeof body?.personId !== 'string' ||
    body.personId.length > 100 ||
    typeof body?.cardCid !== 'string' ||
    !/^\d{13}$/.test(body.cardCid) ||
    !['ปกติ', 'ผิดปกติ'].includes(body?.result) ||
    body?.confirm !== true
  ) {
    return authResponse({ error: 'กรุณาอ่านบัตรและตรวจรายการก่อนยืนยัน' }, 400);
  }
  try {
    const { url, key } = databaseConfig(false);
    const res = await fetch(`${url}/rest/v1/rpc/fit_close_request`, {
      method: 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'x-app-session': token,
      },
      body: JSON.stringify({
        p_person: body.personId,
        p_card_cid: body.cardCid,
        p_result: body.result,
        p_confirm: true,
      }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      const rawMsg = String(payload?.message || payload?.error || '');
      const matchedKey = Object.keys(ERROR_MESSAGES).find((k) => rawMsg.includes(k));
      return authResponse(
        {
          error: matchedKey
            ? ERROR_MESSAGES[matchedKey]
            : 'รับคำสั่งไม่สำเร็จ กรุณาตรวจสิทธิ์บัญชี ผล FIT ของวันนี้ และสถานะนำเข้า visit',
          code: matchedKey || 'REQUEST_FAILED',
        },
        409
      );
    }
    return authResponse(
      {
        id: payload.id,
        state: payload.state,
        sent: false,
        message:
          'รับคำสั่งเข้าคิวปิดสิทธิ์เรียบร้อยแล้ว ตัวเชื่อม LAN จะตรวจสอบ Visit และส่งปิดสิทธิ์ไปยัง สปสช.',
      },
      202
    );
  } catch {
    return authResponse({ error: 'รับคำสั่งไม่สำเร็จ กรุณาตรวจการเชื่อมต่อแล้วลองใหม่' }, 503);
  }
}
