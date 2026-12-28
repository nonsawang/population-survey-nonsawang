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
import { normalizeSurveyAnnouncement } from '@/lib/survey-notify.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ACTION_NAME = 'SURVEY_VHV_ANNOUNCEMENT';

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

export async function GET() {
  try {
    const token = await getSessionToken();
    const user = token ? await currentUser(token) : await currentUser();
    if (!user) return authResponse({ error: 'กรุณาเข้าสู่ระบบ' }, 401);

    const { url, key } = databaseConfig(true);
    const res = await fetch(
      `${url}/rest/v1/activity_logs?action=eq.${ACTION_NAME}&select=details,username,created_at&order=created_at.desc,id.desc&limit=1`,
      {
        headers: headersFor(key),
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      }
    );
    if (!res.ok) {
      return authResponse({ ok: true, announcement: normalizeSurveyAnnouncement({ active: false }) });
    }
    const rows = await res.json().catch(() => []);
    const latest = Array.isArray(rows) ? rows[0] : null;
    const parsed = latest ? parseDetails(latest.details) : null;
    const announcement = normalizeSurveyAnnouncement(
      parsed
        ? {
            ...parsed,
            updatedBy: parsed.updatedBy || latest.username || '',
            updatedAt: parsed.updatedAt || latest.created_at || null,
          }
        : { active: false }
    );
    return authResponse({ ok: true, announcement });
  } catch {
    return authResponse({ error: 'โหลดประกาศไม่สำเร็จ' }, 503);
  }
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

    let body;
    try {
      body = await readBody(request, 8192);
    } catch {
      return authResponse({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400);
    }

    const updatedBy = user.displayName || user.username || 'staff';
    const updatedAt = new Date().toISOString();
    const announcement = normalizeSurveyAnnouncement({
      active: body?.active === true,
      title: body?.title,
      message: body?.message,
      targetPct: body?.targetPct,
      deadlineDate: body?.deadlineDate,
      updatedBy,
      updatedAt,
    });

    if (announcement.active && !announcement.title) {
      return authResponse({ error: 'กรุณาระบุหัวข้อประกาศก่อนเปิดแสดงผล' }, 400);
    }

    const { url, key } = databaseConfig(true);
    const insRes = await fetch(`${url}/rest/v1/activity_logs`, {
      method: 'POST',
      headers: headersFor(key),
      body: JSON.stringify([
        {
          user_id: user.userId || null,
          username: updatedBy,
          action: ACTION_NAME,
          target_id: 'global',
          details: JSON.stringify(announcement),
        },
      ]),
      signal: AbortSignal.timeout(10000),
    });
    if (!insRes.ok) {
      return authResponse({ error: 'บันทึกประกาศไม่สำเร็จ' }, 502);
    }

    return authResponse({ ok: true, announcement });
  } catch {
    return authResponse({ error: 'เกิดข้อผิดพลาดในการบันทึกประกาศ' }, 503);
  }
}
