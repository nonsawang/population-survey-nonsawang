#!/usr/bin/env node
// Hidden background launcher for the Remote Thai ID Card Station.
// Designed for Windows Startup (.vbs) — single-instance PID lock, rotating non-PII logs,
// and resilient retry loop across Wi-Fi/LAN boot delays.

const fs = require('node:fs');
const path = require('node:path');
const {
  readEnvFile,
  validateStationConfig,
  createSupabaseRpcClient,
  stationPass,
} = require('./remote-card-station.cjs');

const MAX_LOG_BYTES = 1048576; // 1 MB

function readStationJson(configPath) {
  if (!configPath || !fs.existsSync(configPath)) return null;
  const raw = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(raw);
}

function isProcessAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function writeLogLine(logPath, msg, maxBytes = MAX_LOG_BYTES) {
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  try {
    if (fs.existsSync(logPath) && fs.statSync(logPath).size >= maxBytes) {
      fs.renameSync(logPath, `${logPath}.previous`);
    }
  } catch {
    // ignore rotation race
  }
  const entry = { at: new Date().toISOString(), msg: String(msg || '') };
  fs.appendFileSync(logPath, `${JSON.stringify(entry)}\n`, 'utf8');
}

function buildLauncherLogger(logPath, maxBytes = MAX_LOG_BYTES) {
  return {
    log: (msg) => writeLogLine(logPath, msg, maxBytes),
    error: (msg) => writeLogLine(logPath, `ERROR: ${msg}`, maxBytes),
  };
}

function acquirePidLock(pidPath, logger) {
  fs.mkdirSync(path.dirname(pidPath), { recursive: true });
  if (fs.existsSync(pidPath)) {
    const existingPid = Number(fs.readFileSync(pidPath, 'utf8').trim());
    if (existingPid !== process.pid && isProcessAlive(existingPid)) {
      logger.log(`already running pid=${existingPid}; exiting duplicate`);
      return false;
    }
  }
  fs.writeFileSync(pidPath, `${process.pid}\n`, 'utf8');
  return true;
}

function releasePidLock(pidPath) {
  try {
    if (fs.existsSync(pidPath)) {
      const recorded = Number(fs.readFileSync(pidPath, 'utf8').trim());
      if (recorded === process.pid) {
        fs.unlinkSync(pidPath);
      }
    }
  } catch {
    // ignore cleanup errors
  }
}

