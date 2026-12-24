#!/usr/bin/env node
// Remote Thai ID Card Station Bridge
// Runs on the PC/laptop plugged into the USB smart card reader alongside E-Form Agent.
// Never logs CID, names, or birth dates to stdout/stderr.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { requireServiceKey } = require('./lan-service-key.cjs');

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const DEFAULT_AGENT_URL = 'http://127.0.0.1:8444';
const DEFAULT_NHSO_AGENT_URL = 'http://127.0.0.1:8189';
const THAI_TITLE_CODE_MAP = {
  '001': 'เด็กชาย',
  '002': 'เด็กหญิง',
  '003': 'นาย',
  '004': 'นางสาว',
  '005': 'นาง',
};
const DEFAULT_TTL_SECONDS = 90;
const MIN_TTL_SECONDS = 60;
const MAX_TTL_SECONDS = 120;

function readEnvFile(filePath) {
  const out = {};
  if (!filePath || !fs.existsSync(filePath)) return out;
  const text = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function clampTtl(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_TTL_SECONDS;
  return Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, Math.round(num)));
}

function isValidThaiCid(rawCid) {
  const cid = String(rawCid ?? '').replace(/\D/g, '');
  if (!/^\d{13}$/.test(cid)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(cid[i]) * (13 - i);
  }
  return (11 - (sum % 11)) % 10 === Number(cid[12]);
}

function validateStationConfig(raw) {
  const supabaseUrl = String(raw.supabaseUrl || '').trim();
  const serviceKey = String(raw.serviceKey || '').trim();
  const stationId = String(raw.stationId || '').trim();
  const label = String(raw.label || stationId || '').trim().slice(0, 80);
  const agentUrl = String(raw.agentUrl || DEFAULT_AGENT_URL).trim().replace(/\/+$/, '');
  const rawNhsoUrl = raw.nhsoAgentUrl;
  let nhsoAgentUrl = DEFAULT_NHSO_AGENT_URL;
  if (rawNhsoUrl !== undefined && rawNhsoUrl !== null) {
    const trimmedNhso = String(rawNhsoUrl).trim().replace(/\/+$/, '');
    if (!trimmedNhso || trimmedNhso.toLowerCase() === 'none') {
      nhsoAgentUrl = '';
    } else {
      nhsoAgentUrl = trimmedNhso;
    }
  }
  const ttlSeconds = clampTtl(raw.ttlSeconds);
  const pollMs = Math.min(5000, Math.max(400, Number(raw.pollMs) || 800));
  const autoPush = raw.autoPush !== false;

  if (!supabaseUrl) throw new Error('SUPABASE_URL_REQUIRED');
  let parsedSupa;
  try {
    parsedSupa = new URL(supabaseUrl);
  } catch {
    throw new Error('INVALID_SUPABASE_URL');
  }
  if (parsedSupa.protocol !== 'https:') {
    throw new Error('HTTPS_SUPABASE_URL_REQUIRED');
  }

  requireServiceKey(serviceKey);

  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(stationId)) {
    throw new Error('INVALID_STATION_ID');
  }

  let parsedAgent;
  try {
    parsedAgent = new URL(agentUrl);
  } catch {
    throw new Error('INVALID_AGENT_URL');
  }
  if (parsedAgent.protocol !== 'http:' || !LOOPBACK_HOSTS.has(parsedAgent.hostname)) {
    throw new Error('AGENT_URL_MUST_BE_LOOPBACK');
  }

  if (nhsoAgentUrl) {
    let parsedNhso;
    try {
      parsedNhso = new URL(nhsoAgentUrl);
    } catch {
      throw new Error('INVALID_NHSO_AGENT_URL');
    }
    if (parsedNhso.protocol !== 'http:' || !LOOPBACK_HOSTS.has(parsedNhso.hostname)) {
      throw new Error('NHSO_AGENT_URL_MUST_BE_LOOPBACK');
    }
  }

  return {
    supabaseUrl,
    serviceKey,
    stationId,
    label: label || stationId,
    agentUrl,
    nhsoAgentUrl,
    ttlSeconds,
    pollMs,
    autoPush,
  };
}

