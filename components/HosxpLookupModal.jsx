'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getSavedCardSource, readCardWithSource } from '@/lib/eform-card.mjs';
import { calculateAge, validateCID, VALID_MOOS } from '@/lib/utils';
import {
  cleanCidDigits,
  formatTypeAreaLabel,
  normalizeMoo,
} from '@/lib/hosxp-lookup.mjs';
import ModalShell from '@/components/survey/ModalShell';

const MAX_POLL_ROUNDS = 30;

export default function HosxpLookupModal({ initialCid = '', onClose, onImported }) {
  const [cidInput, setCidInput] = useState(() => cleanCidDigits(initialCid).slice(0, 13));
  const [owners, setOwners] = useState([]);
  const [phase, setPhase] = useState('idle'); // idle | reading | querying | found | existing | not_found | table_missing | error
  const [message, setMessage] = useState('');
  const [requestId, setRequestId] = useState('');
  const [candidate, setCandidate] = useState(null);
  const [existingPerson, setExistingPerson] = useState(null);
  const [pollRound, setPollRound] = useState(0);

  // Import form fields
  const [residencyType, setResidencyType] = useState('4');
  const [moo, setMoo] = useState('');
  const [house, setHouse] = useState('');
  const [vhv, setVhv] = useState('-');
  const [importing, setImporting] = useState(false);

  const mountedRef = useRef(true);
  const pollTimerRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    supabase
      .from('vhv_data')
      .select('name,moo')
      .limit(1000)
      .then(({ data }) => {
        if (mountedRef.current && Array.isArray(data)) {
          setOwners(data);
        }
      })
      .catch(() => {});
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, []);

  const populateImportForm = useCallback((cand, suggestedVhv = '') => {
    setCandidate(cand);
    setResidencyType(cand.defaultResidencyType || (cand.inArea ? '1' : '4'));
    setMoo(cand.moo || '');
    setHouse(cand.house || '');
    setVhv(suggestedVhv || '-');
  }, []);

  const stopPoll = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const pollStatus = useCallback(
    async (reqId, round = 1) => {
      if (!mountedRef.current) return;
      setPollRound(round);
      try {
        const res = await fetch(`/api/hosxp-lookup?action=status&id=${encodeURIComponent(reqId)}`, {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: AbortSignal.timeout(10000),
        });
        const data = await res.json().catch(() => ({}));
        if (!mountedRef.current) return;

        if (!res.ok) {
          setPhase('error');
          setMessage(data?.error || 'ตรวจสอบผลการค้นหาไม่สำเร็จ');
          return;
        }
        if (data?.tableReady === false) {
          setPhase('table_missing');
          setMessage('ยังไม่ได้ติดตั้งตารางคิวค้นหา HOSxP ใน Supabase');
          return;
        }

        if (data?.state === 'found' && data?.candidate) {
          if (data.alreadyInSupabase && data.existingPerson) {
            setExistingPerson(data.existingPerson);
            setPhase('existing');
            setMessage('พบรายชื่อนี้ในระบบเว็บ (Supabase) อยู่แล้ว สามารถเปิดใช้งานได้ทันที');
            return;
          }
          populateImportForm(data.candidate, data.suggestedVhv || '');
          setPhase('found');
          setMessage('พบข้อมูลใน HOSxP แล้ว กรุณาตรวจข้อมูลด้านล่างแล้วกดนำเข้า');
          return;
        }
        if (data?.state === 'not_found') {
          setPhase('not_found');
          setMessage('ไม่พบเลขบัตรประชาชนนี้ในฐาน HOSxP (ทั้งตาราง person และ patient)');
          return;
        }
        if (data?.state === 'failed') {
          setPhase('error');
          setMessage(data?.error || 'ค้นหาในฐาน HOSxP ไม่สำเร็จ');
          return;
        }
        if (data?.state === 'expired') {
          setPhase('error');
          setMessage('คำขอหมดเวลารอตัวเชื่อม LAN — กรุณาตรวจว่าเครื่องหลักเปิดจุดอ่านบัตรกลาง/ตัวเชื่อม LAN อยู่แล้วลองใหม่');
          return;
        }

        if (round >= MAX_POLL_ROUNDS) {
          setPhase('error');
          setMessage(
            'หมดเวลารอคำตอบจากเครื่อง LAN (24 วินาที) กรุณาตรวจว่าตัวเชื่อม LAN บนเครื่องหลักเปิดทำงานอยู่ แล้วกดค้นหาใหม่'
          );
          return;
        }

        pollTimerRef.current = setTimeout(() => {
          pollStatus(reqId, round + 1);
        }, 800);
      } catch {
        if (!mountedRef.current) return;
        if (round < MAX_POLL_ROUNDS) {
          pollTimerRef.current = setTimeout(() => {
            pollStatus(reqId, round + 1);
          }, 1200);
        } else {
          setPhase('error');
          setMessage('เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
        }
      }
    },
    [populateImportForm]
  );

  const startLookup = useCallback(
    async (explicitCid) => {
      stopPoll();
      const targetCid = cleanCidDigits(explicitCid ?? cidInput);
      if (!validateCID(targetCid).valid) {
        setPhase('error');
        setMessage('กรุณากรอกเลขบัตรประชาชน 13 หลักให้ถูกต้อง');
        return;
      }
      setCidInput(targetCid);
      setCandidate(null);
      setExistingPerson(null);
      setRequestId('');
      setPollRound(0);
      setPhase('querying');
      setMessage('กำลังตรวจสอบและส่งคำขอค้นหาไปยัง HOSxP…');

      try {
        const res = await fetch('/api/hosxp-lookup', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'request', cid: targetCid }),
          signal: AbortSignal.timeout(12000),
        });
        const data = await res.json().catch(() => ({}));
        if (!mountedRef.current) return;

        if (!res.ok) {
          setPhase('error');
          setMessage(data?.error || 'ส่งคำขอค้นหาไม่สำเร็จ');
          return;
        }
        if (data?.tableReady === false) {
          setPhase('table_missing');
          setMessage('ยังไม่ได้ติดตั้งตารางคิวค้นหา HOSxP ใน Supabase');
          return;
        }
        if (data?.alreadyInSupabase && data?.existingPerson) {
          setExistingPerson(data.existingPerson);
          setPhase('existing');
          setMessage('มีรายชื่อนี้อยู่ในระบบเว็บ (Supabase) แล้ว ไม่ต้องนำเข้าซ้ำ');
          return;
        }
        if (!data?.requestId) {
          setPhase('error');
          setMessage('ไม่ได้รับรหัสคำขอค้นหา');
          return;
        }
        setRequestId(data.requestId);
        setMessage('ส่งคำขอไปยังเครื่อง LAN แล้ว กำลังค้นหาใน HOSxP…');
        pollStatus(data.requestId, 1);
      } catch {
        if (!mountedRef.current) return;
        setPhase('error');
        setMessage('ติดต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาลองใหม่');
      }
    },
    [cidInput, pollStatus, stopPoll]
  );

  const handleReadCard = async () => {
    setPhase('reading');
    setMessage('กำลังอ่านบัตรประชาชน…');
    try {
      const source = getSavedCardSource() || { mode: 'local', stationId: '', stationLabel: '', autoListen: false };
      const card = await readCardWithSource(source);
      if (!mountedRef.current) return;
      const clean = cleanCidDigits(card?.cid);
      if (!validateCID(clean).valid) {
        setPhase('error');
        setMessage('อ่านเลขบัตรประชาชนไม่ครบ 13 หลัก กรุณาลองใหม่');
        return;
      }
      setCidInput(clean);
      await startLookup(clean);
    } catch (err) {
      if (!mountedRef.current) return;
      setPhase('error');
      setMessage(err?.message || 'อ่านบัตรไม่สำเร็จ กรุณากรอกเลข 13 หลักเอง');
    }
  };

  const handleImport = async () => {
    if (!candidate || !requestId || importing) return;
    if ((residencyType === '1' || residencyType === '3') && !VALID_MOOS.includes(normalizeMoo(moo))) {
      setMessage('กรุณาเลือกหมู่บ้านในเขตรับผิดชอบสำหรับผู้ที่อาศัยในเขต');
      return;
    }
    setImporting(true);
    setMessage('กำลังนำเข้าข้อมูลเข้า Supabase และผูกตัวตนกับ HOSxP…');
    try {
      const res = await fetch('/api/hosxp-lookup', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import',
          requestId,
          residencyType,
          moo: moo || '-',
          house: house || '-',
          vhv: vhv || '-',
        }),
        signal: AbortSignal.timeout(20000),
      });
      const data = await res.json().catch(() => ({}));
      if (!mountedRef.current) return;
      if (!res.ok || !data?.ok || !data?.person) {
        setMessage(data?.error || 'นำเข้าข้อมูลไม่สำเร็จ');
        return;
      }
      onImported?.(data.person);
    } catch {
      if (!mountedRef.current) return;
      setMessage('นำเข้าข้อมูลไม่สำเร็จ กรุณาตรวจการเชื่อมต่อแล้วลองใหม่');
    } finally {
      if (mountedRef.current) setImporting(false);
    }
  };

  const busy = phase === 'reading' || phase === 'querying' || importing;
  const vhvOptions = owners.filter((o) => String(o.moo) === normalizeMoo(moo));

  return (
    <ModalShell
      title="ดึงรายชื่อจาก HOSxP หน้างาน"
      icon="fa-magnifying-glass"
      onClose={() => {
        if (!importing) {
          stopPoll();
          onClose?.();
        }
      }}
      scrollable
      footer={
        <>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={importing}
            onClick={() => {
              stopPoll();
              onClose?.();
            }}
          >
            ปิด
          </button>
          {phase === 'found' && candidate && (
            <button
              type="button"
              className="btn btn-success fw-bold"
              disabled={importing}
              onClick={handleImport}
            >
              {importing ? 'กำลังนำเข้า…' : '⬇️ นำเข้าเข้า Supabase และใช้งานทันที'}
            </button>
          )}
          {phase === 'existing' && existingPerson && (
            <button
              type="button"
              className="btn btn-primary fw-bold"
              onClick={() => onImported?.(existingPerson)}
            >
              เปิดใช้งานรายนี้ทันที
            </button>
          )}
        </>
      }
    >
      <p className="small text-muted mb-3">
        สำหรับกรณีมีชื่อในฐาน <strong>HOSxP</strong> (บัญชี 1 หรือ Walk-in) แต่ยังไม่มีในเว็บ Supabase — ระบบค้นหาจากเครื่อง LAN แบบ Read-only และดึงพร้อมผูก HN ให้อัตโนมัติภายใน 1–2 วินาที
      </p>

      <div className="d-flex flex-wrap gap-2 mb-3">
        <div className="flex-grow-1" style={{ minWidth: 200 }}>
          <label htmlFor="hosxp-lookup-cid" className="form-label small fw-semibold mb-1">
            เลขบัตรประชาชน 13 หลัก
          </label>
          <input
            id="hosxp-lookup-cid"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={17}
            className="form-control fw-bold"
            style={{ minHeight: 42, letterSpacing: '0.06em' }}
            placeholder="กรอกเลขบัตร 13 หลัก"
            value={cidInput}
            disabled={busy}
            onChange={(e) => setCidInput(cleanCidDigits(e.target.value).slice(0, 13))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                startLookup();
              }
            }}
          />
        </div>
        <div className="d-flex align-items-end gap-2">
          <button
            type="button"
            className="btn btn-primary fw-semibold"
            style={{ minHeight: 42 }}
            disabled={busy || cidInput.length !== 13}
            onClick={() => startLookup()}
          >
            🔎 ค้นหาใน HOSxP
          </button>
          <button
            type="button"
            className="btn btn-outline-primary"
            style={{ minHeight: 42 }}
            disabled={busy}
            onClick={handleReadCard}
            title="อ่านเลขบัตรจากเครื่องอ่านบัตร"
          >
            💳 อ่านบัตร
          </button>
        </div>
      </div>

      {phase === 'querying' && (
        <div className="alert alert-info small d-flex align-items-center gap-2" role="status">
          <span className="spinner-border spinner-border-sm flex-shrink-0" />
          <div>
            <div className="fw-semibold">{message}</div>
            {pollRound > 0 && (
              <div className="text-muted">รอบรอคำตอบ {pollRound}/{MAX_POLL_ROUNDS}</div>
            )}
          </div>
        </div>
      )}

      {phase === 'table_missing' && (
        <div className="alert alert-warning small" role="alert">
          <strong>ต้องติดตั้งตารางคิวค้นหาก่อนใช้งาน:</strong>
          <div className="mt-1">
            กรุณานำไฟล์ <code>migrations/20261224_hosxp_lookup_requests.sql</code> ไปกด Run ใน Supabase SQL Editor จากนั้นรีสตาร์ทตัวเชื่อม <code>card-station-hidden.vbs</code> บนเครื่อง LAN
          </div>
        </div>
      )}

      {phase === 'not_found' && (
        <div className="alert alert-warning small" role="status">
          {message}
          <div className="text-muted mt-1">
            หากเป็นผู้มารับบริการรายใหม่จริง กรุณาลงทะเบียนใน HOSxP หรือใช้ปุ่ม &ldquo;เพิ่มบุคคลใหม่&rdquo; แทน
          </div>
        </div>
      )}

      {phase === 'error' && message && (
        <div className="alert alert-danger small" role="alert">
          {message}
        </div>
      )}

      {phase === 'existing' && existingPerson && (
        <div className="card border-success bg-success-subtle mb-2">
          <div className="card-body p-3 small">
            <div className="fw-bold text-success mb-1">✅ พบรายชื่อนี้ในระบบเว็บ (Supabase) อยู่แล้ว</div>
            <div className="fw-bold fs-6 text-dark">{existingPerson.name}</div>
            <div className="text-muted">
              บ้าน {existingPerson.house || '-'} ม.{existingPerson.moo || '-'} • รหัส: <code>{existingPerson.personId}</code>
            </div>
          </div>
        </div>
      )}

      {phase === 'found' && candidate && (
        <div className="card border-success">
          <div className="card-header bg-success-subtle text-success fw-bold small d-flex flex-wrap justify-content-between align-items-center gap-1">
            <span>✅ พบข้อมูลในฐาน HOSxP</span>
            <span className={`badge ${candidate.inArea ? 'bg-success' : 'bg-secondary'}`}>
              {formatTypeAreaLabel(candidate.houseRegistTypeId, candidate.source)}
            </span>
          </div>
          <div className="card-body p-3 small">
            {candidate.death === 'Y' && (
              <div className="alert alert-danger py-1 px-2 small mb-2">
                ⚠️ ใน HOSxP ระบุว่าบุคคลนี้ <strong>เสียชีวิตแล้ว</strong> กรุณาตรวจสอบให้แน่ใจก่อนนำเข้า
              </div>
            )}
            <dl className="row mb-3">
              <dt className="col-4">ชื่อ-สกุล</dt>
              <dd className="col-8 fw-bold">
                {candidate.title}
                {candidate.fname} {candidate.lname}
              </dd>
              <dt className="col-4">เลขบัตร</dt>
              <dd className="col-8">{candidate.cid}</dd>
              <dt className="col-4">HN (HOSxP)</dt>
              <dd className="col-8">
                <strong>{candidate.hn || 'ยังไม่มี HN'}</strong>
                {candidate.hosxpPersonId && (
                  <span className="text-muted"> • Person ID: {candidate.hosxpPersonId}</span>
                )}
              </dd>
              <dt className="col-4">วันเกิด / อายุ</dt>
              <dd className="col-8">
                {candidate.birthDate || 'ไม่ระบุ'}
                {candidate.birthDate ? ` (${calculateAge(candidate.birthDate)} ปี)` : ''}
              </dd>
              <dt className="col-4">ที่อยู่เดิม</dt>
              <dd className="col-8">
                บ้าน {candidate.house || '-'} ม.{candidate.moo || '-'}{' '}
                {candidate.villageName ? `(${candidate.villageName})` : ''}
              </dd>
            </dl>

            <div className="border-top pt-2">
              <div className="fw-semibold mb-2">ตั้งค่าการจัดเก็บในระบบเว็บ (Supabase)</div>
              <div className="row g-2">
                <div className="col-12">
                  <label htmlFor="hl-residency" className="form-label mb-1">ประเภทประชากร</label>
                  <select
                    id="hl-residency"
                    className="form-select form-select-sm"
                    value={residencyType}
                    onChange={(e) => setResidencyType(e.target.value)}
                  >
                    <option value="1">ในเขต (TypeArea 1 — มีชื่อในทะเบียนบ้านและอยู่จริง)</option>
                    <option value="3">ในเขต (TypeArea 3 — มาอาศัยอยู่จริง)</option>
                    <option value="4">นอกเขต / Walk-in (ไม่นับเป็นตัวหารความครอบคลุมในเขต)</option>
                  </select>
                </div>
                <div className="col-6">
                  <label htmlFor="hl-house" className="form-label mb-1">บ้านเลขที่</label>
                  <input
                    id="hl-house"
                    type="text"
                    className="form-control form-control-sm"
                    value={house}
                    onChange={(e) => setHouse(e.target.value)}
                  />
                </div>
                <div className="col-6">
                  <label htmlFor="hl-moo" className="form-label mb-1">หมู่</label>
                  {residencyType === '4' ? (
                    <input
                      id="hl-moo"
                      type="text"
                      className="form-control form-control-sm"
                      placeholder="เช่น - หรือ 5"
                      value={moo}
                      onChange={(e) => setMoo(e.target.value)}
                    />
                  ) : (
                    <select
                      id="hl-moo"
                      className="form-select form-select-sm"
                      value={normalizeMoo(moo)}
                      onChange={(e) => {
                        setMoo(e.target.value);
                        setVhv('-');
                      }}
                    >
                      <option value="">เลือกหมู่</option>
                      {VALID_MOOS.map((m) => (
                        <option key={m} value={m}>
                          หมู่ {m}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                {residencyType !== '4' && (
                  <div className="col-12">
                    <label htmlFor="hl-vhv" className="form-label mb-1">อสม. ประจำบ้าน (ถ้ามี)</label>
                    <select
                      id="hl-vhv"
                      className="form-select form-select-sm"
                      value={vhv}
                      onChange={(e) => setVhv(e.target.value)}
                    >
                      <option value="-">ยังไม่ระบุ อสม.</option>
                      {vhvOptions.map((o) => (
                        <option key={o.name} value={o.name}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>
            {importing && (
              <div className="text-primary fw-semibold mt-2" role="status">
                {message}
              </div>
            )}
          </div>
        </div>
      )}
    </ModalShell>
  );
}
