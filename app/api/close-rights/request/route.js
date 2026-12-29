import { createHash, randomUUID } from 'node:crypto';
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
import { loadSinglePersonThaiMedSnapshot } from '@/lib/thai-med-server.mjs';
import {
  VERIFICATION_METHODS,
  normalizeVerificationPayload,
  verifyMobileLast4AndDob,
  verifyMobileCid13,
  buildCloseIdentityAuditDetails,
} from '@/lib/close-rights-identity.mjs';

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
  CURRENT_DAY_THAI_MED_REQUIRED: 'ต้องบันทึกบริการแพทย์แผนไทยของวันนี้ก่อนปิดสิทธิ์',
  THAI_MED_APPROVAL_REQUIRED: 'รายการนี้ยังไม่ได้อนุมัติส่ง LAN กรุณาอนุมัติรายการก่อน',
  THAI_MED_VISIT_REQUIRED: 'ยังไม่มีเลข VN จาก HOSxP (รอตัวเชื่อม LAN นำเข้า Visit ก่อนกดปิดสิทธิ์)',
  MOBILE_IDENTITY_MISMATCH: 'เลขท้าย 4 หลักหรือวันเกิดไม่ตรงกับข้อมูลผู้รับบริการในฐานข้อมูล',
  PHYSICAL_CARD_ATTESTATION_REQUIRED: 'กรุณาติ๊กยืนยันว่าตรวจบัตรประชาชนตัวจริงต่อหน้าผู้รับบริการแล้ว',
};