async function main() {
  const projectRoot = path.resolve(__dirname, '..');
  const runtimeDir = path.join(projectRoot, 'lan-runtime');
  const configPath = path.join(runtimeDir, 'card-station.json');
  const pidPath = path.join(runtimeDir, 'card-station.pid');
  const logPath = path.join(runtimeDir, 'card-station.log');
  const envFile = path.join(projectRoot, '.env.sync');
  const logger = buildLauncherLogger(logPath);

  const stationOpt = readStationJson(configPath);
  if (!stationOpt || stationOpt.enabled !== true) {
    logger.log('card-station.json missing or disabled; exiting');
    return;
  }

  if (!acquirePidLock(pidPath, logger)) {
    return;
  }

  let stopping = false;
  const cleanup = () => {
    stopping = true;
    releasePidLock(pidPath);
  };
  process.on('exit', () => releasePidLock(pidPath));
  process.on('SIGINT', () => {
    logger.log('received SIGINT, stopping');
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    logger.log('received SIGTERM, stopping');
    cleanup();
    process.exit(0);
  });

  const fileCfg = readEnvFile(envFile);
  const cfg = validateStationConfig({
    supabaseUrl: process.env.SUPABASE_URL || fileCfg.SUPABASE_URL || fileCfg.NEXT_PUBLIC_SUPABASE_URL,
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || fileCfg.SUPABASE_SERVICE_ROLE_KEY,
    stationId: stationOpt.stationId,
    label: stationOpt.label,
    agentUrl: stationOpt.agentUrl,
    nhsoAgentUrl: stationOpt.nhsoAgentUrl ?? process.env.NHSO_AGENT_URL ?? fileCfg.NHSO_AGENT_URL,
    ttlSeconds: stationOpt.ttlSeconds,
    pollMs: stationOpt.pollMs,
    autoPush: stationOpt.autoPush,
  });

  const client = createSupabaseRpcClient(cfg.supabaseUrl, cfg.serviceKey);

  logger.log(
    `started pid=${process.pid} id=${cfg.stationId} label="${cfg.label}" ttl=${cfg.ttlSeconds}s autoPush=${cfg.autoPush}`
  );

  const state = {};
  let lastConfigCheckAt = Date.now();
  let lastLoggedReaderReady = null;
  let lastErrorAt = 0;

  // Optional real-time HOSxP on-demand lookup hook (active only on LAN PCs with HOSXP_DB_HOST).
  let lookupWorker = null;
  let lookupDbFactory = null;
  let lastLookupPollAt = 0;
  let lookupBackoffUntil = 0;
  if (String(fileCfg.HOSXP_DB_HOST || '').trim()) {
    try {
      const lw = require('./hosxp-lookup-worker.cjs');
      if (typeof lw.processOneLookupPass === 'function' && typeof lw.createHosxpDbFactory === 'function') {
        lookupWorker = lw;
        lookupDbFactory = lw.createHosxpDbFactory(fileCfg);
        logger.log(`[hosxp-lookup] enabled inside card-station launcher`);
      }
    } catch {
      lookupWorker = null;
    }
  }

  while (!stopping) {
    const nowMs = Date.now();
    if (nowMs - lastConfigCheckAt >= 15000) {
      lastConfigCheckAt = nowMs;
      try {
        const fresh = readStationJson(configPath);
        if (!fresh || fresh.enabled !== true) {
          logger.log('disabled via card-station.json; exiting cleanly');
          break;
        }
      } catch {
        // ignore transient read errors
      }
    }

    let sleepMs = cfg.pollMs;
    try {
      const report = await stationPass({
        client,
        stationId: cfg.stationId,
        label: cfg.label,
        agentUrl: cfg.agentUrl,
        nhsoAgentUrl: cfg.nhsoAgentUrl,
        ttlSeconds: cfg.ttlSeconds,
        autoPush: cfg.autoPush,
        state,
        nowMs,
        logger,
      });
      if (lastLoggedReaderReady !== report.readerReady) {
        lastLoggedReaderReady = report.readerReady;
        logger.log(
          report.readerReady
            ? `[card-station:${cfg.stationId}] reader ready (${report.backend || 'eform'}: ${report.readerName || 'unknown'})`
            : `[card-station:${cfg.stationId}] waiting for E-Form / NHSO Agent or card reader`
        );
      }

      if (lookupWorker && lookupDbFactory && nowMs >= lookupBackoffUntil && nowMs - lastLookupPollAt >= 1200) {
        lastLookupPollAt = nowMs;
        try {
          const lres = await lookupWorker.processOneLookupPass({
            client,
            dbFactory: lookupDbFactory,
            logger,
          });
          if (lres?.tableMissing) {
            lookupBackoffUntil = nowMs + 60000;
          }
        } catch (lerr) {
          lookupBackoffUntil = nowMs + 10000;
          logger.error(`[hosxp-lookup] pass error: ${lerr?.message || 'UNKNOWN_ERROR'}`);
        }
      }
    } catch (err) {
      sleepMs = 5000;
      if (nowMs - lastErrorAt >= 15000) {
        lastErrorAt = nowMs;
        logger.error(`[card-station:${cfg.stationId}] pass error: ${err?.message || 'UNKNOWN_ERROR'}`);
      }
    }

    if (stopping) break;
    await new Promise((resolve) => setTimeout(resolve, sleepMs));
  }

  releasePidLock(pidPath);
}

if (require.main === module) {
  main().catch((err) => {
    try {
      const logPath = path.resolve(__dirname, '../lan-runtime/card-station.log');
      writeLogLine(logPath, `FATAL: ${err?.message || 'UNKNOWN_ERROR'}`);
    } catch {
      // ignore
    }
    process.exitCode = 1;
  });
}

module.exports = {
  MAX_LOG_BYTES,
  readStationJson,
  isProcessAlive,
  writeLogLine,
  buildLauncherLogger,
};
