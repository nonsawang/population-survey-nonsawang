export function cardForm(data) {
  if (typeof data === 'string') data = JSON.parse(data);
  if (data?.rsCode !== 'Y') {
    // A failed/unknown agent response says nothing about database membership.
    // Do not accept possibly stale card data or expose the raw response (PII).
    const reason = data?.rsCode === 'N' ? 'แจ้งว่าอ่านบัตรไม่สำเร็จ' : 'ส่งสถานะการอ่านที่ระบบยังไม่รองรับ';
    throw new Error(`E-Form Agent ${reason} — ยังไม่ได้ค้นหารายชื่อในฐาน กรุณาทดสอบอ่านบัตรใน E-Form Agent แล้วลองใหม่`);
  }
  const cid = String(data.pid || '').trim();
  if (!/^\d{13}$/.test(cid)) throw new Error('อ่านเลขบัตรไม่ครบ กรุณาลองใหม่');
  const birth = String(data.birthDate || '');
  let birth_year = '', birth_month = '', birth_day = '';
  if (/^\d{8}$/.test(birth)) {
    const year = Number(birth.slice(0, 4));
    const ce = year > 2400 ? year - 543 : year;
    const month = Number(birth.slice(4, 6)), day = Number(birth.slice(6));
    const date = new Date(Date.UTC(ce, month - 1, day));
    if (date.getUTCFullYear() === ce && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) {
      birth_year = String(ce + 543); birth_month = birth.slice(4, 6); birth_day = birth.slice(6);
    }
  }
  return { cid, title: String(data.titleTh || '').trim(), fname: String(data.firstnameTh || '').trim(), lname: String(data.lastnameTh || '').trim(), birth_year, birth_month, birth_day };
}