function parseBirthDate(rawBirth) {
  const birth = String(rawBirth || '').trim();
  let birth_year = '';
  let birth_month = '';
  let birth_day = '';
  if (/^\d{8}$/.test(birth)) {
    const year = Number(birth.slice(0, 4));
    const ce = year > 2400 ? year - 543 : year;
    const month = Number(birth.slice(4, 6));
    const day = Number(birth.slice(6, 8));
    const date = new Date(Date.UTC(ce, month - 1, day));
    if (
      date.getUTCFullYear() === ce &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    ) {
      birth_year = String(ce + 543);
      birth_month = birth.slice(4, 6);
      birth_day = birth.slice(6, 8);
    }
  }
  return { birth_year, birth_month, birth_day };
}

function parseEformCardData(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (data?.rsCode !== 'Y') {
    const code = data?.rsCode === 'N' ? 'NO_CARD_OR_READ_FAILED' : 'UNSUPPORTED_AGENT_RESPONSE';
    return { ok: false, code, message: 'ไม่พบบัตรหรืออ่านบัตรไม่สำเร็จ กรุณาตรวจการเสียบบัตร' };
  }
  const cid = String(data.pid || '').trim();
  if (!isValidThaiCid(cid)) {
    return { ok: false, code: 'INVALID_CID', message: 'เลขบัตรประชาชนที่อ่านได้ไม่ถูกต้อง กรุณาลองอ่านใหม่' };
  }
  const { birth_year, birth_month, birth_day } = parseBirthDate(data.birthDate);
  return {
    ok: true,
    card: {
      cid,
      title: String(data.titleTh || '').trim().slice(0, 60),
      fname: String(data.firstnameTh || '').trim().slice(0, 120),
      lname: String(data.lastnameTh || '').trim().slice(0, 120),
      birth_year,
      birth_month,
      birth_day,
    },
  };
}

function parseNhsoCardData(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!data || typeof data !== 'object' || !String(data.pid || '').trim()) {
    return { ok: false, code: 'NO_CARD_OR_READ_FAILED', message: 'ไม่พบบัตรหรืออ่านบัตรไม่สำเร็จ กรุณาตรวจการเสียบบัตร' };
  }
  const cid = String(data.pid || '').trim();
  if (!isValidThaiCid(cid)) {
    return { ok: false, code: 'INVALID_CID', message: 'เลขบัตรประชาชนที่อ่านได้ไม่ถูกต้อง กรุณาลองอ่านใหม่' };
  }
  const rawTitle = String(data.titleName ?? data.titleTh ?? '').trim();
  const title = (THAI_TITLE_CODE_MAP[rawTitle] || rawTitle).slice(0, 60);
  const fname = String(data.fname ?? data.firstnameTh ?? '').trim().slice(0, 120);
  const lname = String(data.lname ?? data.lastnameTh ?? '').trim().slice(0, 120);
  const { birth_year, birth_month, birth_day } = parseBirthDate(data.birthDate);
  return {
    ok: true,
    card: {
      cid,
      title,
      fname,
      lname,
      birth_year,
      birth_month,
      birth_day,
    },
  };
}