async function loadPersonIdentity(url, key, personId) {
  const encoded = encodeURIComponent(String(personId || '').trim());
  const res = await fetch(
    `${url}/rest/v1/population?person_id=eq.${encoded}&select=person_id,cid,birth_date&limit=1`,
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

async function verifyMobileIdentityServer({ url, key, personId, cardCid, verification }) {
  const method = verification?.method;
  if (
    method !== VERIFICATION_METHODS.MOBILE_LAST4_DOB &&
    method !== VERIFICATION_METHODS.MOBILE_CID13
  ) {
    return { ok: true };
  }

  const pop = await loadPersonIdentity(url, key, personId);
  if (!pop) {
    return {
      ok: false,
      status: 409,
      code: 'CARD_IDENTITY_MISMATCH',
      error: ERROR_MESSAGES.CARD_IDENTITY_MISMATCH,
    };
  }

  if (method === VERIFICATION_METHODS.MOBILE_LAST4_DOB) {
    const check = verifyMobileLast4AndDob({
      personCid: pop.cid,
      personBirthDate: pop.birth_date,
      last4: verification.last4,
      isoBirthDate: verification.birthDate,
      sawPhysicalCard: verification.sawPhysicalCard,
    });
    if (!check.ok) {
      return {
        ok: false,
        status: check.code === 'MOBILE_IDENTITY_MISMATCH' ? 409 : 400,
        code: check.code,
        error: check.error,
      };
    }
    if (cleanCidDigits(pop.cid) !== cleanCidDigits(cardCid)) {
      return {
        ok: false,
        status: 409,
        code: 'CARD_IDENTITY_MISMATCH',
        error: ERROR_MESSAGES.CARD_IDENTITY_MISMATCH,
      };
    }
    return { ok: true };
  }

  const check = verifyMobileCid13({
    personCid: pop.cid,
    inputCid: cardCid,
    sawPhysicalCard: verification.sawPhysicalCard,
  });
  if (!check.ok) {
    return {
      ok: false,
      status: check.code === 'MOBILE_IDENTITY_MISMATCH' ? 409 : 400,
      code: check.code,
      error: check.error,
    };
  }
  return { ok: true };
}

async function recordCloseIdentityAudit(url, key, { user, kpi, intentId, vn, personId, cardCid, verification }) {
  try {
    const details = buildCloseIdentityAuditDetails({
      kpi,
      intentId,
      vn,
      personId,
      cardCid,
      verification,
      verifiedAt: new Date().toISOString(),
    });
    await fetch(`${url}/rest/v1/activity_logs`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([
        {
          user_id: user?.userId || null,
          username: user?.username || 'staff',
          action: 'CLOSE_RIGHTS_IDENTITY_VERIFY',
          target_id: personId,
          details: JSON.stringify(details),
        },
      ]),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    // Audit write is best-effort and must never abort an already-created close intent.
  }
}

export async function POST(request) {
  if (!sameOrigin(request) || isReadOnly()) {
    return authResponse({ error: 'ไม่อนุญาตให้ส่งรายการ' }, 403);
  }

  let body;
  try {
    body = await readBody(request, 4096);
  } catch {
    return authResponse({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400);
  }

  const verificationCheck = normalizeVerificationPayload(body?.verification);
  if (!verificationCheck.ok) {
    return authResponse({ error: verificationCheck.error }, 400);
  }
  const verification = verificationCheck.verification;

  const kpi = typeof body?.kpi === 'string' && body.kpi.trim() ? body.kpi.trim() : 'FOBT';
  const allowPendingVisit = body?.allowPendingVisit === true;

  if (kpi !== 'HEP' && kpi !== 'THAI_MED' && process.env.NHSO_AGENT_QUEUE_ENABLED === 'true') {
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
      const mobileCheck = await verifyMobileIdentityServer({
        url,
        key,
        personId,
        cardCid,
        verification,
      });
      if (!mobileCheck.ok) {
        return authResponse(
          { error: mobileCheck.error, code: mobileCheck.code },
          mobileCheck.status
        );
      }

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
      const rawVn = String(snap.item.syncInfo.hosxpVn || '').trim();
      const awaitingVn = Boolean(!snap.isImported || !rawVn);
      if (awaitingVn && !allowPendingVisit) {
        return authResponse(
          { error: ERROR_MESSAGES.HEP_VISIT_REQUIRED, code: 'HEP_VISIT_REQUIRED' },
          409
        );
      }
      const vn = awaitingVn ? '' : rawVn;

      if (
        snap.intent &&
        snap.intent.id &&
        ((vn && snap.intent.vn === vn) || (awaitingVn && snap.intent.awaitingVn))
      ) {
        return authResponse(
          {
            id: snap.intent.id,
            state: snap.intent.state,
            awaitingVn: Boolean(snap.intent.awaitingVn),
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
        awaitingVn,
        screenDate: snap.item.screenDate,
        cardCid,
        hbvResult: snap.item.hbvResult,
        hcvResult: snap.item.hcvResult,
        writtenViruses: snap.writtenViruses,
        expectedAmount: snap.estimatedAmount,
        actorId: user.userId,
        actorUsername: user.username,
        state: 'pending',
        verificationMethod: verification.method,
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

      await recordCloseIdentityAudit(url, key, {
        user,
        kpi: 'HEP',
        intentId,
        vn,
        personId,
        cardCid,
        verification,
      });

      return authResponse(
        {
          id: intentId,
          state: 'pending',
          awaitingVn,
          sent: false,
          verificationMethod: verification.method,
          message: awaitingVn
            ? 'รับคำสั่งปิดสิทธิ์ล่วงหน้าแล้ว — ตัวเชื่อม LAN จะออก VN และปิดสิทธิ์ สปสช. ให้อัตโนมัติในรอบเดียว (~10–20 วินาที)'
            : 'รับคำสั่งเข้าคิวปิดสิทธิ์ HBV/HCV เรียบร้อยแล้ว ตัวเชื่อม LAN จะตรวจสอบ Visit และส่งปิดสิทธิ์ไปยัง สปสช.',
        },
        202
      );
    } catch {
      return authResponse({ error: 'รับคำสั่งไม่สำเร็จ กรุณาตรวจการเชื่อมต่อแล้วลองใหม่' }, 503);
    }
  }

  if (kpi === 'THAI_MED') {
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
      const mobileCheck = await verifyMobileIdentityServer({
        url,
        key,
        personId,
        cardCid,
        verification,
      });
      if (!mobileCheck.ok) {
        return authResponse(
          { error: mobileCheck.error, code: mobileCheck.code },
          mobileCheck.status
        );
      }

      const serviceKind = body?.serviceKind === 'herbal' ? 'herbal' : 'massage';
      const snap = await loadSinglePersonThaiMedSnapshot(url, key, personId, serviceKind);
      if (!snap || cleanCidDigits(snap.person.cid) !== cardCid) {
        return authResponse(
          { error: ERROR_MESSAGES.CARD_IDENTITY_MISMATCH, code: 'CARD_IDENTITY_MISMATCH' },
          409
        );
      }
      if (!snap.hasTodayService) {
        return authResponse(
          { error: ERROR_MESSAGES.CURRENT_DAY_THAI_MED_REQUIRED, code: 'CURRENT_DAY_THAI_MED_REQUIRED' },
          409
        );
      }
      if (!snap.isApproved) {
        return authResponse(
          { error: ERROR_MESSAGES.THAI_MED_APPROVAL_REQUIRED, code: 'THAI_MED_APPROVAL_REQUIRED' },
          409
        );
      }
      const rawVn = String(snap.hosxpVn || '').trim();
      const awaitingVn = Boolean(!snap.isImported || !rawVn);
      if (awaitingVn && !allowPendingVisit) {
        return authResponse(
          { error: ERROR_MESSAGES.THAI_MED_VISIT_REQUIRED, code: 'THAI_MED_VISIT_REQUIRED' },
          409
        );
      }
      const vn = awaitingVn ? '' : rawVn;

      if (
        snap.intent &&
        snap.intent.id &&
        ((vn && snap.intent.vn === vn) || (awaitingVn && snap.intent.awaitingVn))
      ) {
        return authResponse(
          {
            id: snap.intent.id,
            state: snap.intent.state,
            awaitingVn: Boolean(snap.intent.awaitingVn),
            sent: false,
            message: 'รายการนี้อยู่ในระบบปิดสิทธิ์แพทย์แผนไทยแล้ว',
          },
          202
        );
      }

      const intentId = randomUUID();
      const nowIso = new Date().toISOString();
      const cardCidHash = createHash('sha256').update(cardCid).digest('hex');
      const details = {
        intentId,
        personId,
        serviceKind,
        vn,
        awaitingVn,
        screenDate: snap.record.screenDate,
        cardCidHash,
        maskedCid: snap.person.maskedCid,
        serviceText: snap.serviceText,
        inHospcodeService: snap.inHospcodeService,
        expectedAmount: snap.estimatedAmount,
        actorId: user.userId,
        actorUsername: user.username,
        state: 'pending',
        verificationMethod: verification.method,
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
            action: 'THAI_MED_CLOSE_INTENT',
            target_id: personId,
            details: JSON.stringify(details),
          },
        ]),
        signal: AbortSignal.timeout(15000),
      });

      if (!logRes.ok) {
        return authResponse({ error: 'รับคำสั่งไม่สำเร็จ กรุณาลองใหม่' }, 503);
      }

      await recordCloseIdentityAudit(url, key, {
        user,
        kpi: 'THAI_MED',
        intentId,
        vn,
        personId,
        cardCid,
        verification,
      });

      return authResponse(
        {
          id: intentId,
          state: 'pending',
          awaitingVn,
          sent: false,
          verificationMethod: verification.method,
          message: awaitingVn
            ? 'รับคำสั่งปิดสิทธิ์ล่วงหน้าแล้ว — ตัวเชื่อม LAN จะออก VN และปิดสิทธิ์ สปสช. ให้อัตโนมัติในรอบเดียว (~10–20 วินาที)'
            : 'รับคำสั่งเข้าคิวปิดสิทธิ์แพทย์แผนไทยเรียบร้อยแล้ว ตัวเชื่อม LAN จะตรวจสอบ Visit และส่งปิดสิทธิ์ไปยัง สปสช.',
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
    const user = await currentUser(token);
    if (!user || !['staff', 'admin'].includes(user.role)) {
      return authResponse({ error: 'เฉพาะเจ้าหน้าที่' }, 403);
    }

    const { url: privUrl, key: privKey } = databaseConfig(true);
    const mobileCheck = await verifyMobileIdentityServer({
      url: privUrl,
      key: privKey,
      personId: body.personId,
      cardCid: body.cardCid,
      verification,
    });
    if (!mobileCheck.ok) {
      return authResponse(
        { error: mobileCheck.error, code: mobileCheck.code },
        mobileCheck.status
      );
    }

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

    await recordCloseIdentityAudit(privUrl, privKey, {
      user,
      kpi: 'FOBT',
      intentId: payload.id || '',
      vn: payload.vn || '',
      personId: body.personId,
      cardCid: body.cardCid,
      verification,
    });

    return authResponse(
      {
        id: payload.id,
        state: payload.state,
        sent: false,
        verificationMethod: verification.method,
        message:
          'รับคำสั่งเข้าคิวปิดสิทธิ์เรียบร้อยแล้ว ตัวเชื่อม LAN จะตรวจสอบ Visit และส่งปิดสิทธิ์ไปยัง สปสช.',
      },
      202
    );
  } catch {
    return authResponse({ error: 'รับคำสั่งไม่สำเร็จ กรุณาตรวจการเชื่อมต่อแล้วลองใหม่' }, 503);
  }
}