async function agentRequest(path) {
  let response;
  try {
    response = await fetch(`http://127.0.0.1:8444${path}`, { signal: AbortSignal.timeout(15000), cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch {
    throw new Error('เชื่อมต่อเครื่องอ่านไม่ได้ กรุณาเปิด E-Form Agent บนเครื่องที่เปิดเว็บ และอนุญาตการเข้าถึงเครือข่ายภายในเมื่อเบราว์เซอร์ถาม');
  }
  if (!response.ok) throw new Error('E-Form Agent ไม่พร้อมใช้งาน กรุณาตรวจโปรแกรมแล้วลองใหม่');
  return response.json();
}
const THAI_TITLE_CODE_MAP = {
  '001': 'เด็กชาย',
  '002': 'เด็กหญิง',
  '003': 'นาย',
  '004': 'นางสาว',
  '005': 'นาง',
};

function parseBirthDate(rawBirth) {
  const birth = String(rawBirth || '');
  let birth_year = '', birth_month = '', birth_day = '';
  if (/^\d{8}$/.test(birth)) {
    const year = Number(birth.slice(0, 4));
    const ce = year > 2400 ? year - 543 : year;
    const month = Number(birth.slice(4, 6)), day = Number(birth.slice(6));
    const date = new Date(Date.UTC(ce, month - 1, day));
    if (date.getUTCFullYear() === ce && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) {
      birth_year = String(ce + 543); birth_month = birth.slice(4, 6); birth_day = birth.slice(6);
    }
  }
  return { birth_year, birth_month, birth_day };
}

export function nhsoCardForm(data) {
  if (typeof data === 'string') data = JSON.parse(data);
  if (!data || typeof data !== 'object') {
    throw new Error('NHSO Agent ส่งสถานะการอ่านที่ระบบยังไม่รองรับ — ยังไม่ได้ค้นหารายชื่อในฐาน กรุณาลองใหม่');
  }
  const cid = String(data.pid || '').trim();
  if (!/^\d{13}$/.test(cid)) throw new Error('อ่านเลขบัตรไม่ครบ กรุณาลองใหม่');
  const rawTitle = String(data.titleName ?? data.titleTh ?? '').trim();
  const title = THAI_TITLE_CODE_MAP[rawTitle] || rawTitle;
  const { birth_year, birth_month, birth_day } = parseBirthDate(data.birthDate);
  return {
    cid,
    title,
    fname: String(data.fname ?? data.firstnameTh ?? '').trim(),
    lname: String(data.lname ?? data.lastnameTh ?? '').trim(),
    birth_year,
    birth_month,
    birth_day,
  };
}

async function nhsoAgentRequest(path) {
  let response;
  try {
    response = await fetch(`http://127.0.0.1:8189${path}`, { signal: AbortSignal.timeout(15000), cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch {
    throw new Error('เชื่อมต่อเครื่องอ่านไม่ได้ กรุณาเปิด E-Form Agent หรือ NHSO SmartCard Agent บนเครื่องที่เปิดเว็บ');
  }
  if (!response.ok) throw new Error('NHSO Agent ไม่พร้อมใช้งานหรือยังไม่พบบัตร กรุณาตรวจโปรแกรมแล้วลองใหม่');
  return response.json();
}

export async function readCard() {
  try {
    const readers = await agentRequest('/getChannelList');
    if (!Array.isArray(readers) || !readers.length) throw new Error('ไม่พบเครื่องอ่านบัตร กรุณาเสียบเครื่องอ่านก่อน');
    if (readers.length !== 1) throw new Error('พบเครื่องอ่านหลายเครื่อง กรุณาเชื่อมต่อเฉพาะเครื่องที่ต้องการอ่าน');
    if (!readers[0].name) throw new Error('ไม่พบชื่อเครื่องอ่านบัตร');
    return cardForm(await agentRequest(`/getDataFromCard?name=${encodeURIComponent(readers[0].name)}`));
  } catch {
    try {
      const terminals = await nhsoAgentRequest('/api/smartcard/terminals');
      const valid = Array.isArray(terminals)
        ? terminals.filter((t) => String(t?.terminalName || t?.name || '').trim())
        : [];
      if (!valid.length) {
        throw new Error('ไม่พบเครื่องอ่านบัตร กรุณาเสียบเครื่องอ่านและตรวจ E-Form Agent / NHSO SmartCard Agent');
      }
      return nhsoCardForm(await nhsoAgentRequest('/api/smartcard/read-card-only?readImageFlag=false'));
    } catch (nhsoErr) {
      throw new Error(
        nhsoErr?.message ||
          'เชื่อมต่อเครื่องอ่านไม่ได้ กรุณาเปิด E-Form Agent หรือ NHSO SmartCard Agent บนเครื่องที่เปิดเว็บ'
      );
    }
  }
}

import { CARD_SOURCE_STORAGE_KEY } from './remote-card-station.mjs';

export function getSavedCardSource() {
  if (typeof window === 'undefined') {
    return { mode: 'local', stationId: '', stationLabel: '', autoListen: false };
  }
  try {
    const raw = window.localStorage.getItem(CARD_SOURCE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const mode = parsed.mode === 'remote' ? 'remote' : 'local';
    return {
      mode,
      stationId: mode === 'remote' ? String(parsed.stationId || '').trim() : '',
      stationLabel: mode === 'remote' ? String(parsed.stationLabel || '').trim() : '',
      autoListen: mode === 'remote' && Boolean(parsed.autoListen),
    };
  } catch {
    return null;
  }
}

export function saveCardSource(source) {
  if (typeof window === 'undefined') return;
  try {
    const mode = source?.mode === 'remote' ? 'remote' : 'local';
    const clean = {
      mode,
      stationId: mode === 'remote' ? String(source.stationId || '').trim() : '',
      stationLabel: mode === 'remote' ? String(source.stationLabel || '').trim() : '',
      autoListen: mode === 'remote' && Boolean(source.autoListen),
    };
    window.localStorage.setItem(CARD_SOURCE_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
}

export async function listRemoteCardStations({ signal } = {}) {
  const res = await fetch('/api/card-station?action=stations', {
    cache: 'no-store',
    credentials: 'same-origin',
    signal: signal || AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'โหลดรายการจุดอ่านบัตรกลางไม่สำเร็จ');
  }
  return {
    tableReady: data?.tableReady !== false,
    stations: Array.isArray(data?.stations) ? data.stations : [],
  };
}

export async function readCardFromStation(stationId, { signal, timeoutMs = 15000 } = {}) {
  const cleanId = String(stationId || '').trim();
  if (!cleanId) {
    throw new Error('กรุณาเลือกจุดอ่านบัตรกลางก่อน');
  }

  const reqRes = await fetch('/api/card-station', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'request', stationId: cleanId }),
    signal: signal || AbortSignal.timeout(10000),
  });
  const reqData = await reqRes.json().catch(() => ({}));
  if (!reqRes.ok || !reqData?.requestId) {
    throw new Error(reqData?.error || 'ส่งคำขออ่านบัตรไปยังจุดกลางไม่สำเร็จ');
  }

  const requestId = reqData.requestId;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (signal?.aborted) {
      throw new Error('ยกเลิกการอ่านบัตรแล้ว');
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (signal?.aborted) {
      throw new Error('ยกเลิกการอ่านบัตรแล้ว');
    }
    const statusRes = await fetch(
      `/api/card-station?action=status&id=${encodeURIComponent(requestId)}`,
      {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: signal || AbortSignal.timeout(10000),
      }
    );
    const statusData = await statusRes.json().catch(() => ({}));
    if (!statusRes.ok) {
      throw new Error(statusData?.error || 'ตรวจสอบผลการอ่านบัตรไม่สำเร็จ');
    }
    if (statusData?.state === 'ready' && statusData?.card) {
      return {
        ...statusData.card,
        sourceMode: 'remote',
        stationId: cleanId,
        expiresAt: statusData.expiresAt || reqData.expiresAt || null,
        remainingSeconds: statusData.remainingSeconds ?? null,
      };
    }
    if (statusData?.state === 'failed' || statusData?.state === 'expired' || statusData?.state === 'consumed') {
      throw new Error(statusData?.error || 'อ่านบัตรจากจุดกลางไม่สำเร็จ กรุณาลองใหม่');
    }
  }

  throw new Error('หมดเวลารอผลจากจุดอ่านบัตรกลาง กรุณาตรวจว่าเสียบบัตรและเปิดตัวเชื่อมบน PC แล้ว');
}

export async function pollLatestStationCard(stationId, afterSeq = 0, { signal } = {}) {
  const cleanId = String(stationId || '').trim();
  const safeSeq = Number.isFinite(Number(afterSeq)) && Number(afterSeq) >= 0 ? Math.floor(Number(afterSeq)) : 0;
  const res = await fetch(
    `/api/card-station?action=latest&stationId=${encodeURIComponent(cleanId)}&afterSeq=${safeSeq}`,
    {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: signal || AbortSignal.timeout(10000),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'ดึงข้อมูลบัตรล่าสุดไม่สำเร็จ');
  }
  return data;
}

export async function readCardWithSource(source, options = {}) {
  if (source?.mode === 'remote' && source?.stationId) {
    return readCardFromStation(source.stationId, options);
  }
  const card = await readCard();
  return { ...card, sourceMode: 'local', stationId: '' };
}