async function fetchLoopbackJson(url, fetchImpl = fetch, timeoutMs = 8000) {
  const res = await fetchImpl(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const err = new Error('AGENT_HTTP_ERROR');
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function probeEformReader(agentUrl, fetchImpl = fetch) {
  try {
    const readers = await fetchLoopbackJson(`${agentUrl}/getChannelList`, fetchImpl, 4000);
    if (!Array.isArray(readers) || readers.length === 0) {
      return {
        agentOnline: true,
        readerReady: false,
        readerName: '',
        backend: 'eform',
        cardPresent: null,
        httpStatus: 200,
        error: 'ไม่พบเครื่องอ่านบัตรที่เสียบอยู่',
      };
    }
    if (readers.length !== 1) {
      return {
        agentOnline: true,
        readerReady: false,
        readerName: '',
        backend: 'eform',
        cardPresent: null,
        httpStatus: 200,
        error: 'พบเครื่องอ่านหลายเครื่อง กรุณาเสียบเพียง 1 เครื่อง',
      };
    }
    const name = String(readers[0]?.name || '').trim();
    if (!name) {
      return {
        agentOnline: true,
        readerReady: false,
        readerName: '',
        backend: 'eform',
        cardPresent: null,
        httpStatus: 200,
        error: 'ไม่พบชื่อเครื่องอ่านบัตร',
      };
    }
    return {
      agentOnline: true,
      readerReady: true,
      readerName: name,
      backend: 'eform',
      cardPresent: null,
      httpStatus: 200,
      error: '',
    };
  } catch (err) {
    const status = Number(err?.status) || 0;
    return {
      agentOnline: false,
      readerReady: false,
      readerName: '',
      backend: 'eform',
      cardPresent: null,
      httpStatus: status,
      error: status
        ? `E-Form Agent ขัดข้อง (HTTP ${status})`
        : 'เชื่อมต่อ E-Form Agent บนเครื่อง PC ไม่ได้',
    };
  }
}

async function probeNhsoReader(nhsoAgentUrl, fetchImpl = fetch) {
  try {
    const terminals = await fetchLoopbackJson(`${nhsoAgentUrl}/api/smartcard/terminals`, fetchImpl, 3500);
    if (!Array.isArray(terminals)) {
      return {
        agentOnline: true,
        readerReady: false,
        readerName: '',
        backend: 'nhso',
        cardPresent: false,
        httpStatus: 200,
        error: 'ไม่พบเครื่องอ่านบัตรที่เสียบอยู่',
      };
    }
    const valid = terminals.filter((t) => String(t?.terminalName || t?.name || '').trim());
    if (valid.length === 0) {
      return {
        agentOnline: true,
        readerReady: false,
        readerName: '',
        backend: 'nhso',
        cardPresent: false,
        httpStatus: 200,
        error: 'ไม่พบเครื่องอ่านบัตรที่เสียบอยู่',
      };
    }
    const chosen = valid.find((t) => t?.isPresent === true) || valid[0];
    const readerName = String(chosen?.terminalName || chosen?.name || '').trim();
    return {
      agentOnline: true,
      readerReady: true,
      readerName,
      backend: 'nhso',
      cardPresent: Boolean(chosen?.isPresent),
      httpStatus: 200,
      error: '',
    };
  } catch (err) {
    return {
      agentOnline: false,
      readerReady: false,
      readerName: '',
      backend: 'nhso',
      cardPresent: false,
      httpStatus: Number(err?.status) || 0,
      error: 'เชื่อมต่อ NHSO Agent ไม่ได้',
    };
  }
}

async function probeLocalReader(agentUrl, fetchImpl = fetch, options = {}) {
  const nhsoAgentUrl = options.nhsoAgentUrl !== undefined ? options.nhsoAgentUrl : DEFAULT_NHSO_AGENT_URL;
  const preferBackend = options.preferBackend === 'nhso' && nhsoAgentUrl ? 'nhso' : 'eform';

  if (preferBackend === 'nhso') {
    const nhso = await probeNhsoReader(nhsoAgentUrl, fetchImpl);
    if (nhso.readerReady) return nhso;
    const eform = await probeEformReader(agentUrl, fetchImpl);
    if (eform.readerReady) return eform;
    if (eform.httpStatus >= 500) {
      return {
        ...eform,
        error: `E-Form Agent ขัดข้อง (HTTP ${eform.httpStatus}) และไม่พบเครื่องอ่านใน NHSO Agent`,
      };
    }
    return nhso.agentOnline ? nhso : eform;
  }

  const eform = await probeEformReader(agentUrl, fetchImpl);
  if (eform.readerReady) return eform;

  if (nhsoAgentUrl) {
    const nhso = await probeNhsoReader(nhsoAgentUrl, fetchImpl);
    if (nhso.readerReady) return nhso;
    if (eform.httpStatus >= 500) {
      return {
        ...eform,
        error: `E-Form Agent ขัดข้อง (HTTP ${eform.httpStatus}) และไม่พบเครื่องอ่านใน NHSO Agent`,
      };
    }
  }
  return eform;
}

async function readLocalEformAgent(agentUrl, fetchImpl = fetch, knownReaderName = '') {
  let readerName = knownReaderName;
  if (!readerName) {
    const probe = await probeEformReader(agentUrl, fetchImpl);
    if (!probe.readerReady) {
      return { ok: false, code: 'READER_NOT_READY', message: probe.error };
    }
    readerName = probe.readerName;
  }
  try {
    const raw = await fetchLoopbackJson(
      `${agentUrl}/getDataFromCard?name=${encodeURIComponent(readerName)}`,
      fetchImpl,
      10000
    );
    return parseEformCardData(raw);
  } catch {
    return { ok: false, code: 'AGENT_READ_ERROR', message: 'อ่านบัตรจาก E-Form Agent ไม่สำเร็จ กรุณาลองใหม่' };
  }
}

async function readLocalNhsoAgent(nhsoAgentUrl, fetchImpl = fetch) {
  try {
    const raw = await fetchLoopbackJson(
      `${nhsoAgentUrl}/api/smartcard/read-card-only?readImageFlag=false`,
      fetchImpl,
      10000
    );
    return parseNhsoCardData(raw);
  } catch (err) {
    if (err?.status && err.status >= 400 && err.status < 600) {
      return { ok: false, code: 'NO_CARD_OR_READ_FAILED', message: 'ไม่พบบัตรหรืออ่านบัตรไม่สำเร็จ กรุณาตรวจการเสียบบัตร' };
    }
    return { ok: false, code: 'AGENT_READ_ERROR', message: 'อ่านบัตรจาก NHSO Agent ไม่สำเร็จ กรุณาลองใหม่' };
  }
}

function hashCid(cid) {
  return crypto.createHash('sha256').update(String(cid || '')).digest('hex');
}

function createSupabaseRpcClient(supabaseUrl, serviceKey, fetchImpl = fetch) {
  const baseUrl = String(supabaseUrl || '').trim().replace(/\/+$/, '');
  const key = String(serviceKey || '').trim();
  const isJwt = key.split('.').length === 3;

  return {
    async rpc(name, args = {}) {
      const url = `${baseUrl}/rest/v1/rpc/${encodeURIComponent(String(name || ''))}`;
      const headers = {
        apikey: key,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (isJwt) {
        headers.Authorization = `Bearer ${key}`;
      }
      let res;
      try {
        res = await fetchImpl(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(args),
          signal: AbortSignal.timeout(12000),
        });
      } catch (err) {
        return {
          data: null,
          error: {
            code: err?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_ERROR',
            message: 'RPC_NETWORK_ERROR',
          },
        };
      }
      if (res.status === 204) {
        return { data: null, error: null };
      }
      const text = await res.text();
      if (!res.ok) {
        let code = `HTTP_${res.status}`;
        let message = `HTTP_${res.status}`;
        if (text) {
          try {
            const parsedErr = JSON.parse(text);
            if (parsedErr?.code) code = String(parsedErr.code);
            if (parsedErr?.message) message = String(parsedErr.message);
          } catch {
            // keep status-based message without leaking raw body
          }
        }
        return { data: null, error: { code, message } };
      }
      if (!text || !text.trim()) {
        return { data: null, error: null };
      }
      try {
        return { data: JSON.parse(text), error: null };
      } catch {
        return { data: null, error: { code: 'INVALID_JSON', message: 'RPC_INVALID_JSON' } };
      }
    },
  };
}

async function rpcCall(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  if (error) {
    const err = new Error(`RPC_FAILED_${name}`);
    err.code = error.code || '';
    throw err;
  }
  return data;
}

async function stationPass({
  client,
  stationId,
  label,
  agentUrl,
  nhsoAgentUrl = DEFAULT_NHSO_AGENT_URL,
  ttlSeconds = DEFAULT_TTL_SECONDS,
  autoPush = true,
  state = {},
  fetchImpl = fetch,
  nowMs = Date.now(),
  logger = console,
}) {
  const report = {
    readerReady: false,
    backend: '',
    readerName: '',
    heartbeatSent: false,
    claimedRequest: false,
    finishedState: null,
    autoPushed: false,
    autoCleared: false,
  };

  const probe = await probeLocalReader(agentUrl, fetchImpl, {
    nhsoAgentUrl,
    preferBackend: state.preferredBackend,
  });
  report.readerReady = probe.readerReady;
  report.backend = probe.backend || '';
  report.readerName = probe.readerName || '';
  state.preferredBackend = probe.readerReady ? probe.backend : null;

  const readNow = () =>
    probe.backend === 'nhso'
      ? readLocalNhsoAgent(nhsoAgentUrl, fetchImpl)
      : readLocalEformAgent(agentUrl, fetchImpl, probe.readerName);

  const readerStateKey = `${probe.agentOnline}:${probe.readerReady}:${probe.backend || ''}:${probe.readerName}`;
  const needHeartbeat =
    !state.lastHeartbeatAt ||
    nowMs - state.lastHeartbeatAt >= 3000 ||
    state.lastReaderStateKey !== readerStateKey;

  if (needHeartbeat) {
    await rpcCall(client, 'remote_card_station_heartbeat', {
      p_station_id: stationId,
      p_label: label,
      p_reader_name: probe.readerName || null,
      p_reader_ready: probe.readerReady,
    });
    state.lastHeartbeatAt = nowMs;
    state.lastReaderStateKey = readerStateKey;
    report.heartbeatSent = true;
  }

  // 1. Handle on-demand read requests from phones/tablets
  const owner = crypto.randomUUID();
  const job = await rpcCall(client, 'remote_card_claim', {
    p_station_id: stationId,
    p_owner: owner,
  });

  if (job && job.id) {
    report.claimedRequest = true;
    const readRes = probe.readerReady
      ? await readNow()
      : { ok: false, code: 'READER_NOT_READY', message: probe.error };

    if (readRes.ok) {
      await rpcCall(client, 'remote_card_finish', {
        p_id: job.id,
        p_owner: owner,
        p_card_data: readRes.card,
        p_error: null,
        p_ttl_seconds: ttlSeconds,
      });
      report.finishedState = 'ready';
      state.lastCardHash = hashCid(readRes.card.cid);
      state.lastCardPushedAt = nowMs;
      logger.log(`[card-station:${stationId}] served on-demand read (ttl=${ttlSeconds}s)`);
    } else {
      await rpcCall(client, 'remote_card_finish', {
        p_id: job.id,
        p_owner: owner,
        p_card_data: null,
        p_error: readRes.message || 'อ่านบัตรไม่สำเร็จ',
        p_ttl_seconds: ttlSeconds,
      });
      report.finishedState = 'failed';
      logger.log(`[card-station:${stationId}] on-demand read failed (${readRes.code})`);
    }
    return report;
  }

  // 2. Auto-push newly inserted cards for Auto-listen mode
  if (autoPush && probe.readerReady) {
    if (probe.backend === 'nhso' && probe.cardPresent === false) {
      if (state.lastCardHash) {
        await rpcCall(client, 'remote_card_push_latest', {
          p_station_id: stationId,
          p_label: label,
          p_reader_name: probe.readerName || null,
          p_card_data: null,
          p_ttl_seconds: ttlSeconds,
        });
        state.lastCardHash = null;
        state.lastCardPushedAt = null;
        report.autoCleared = true;
        logger.log(`[card-station:${stationId}] card removed, cleared latest snapshot`);
      }
    } else {
      const dueAutoPoll = !state.lastAutoPollAt || nowMs - state.lastAutoPollAt >= 1200;
      if (dueAutoPoll) {
        state.lastAutoPollAt = nowMs;
        const readRes = await readNow();
        if (readRes.ok) {
          const nextHash = hashCid(readRes.card.cid);
          if (nextHash !== state.lastCardHash) {
            const seq = await rpcCall(client, 'remote_card_push_latest', {
              p_station_id: stationId,
              p_label: label,
              p_reader_name: probe.readerName || null,
              p_card_data: readRes.card,
              p_ttl_seconds: ttlSeconds,
            });
            state.lastCardHash = nextHash;
            state.lastCardPushedAt = nowMs;
            report.autoPushed = true;
            logger.log(`[card-station:${stationId}] auto-pushed card seq=${seq} (ttl=${ttlSeconds}s)`);
          }
        } else if (state.lastCardHash && readRes.code === 'NO_CARD_OR_READ_FAILED') {
          await rpcCall(client, 'remote_card_push_latest', {
            p_station_id: stationId,
            p_label: label,
            p_reader_name: probe.readerName || null,
            p_card_data: null,
            p_ttl_seconds: ttlSeconds,
          });
          state.lastCardHash = null;
          state.lastCardPushedAt = null;
          report.autoCleared = true;
          logger.log(`[card-station:${stationId}] card removed, cleared latest snapshot`);
        }
      }
    }
  } else if (!probe.readerReady && state.lastCardHash) {
    await rpcCall(client, 'remote_card_push_latest', {
      p_station_id: stationId,
      p_label: label,
      p_reader_name: null,
      p_card_data: null,
      p_ttl_seconds: ttlSeconds,
    });
    state.lastCardHash = null;
    state.lastCardPushedAt = null;
    report.autoCleared = true;
  }

  return report;
}

function parseCliArgs(argv) {
  const args = {};
  for (const token of argv) {
    if (token === '--once') args.once = true;
    else if (token === '--auto-push') args.autoPush = true;
    else if (token === '--no-auto-push') args.autoPush = false;
    else if (token.startsWith('--station=')) args.stationId = token.slice(10);
    else if (token.startsWith('--label=')) args.label = token.slice(8);
    else if (token.startsWith('--agent-url=')) args.agentUrl = token.slice(12);
    else if (token.startsWith('--nhso-agent-url=')) args.nhsoAgentUrl = token.slice(17);
    else if (token.startsWith('--ttl=')) args.ttlSeconds = token.slice(6);
    else if (token.startsWith('--poll-ms=')) args.pollMs = token.slice(10);
  }
  return args;
}

async function main() {
  const envFile = path.resolve(__dirname, '../.env.sync');
  const fileCfg = readEnvFile(envFile);
  const stationJsonPath = path.resolve(__dirname, '../lan-runtime/card-station.json');
  let savedCfg = {};
  if (fs.existsSync(stationJsonPath)) {
    try {
      savedCfg = JSON.parse(fs.readFileSync(stationJsonPath, 'utf8').replace(/^\uFEFF/, '')) || {};
    } catch {
      savedCfg = {};
    }
  }
  const cli = parseCliArgs(process.argv.slice(2));
  const defaultHost = os.hostname().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40) || 'desk-1';

  const cfg = validateStationConfig({
    supabaseUrl: process.env.SUPABASE_URL || fileCfg.SUPABASE_URL || fileCfg.NEXT_PUBLIC_SUPABASE_URL,
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || fileCfg.SUPABASE_SERVICE_ROLE_KEY,
    stationId: cli.stationId || process.env.REMOTE_CARD_STATION_ID || savedCfg.stationId || fileCfg.REMOTE_CARD_STATION_ID || defaultHost,
    label: cli.label || process.env.REMOTE_CARD_STATION_LABEL || savedCfg.label || fileCfg.REMOTE_CARD_STATION_LABEL || `จุดอ่านบัตร ${defaultHost}`,
    agentUrl: cli.agentUrl || process.env.EFORM_AGENT_URL || savedCfg.agentUrl || fileCfg.EFORM_AGENT_URL || DEFAULT_AGENT_URL,
    nhsoAgentUrl: cli.nhsoAgentUrl ?? process.env.NHSO_AGENT_URL ?? savedCfg.nhsoAgentUrl ?? fileCfg.NHSO_AGENT_URL,
    ttlSeconds: cli.ttlSeconds || process.env.REMOTE_CARD_TTL_SECONDS || savedCfg.ttlSeconds || fileCfg.REMOTE_CARD_TTL_SECONDS || DEFAULT_TTL_SECONDS,
    pollMs: cli.pollMs || process.env.REMOTE_CARD_POLL_MS || savedCfg.pollMs || fileCfg.REMOTE_CARD_POLL_MS || 800,
    autoPush: cli.autoPush !== undefined ? cli.autoPush : savedCfg.autoPush !== undefined ? Boolean(savedCfg.autoPush) : fileCfg.REMOTE_CARD_AUTO_PUSH !== 'false',
  });

  const client = createSupabaseRpcClient(cfg.supabaseUrl, cfg.serviceKey);

  console.log(
    `[card-station] starting id=${cfg.stationId} label="${cfg.label}" agent=${cfg.agentUrl} ttl=${cfg.ttlSeconds}s autoPush=${cfg.autoPush}`
  );

  const state = {};
  do {
    try {
      await stationPass({
        client,
        stationId: cfg.stationId,
        label: cfg.label,
        agentUrl: cfg.agentUrl,
        nhsoAgentUrl: cfg.nhsoAgentUrl,
        ttlSeconds: cfg.ttlSeconds,
        autoPush: cfg.autoPush,
        state,
      });
    } catch (err) {
      console.error(`[card-station] pass error: ${err?.message || 'UNKNOWN_ERROR'}`);
      if (cli.once) process.exitCode = 1;
    }
    if (cli.once) break;
    await new Promise((resolve) => setTimeout(resolve, cfg.pollMs));
  } while (true);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[card-station] config error: ${err?.message || 'UNKNOWN_ERROR'}`);
    process.exitCode = 1;
  });
}

module.exports = {
  DEFAULT_AGENT_URL,
  DEFAULT_NHSO_AGENT_URL,
  readEnvFile,
  validateStationConfig,
  createSupabaseRpcClient,
  parseEformCardData,
  parseNhsoCardData,
  probeNhsoReader,
  probeLocalReader,
  readLocalEformAgent,
  readLocalNhsoAgent,
  stationPass,
};
