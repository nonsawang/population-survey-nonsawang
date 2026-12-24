'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getSavedCardSource,
  listRemoteCardStations,
  pollLatestStationCard,
  saveCardSource,
} from '@/lib/eform-card.mjs';
import { formatRemainingSeconds } from '@/lib/remote-card-station.mjs';

function isLikelyTouchOrMobile() {
  if (typeof window === 'undefined') return false;
  if (window.innerWidth < 992) return true;
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

export default function CardReaderSourceBar({
  value,
  onChange,
  onAutoCard,
  disabled = false,
  allowAutoListen = true,
  compact = false,
}) {
  const [stations, setStations] = useState([]);
  const [tableReady, setTableReady] = useState(true);
  const [loadingStations, setLoadingStations] = useState(false);
  const [stationError, setStationError] = useState('');
  const [lastExpiresAt, setLastExpiresAt] = useState(null);
  const [remainingSec, setRemainingSec] = useState(0);
  const [autoNotice, setAutoNotice] = useState('');

  const lastSeqRef = useRef(0);
  const seqInitializedForRef = useRef('');
  const autoCardCbRef = useRef(onAutoCard);
  autoCardCbRef.current = onAutoCard;
  const didAutoSelectRef = useRef(false);

  const currentSource = value || { mode: 'local', stationId: '', stationLabel: '', autoListen: false };
  const selectedStation =
    currentSource.mode === 'remote'
      ? stations.find((s) => s.id === currentSource.stationId) || null
      : null;

  const updateSource = useCallback(
    (next) => {
      const clean = {
        mode: next.mode === 'remote' && next.stationId ? 'remote' : 'local',
        stationId: next.mode === 'remote' ? String(next.stationId || '') : '',
        stationLabel: next.mode === 'remote' ? String(next.stationLabel || next.stationId || '') : '',
        autoListen: next.mode === 'remote' && Boolean(next.autoListen),
      };
      saveCardSource(clean);
      onChange?.(clean);
    },
    [onChange]
  );

  const loadStations = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingStations(true);
      setStationError('');
      try {
        const res = await listRemoteCardStations();
        setTableReady(res.tableReady);
        setStations(res.stations);

        if (!didAutoSelectRef.current) {
          didAutoSelectRef.current = true;
          const saved = getSavedCardSource();
          if (saved) {
            if (saved.mode === 'remote' && saved.stationId) {
              const matched = res.stations.find((s) => s.id === saved.stationId);
              updateSource({
                ...saved,
                stationLabel: matched?.label || saved.stationLabel || saved.stationId,
              });
            }
          } else if (isLikelyTouchOrMobile()) {
            const onlineStation = res.stations.find((s) => s.online);
            if (onlineStation) {
              updateSource({
                mode: 'remote',
                stationId: onlineStation.id,
                stationLabel: onlineStation.label,
                autoListen: false,
              });
            }
          }
        } else if (currentSource.mode === 'remote' && currentSource.stationId) {
          const matched = res.stations.find((s) => s.id === currentSource.stationId);
          if (matched && matched.label !== currentSource.stationLabel) {
            updateSource({ ...currentSource, stationLabel: matched.label });
          }
        }
      } catch (err) {
        if (!silent) setStationError(err?.message || 'โหลดจุดอ่านบัตรไม่สำเร็จ');
      } finally {
        if (!silent) setLoadingStations(false);
      }
    },
    [currentSource, updateSource]
  );

  useEffect(() => {
    loadStations(false);
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        loadStations(true);
      }
    }, 15000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Countdown badge for latest card expiry
  useEffect(() => {
    if (!lastExpiresAt) {
      setRemainingSec(0);
      return;
    }
    const tick = () => {
      const rem = formatRemainingSeconds(lastExpiresAt);
      setRemainingSec(rem);
      if (rem <= 0) {
        setLastExpiresAt(null);
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [lastExpiresAt]);

  // Auto-listen polling loop when enabled and station is online
  useEffect(() => {
    if (
      !allowAutoListen ||
      !autoCardCbRef.current ||
      disabled ||
      currentSource.mode !== 'remote' ||
      !currentSource.stationId ||
      !currentSource.autoListen ||
      !selectedStation?.online
    ) {
      return;
    }

    let active = true;
    let timer;

    // Seed baseline seq so cards read before enabling auto-listen don't unexpectedly fire
    if (seqInitializedForRef.current !== currentSource.stationId) {
      lastSeqRef.current = Number(selectedStation.latestSeq || 0);
      seqInitializedForRef.current = currentSource.stationId;
    }

    setAutoNotice('กำลังรอรับบัตรจากจุดอ่านกลาง… เสียบบัตรเพื่อเด้งข้อมูลอัตโนมัติ');

    async function poll() {
      if (!active) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        timer = setTimeout(poll, 2000);
        return;
      }
      try {
        const res = await pollLatestStationCard(currentSource.stationId, lastSeqRef.current);
        if (!active) return;
        if (res?.hasCard && res?.card && Number(res.seq) > lastSeqRef.current) {
          lastSeqRef.current = Number(res.seq);
          setLastExpiresAt(res.expiresAt || null);
          setAutoNotice('รับข้อมูลบัตรใหม่จากจุดอ่านกลางแล้ว');
          autoCardCbRef.current?.(res.card, {
            seq: res.seq,
            stationId: currentSource.stationId,
            stationLabel: selectedStation.label || currentSource.stationLabel,
            expiresAt: res.expiresAt || null,
          });
        }
      } catch {
        // Keep silent and retry gently
      }
      if (active) {
        timer = setTimeout(poll, 1200);
      }
    }

    timer = setTimeout(poll, 1000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    allowAutoListen,
    disabled,
    currentSource.mode,
    currentSource.stationId,
    currentSource.stationLabel,
    currentSource.autoListen,
    selectedStation?.online,
    selectedStation?.label,
    selectedStation?.latestSeq,
  ]);

  // Reset baseline seq when turning off auto-listen or switching station
  useEffect(() => {
    if (!currentSource.autoListen || currentSource.mode !== 'remote') {
      seqInitializedForRef.current = '';
      setAutoNotice('');
    }
  }, [currentSource.autoListen, currentSource.mode, currentSource.stationId]);

  const handleSelectChange = (e) => {
    const val = e.target.value;
    seqInitializedForRef.current = '';
    setAutoNotice('');
    setLastExpiresAt(null);
    if (val === 'local') {
      updateSource({ mode: 'local', stationId: '', stationLabel: '', autoListen: false });
      return;
    }
    const found = stations.find((s) => s.id === val);
    if (found) {
      updateSource({
        mode: 'remote',
        stationId: found.id,
        stationLabel: found.label,
        autoListen: currentSource.mode === 'remote' ? currentSource.autoListen : false,
      });
    }
  };

  const pullFreshLatestNow = async () => {
    if (!selectedStation || disabled) return;
    setAutoNotice('กำลังดึงบัตรที่เสียบอยู่ล่าสุด…');
    try {
      const res = await pollLatestStationCard(selectedStation.id, 0);
      if (res?.hasCard && res?.card) {
        lastSeqRef.current = Number(res.seq || 0);
        seqInitializedForRef.current = selectedStation.id;
        setLastExpiresAt(res.expiresAt || null);
        setAutoNotice('ดึงข้อมูลบัตรล่าสุดแล้ว');
        autoCardCbRef.current?.(res.card, {
          seq: res.seq,
          stationId: selectedStation.id,
          stationLabel: selectedStation.label,
          expiresAt: res.expiresAt || null,
        });
      } else {
        setAutoNotice('ยังไม่มีข้อมูลบัตรใหม่ที่ยังไม่หมดอายุบนจุดอ่านนี้');
      }
    } catch (err) {
      setAutoNotice(err?.message || 'ดึงบัตรล่าสุดไม่สำเร็จ');
    }
  };

  const onlineCount = stations.filter((s) => s.online).length;

  return (
    <div
      className={`rounded-3 border bg-light ${compact ? 'p-2 mb-2' : 'p-2 px-3 mb-2'}`}
      style={{ fontSize: compact ? '.82rem' : '.86rem' }}
    >
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
        <label htmlFor={`card-src-${compact ? 'c' : 'f'}`} className="fw-semibold text-dark mb-0">
          📡 แหล่งอ่านบัตร:
        </label>
        <div className="d-flex align-items-center gap-1">
          {stations.length > 0 && (
            <span
              className={`badge ${onlineCount > 0 ? 'bg-success-subtle text-success border border-success-subtle' : 'bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle'}`}
              style={{ fontSize: '.72rem' }}
            >
              {onlineCount > 0 ? `🟢 จุดกลางออนไลน์ ${onlineCount}` : '⚪ จุดกลางออฟไลน์'}
            </span>
          )}
          <button
            type="button"
            className="btn btn-sm btn-light border px-2 py-0"
            style={{ minHeight: 28, fontSize: '.76rem' }}
            title="รีเฟรชรายการจุดอ่านบัตรกลาง"
            disabled={loadingStations || disabled}
            onClick={() => loadStations(false)}
          >
            {loadingStations ? '…' : '🔄'}
          </button>
        </div>
      </div>

      <div className="mt-1">
        <select
          id={`card-src-${compact ? 'c' : 'f'}`}
          className="form-select form-select-sm fw-semibold"
          style={{ minHeight: 38, borderRadius: 10 }}
          disabled={disabled}
          value={currentSource.mode === 'remote' && currentSource.stationId ? currentSource.stationId : 'local'}
          onChange={handleSelectChange}
        >
          <option value="local">💻 เครื่องนี้ (E-Form / NHSO Agent บน PC)</option>
          {stations.map((s) => (
            <option key={s.id} value={s.id}>
              📡 {s.label} — {s.online ? (s.readerReady ? '🟢 ออนไลน์ • พร้อมอ่าน' : '🟡 ออนไลน์ • รอเสียบเครื่องอ่าน') : '⚪ ออฟไลน์'}
            </option>
          ))}
        </select>
      </div>

      {currentSource.mode === 'remote' && allowAutoListen && (
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-2">
          <label className="form-check form-switch mb-0 d-inline-flex align-items-center gap-2" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              className="form-check-input mt-0"
              disabled={disabled || !selectedStation?.online}
              checked={Boolean(currentSource.autoListen)}
              onChange={(e) => {
                updateSource({
                  ...currentSource,
                  autoListen: e.target.checked,
                });
              }}
            />
            <span className="fw-semibold text-dark" style={{ fontSize: '.8rem' }}>
              ⚡ รับผลอัตโนมัติเมื่อเสียบบัตร (Auto-listen)
            </span>
          </label>

          {selectedStation?.online && selectedStation?.hasFreshCard && autoCardCbRef.current && (
            <button
              type="button"
              className="btn btn-sm btn-outline-primary py-0 px-2 fw-semibold"
              style={{ minHeight: 28, fontSize: '.74rem', borderRadius: 8 }}
              disabled={disabled}
              onClick={pullFreshLatestNow}
            >
              ดึงบัตรที่เสียบอยู่ตอนนี้
            </button>
          )}
        </div>
      )}

      {currentSource.mode === 'remote' && selectedStation && !selectedStation.online && (
        <div className="text-danger mt-1" style={{ fontSize: '.76rem' }}>
          ⚠️ จุดอ่านบัตร &ldquo;{selectedStation.label}&rdquo; ออฟไลน์ — กรุณาเปิดโปรแกรมตัวเชื่อมบน PC ที่เสียบเครื่องอ่านบัตร
        </div>
      )}

      {autoNotice && currentSource.mode === 'remote' && (
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-1 mt-1 text-primary" style={{ fontSize: '.76rem' }}>
          <span>{autoNotice}</span>
          {remainingSec > 0 && (
            <span className="badge bg-info-subtle text-info-emphasis border border-info-subtle">
              ผลอ่านใช้ได้อีก {remainingSec} วิ
            </span>
          )}
        </div>
      )}

      {stationError && (
        <div className="text-warning-emphasis mt-1" style={{ fontSize: '.75rem' }}>
          {stationError}
        </div>
      )}

      {!tableReady && (
        <div className="text-muted mt-1" style={{ fontSize: '.74rem' }}>
          * ยังไม่ได้ติดตั้งตารางจุดอ่านบัตรกลาง (<code>migrations/20261221_remote_card_station.sql</code>) — ใช้งาน E-Form Agent บนเครื่องนี้ได้ตามปกติ
        </div>
      )}
    </div>
  );
}
