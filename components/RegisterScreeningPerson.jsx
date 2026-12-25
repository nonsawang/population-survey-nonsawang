'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getSavedCardSource, readCardWithSource } from '@/lib/eform-card.mjs';
import { calculateAge, validateCID, VALID_MOOS } from '@/lib/utils';
import {
  HOSXP_OCCUPATION_PRESETS,
  HOSXP_PTTYPE_PRESETS,
  HOSXP_SEX_OPTIONS,
  HOSXP_TITLE_OPTIONS,
  HOSXP_TYPE_AREA_OPTIONS,
  cleanCidDigits,
  inferDefaultOccupation,
  inferDefaultPttype,
  inferSexFromTitle,
} from '@/lib/hosxp-new-person.mjs';
import CardReaderSourceBar from '@/components/CardReaderSourceBar';
import ModalShell from '@/components/survey/ModalShell';

export default function RegisterScreeningPerson({ onClose, onRegistered }) {
  const [form, setForm] = useState({
    cid: '',
    title: 'นาย',
    sex: '1',
    fname: '',
    lname: '',
    birth_date: '',
    residencyType: '3',
    pttype: '89',
    hospmain: '',
    occupation: '001',
    house: '',
    moo: '',
    vhv: '',
    allowCreateNewHouse: false,
  });
  const [cardSource, setCardSource] = useState(
    () => getSavedCardSource() || { mode: 'local', stationId: '', stationLabel: '', autoListen: false }
  );
  const [owners, setOwners] = useState([]);
  const [busy, setBusy] = useState(false);
  const [readingCard, setReadingCard] = useState(false);
  const [message, setMessage] = useState('');
  const [sourceTag, setSourceTag] = useState('manual');

  // 2-layer duplicate pre-check state (Supabase + HOSxP)
  const [precheckState, setPrecheckState] = useState('idle'); // idle | checking | not_found | existing_web | found_hosxp | warn
  const [precheckNote, setPrecheckNote] = useState('');
  const [existingWeb, setExistingWeb] = useState(null);
  const [hosxpMatch, setHosxpMatch] = useState(null); // { requestId, candidate, suggestedVhv }
  const [similarHouses, setSimilarHouses] = useState([]);

  const lock = useRef(false);
  const mountedRef = useRef(true);
  const pollTimerRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    supabase
      .from('vhv_data')
      .select('name,moo')
      .limit(1000)
      .then(({ data, error }) => {
        if (!mountedRef.current) return;
        if (error) setMessage('โหลดรายชื่อ อสม. ไม่สำเร็จ');
        else setOwners(data || []);
      });
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, []);

  const stopPoll = () => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const change = (key, value) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === 'moo') next.vhv = '';
      if (key === 'cid') {
        const clean = cleanCidDigits(value).slice(0, 13);
        next.cid = clean;
      }
      if (key === 'title') {
        const inferred = inferSexFromTitle(value);
        if (inferred) next.sex = inferred;
      }
      if (key === 'birth_date' || key === 'residencyType') {
        const age = calculateAge(next.birth_date);
        const ageNum = typeof age === 'number' ? age : null;
        next.pttype = inferDefaultPttype(ageNum, next.residencyType);
        next.occupation = inferDefaultOccupation(ageNum);
      }
      return next;
    });
    if (key === 'cid') {
      setPrecheckState('idle');
      setPrecheckNote('');
      setExistingWeb(null);
      setHosxpMatch(null);
    }
    if (key === 'house' || key === 'moo') {
      setSimilarHouses([]);
    }
  };

  const runTwoLayerPrecheck = useCallback(
    async (explicitCid) => {
      stopPoll();
      const targetCid = cleanCidDigits(explicitCid ?? form.cid);
      if (!validateCID(targetCid).valid) {
        setPrecheckState('warn');
        setPrecheckNote('กรุณากรอกเลขบัตรประชาชน 13 หลักที่ถูกต้องก่อนตรวจซ้ำ');
        return;
      }

      setPrecheckState('checking');
      setPrecheckNote('กำลังเช็กซ้ำในเว็บ (Supabase) และฐาน HOSxP…');
      setExistingWeb(null);
      setHosxpMatch(null);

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
          setPrecheckState('warn');
          setPrecheckNote(data?.error || 'เช็กซ้ำอัตโนมัติไม่สำเร็จ สามารถบันทึกต่อได้');
          return;
        }
        if (data?.tableReady === false) {
          setPrecheckState('warn');
          setPrecheckNote('ระบบเช็ก HOSxP ยังไม่พร้อมใช้งาน (จะตรวจซ้ำเฉพาะในเว็บตอนบันทึก)');
          return;
        }
        if (data?.alreadyInSupabase && data?.existingPerson) {
          setExistingWeb(data.existingPerson);
          setPrecheckState('existing_web');
          setPrecheckNote('พบรายชื่อนี้ในเว็บ (Supabase) แล้ว — ไม่ควรสร้างซ้ำ');
          return;
        }

        const reqId = data?.requestId;
        if (!reqId) {
          setPrecheckState('warn');
          setPrecheckNote('ไม่ได้รับรหัสคำขอเช็ก HOSxP');
          return;
        }

        const poll = async (round = 1) => {
          if (!mountedRef.current) return;
          try {
            const sr = await fetch(`/api/hosxp-lookup?action=status&id=${encodeURIComponent(reqId)}`, {
              cache: 'no-store',
              credentials: 'same-origin',
              signal: AbortSignal.timeout(10000),
            });
            const sd = await sr.json().catch(() => ({}));
            if (!mountedRef.current) return;
            if (sd?.state === 'found' && sd?.candidate) {
              if (sd.alreadyInSupabase && sd.existingPerson) {
                setExistingWeb(sd.existingPerson);
                setPrecheckState('existing_web');
                setPrecheckNote('พบรายชื่อนี้ในเว็บ (Supabase) แล้ว');
                return;
              }
              setHosxpMatch({
                requestId: reqId,
                candidate: sd.candidate,
                suggestedVhv: sd.suggestedVhv || '',
              });
              setPrecheckState('found_hosxp');
              setPrecheckNote('พบชื่อนี้ในฐาน HOSxP แล้ว! กดดึงข้อมูลแทนการออก HN ซ้ำได้ทันที');
              return;
            }
            if (sd?.state === 'not_found') {
              setPrecheckState('not_found');
              setPrecheckNote('✅ ตรวจแล้ว: ยังไม่มีชื่อทั้งในเว็บและใน HOSxP — กรอกข้อมูลเพิ่มบุคคลใหม่ได้เลย');
              return;
            }
            if (sd?.state === 'failed' || sd?.state === 'expired' || round >= 18) {
              setPrecheckState('warn');
              setPrecheckNote('ไม่ได้รับคำตอบจากเครื่อง LAN ภายในเวลา — ยังสามารถบันทึกเข้าคิวเว็บไว้ก่อนได้');
              return;
            }
            pollTimerRef.current = setTimeout(() => poll(round + 1), 800);
          } catch {
            if (!mountedRef.current) return;
            setPrecheckState('warn');
            setPrecheckNote('เชื่อมต่อเช็กซ้ำกับเครื่อง LAN ไม่สำเร็จ — ยังสามารถบันทึกเข้าเว็บไว้ก่อนได้');
          }
        };
        poll(1);
      } catch {
        if (!mountedRef.current) return;
        setPrecheckState('warn');
        setPrecheckNote('ไม่สามารถเช็กฐาน HOSxP ได้ในขณะนี้');
      }
    },
    [form.cid]
  );

  const applyCard = useCallback(
    async (c, viaLabel) => {
      const clean = cleanCidDigits(c?.cid);
      const birthIso =
        c?.birth_year && c?.birth_month && c?.birth_day
          ? `${Number(c.birth_year) - 543}-${c.birth_month}-${c.birth_day}`
          : '';
      const age = calculateAge(birthIso);
      const ageNum = typeof age === 'number' ? age : null;
      const inferredSex = inferSexFromTitle(c?.title || '');

      setForm((prev) => ({
        ...prev,
        cid: clean || prev.cid,
        title: c?.title || prev.title,
        sex: inferredSex || prev.sex,
        fname: c?.fname || prev.fname,
        lname: c?.lname || prev.lname,
        birth_date: birthIso || prev.birth_date,
        pttype: inferDefaultPttype(ageNum, prev.residencyType),
        occupation: inferDefaultOccupation(ageNum),
      }));
      setSourceTag(viaLabel.includes('จุดอ่านกลาง') ? 'smartcard_remote' : 'smartcard_local');
      setMessage(`อ่านบัตรแล้ว (${viaLabel}) — ระบบกำลังเช็กซ้ำในเว็บและ HOSxP…`);
      if (validateCID(clean).valid) {
        await runTwoLayerPrecheck(clean);
      }
    },
    [runTwoLayerPrecheck]
  );

  const read = async () => {
    if (lock.current || readingCard) return;
    setReadingCard(true);
    setMessage('');
    try {
      const usingRemote = cardSource?.mode === 'remote' && Boolean(cardSource?.stationId);
      const card = await readCardWithSource(cardSource);
      await applyCard(
        card,
        usingRemote ? `จุดอ่านกลาง: ${cardSource.stationLabel || cardSource.stationId}` : 'เครื่องอ่าน PC'
      );
    } catch (err) {
      setMessage(err?.message || 'อ่านบัตรไม่สำเร็จ กรุณาตรวจเครื่องอ่านหรือกรอกข้อมูลเอง');
    } finally {
      setReadingCard(false);
    }
  };

  const pullFromHosxp = async () => {
    if (!hosxpMatch?.requestId || !hosxpMatch?.candidate || lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage('กำลังดึงข้อมูลจาก HOSxP เข้าเว็บและผูก HN…');
    try {
      const cand = hosxpMatch.candidate;
      const res = await fetch('/api/hosxp-lookup', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import',
          requestId: hosxpMatch.requestId,
          residencyType: cand.defaultResidencyType || (cand.inArea ? '1' : '4'),
          moo: cand.moo || '-',
          house: cand.house || '-',
          vhv: hosxpMatch.suggestedVhv || '-',
        }),
        signal: AbortSignal.timeout(20000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok || !data?.person) {
        setMessage(data?.error || 'ดึงข้อมูลจาก HOSxP ไม่สำเร็จ');
        return;
      }
      onRegistered?.(data.person.cid);
    } catch {
      setMessage('ดึงข้อมูลจาก HOSxP ไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const save = async (approveNow = false) => {
    if (lock.current) return;
    if (!validateCID(form.cid).valid) {
      setMessage('เลขบัตรประชาชน 13 หลักไม่ถูกต้อง');
      return;
    }
    const isInArea = form.residencyType === '1' || form.residencyType === '3';
    if (!form.fname.trim() || !form.lname.trim() || !form.birth_date.trim()) {
      setMessage('กรุณากรอกชื่อ นามสกุล และวันเกิดให้ครบถ้วน');
      return;
    }
    if (isInArea && (!form.house.trim() || !form.moo)) {
      setMessage('สำหรับคนในเขต กรุณากรอกบ้านเลขที่และเลือกหมู่บ้าน');
      return;
    }

    lock.current = true;
    setBusy(true);
    setMessage('');
    setSimilarHouses([]);

    try {
      const res = await fetch('/api/hosxp-new-person', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'register',
          cid: form.cid,
          title: form.title,
          sex: form.sex,
          fname: form.fname,
          lname: form.lname,
          birthDate: form.birth_date,
          residencyType: form.residencyType,
          pttype: form.pttype,
          hospmain: form.hospmain,
          occupation: form.occupation,
          house: form.house,
          moo: form.moo,
          vhv: form.vhv || '-',
          allowCreateNewHouse: isInArea && form.allowCreateNewHouse,
          source: sourceTag,
          approveNow,
        }),
        signal: AbortSignal.timeout(20000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        setMessage(data?.error || 'บันทึกไม่สำเร็จ กรุณาตรวจข้อมูลแล้วลองใหม่');
        return;
      }
      if (data.status === 'existing' && data.existingPerson) {
        setExistingWeb(data.existingPerson);
        setPrecheckState('existing_web');
        setMessage('มีทะเบียนเดิมในระบบแล้ว ระบบไม่สร้างซ้ำ');
        return;
      }
      if (Array.isArray(data.similarHouses) && data.similarHouses.length > 0 && data.approvalWarning) {
        setSimilarHouses(data.similarHouses);
        setMessage(`บันทึกเข้าเว็บแล้ว แต่ยังเข้าคิวออก HN ไม่ได้: ${data.approvalWarning}`);
        return;
      }
      onRegistered?.(form.cid);
    } catch {
      setMessage('เชื่อมต่อไม่สำเร็จ ข้อมูลที่กรอกยังอยู่ สามารถลองบันทึกใหม่ได้');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const isInArea = form.residencyType === '1' || form.residencyType === '3';
  const vhvOptions = owners.filter((o) => String(o.moo) === String(form.moo));

  return (
    <ModalShell
      title="เพิ่มบุคคลใหม่ (เตรียมขึ้นทะเบียน HOSxP)"
      icon="fa-user-plus"
      onClose={() => {
        if (!busy && !readingCard) {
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
            disabled={busy || readingCard}
            onClick={() => {
              stopPoll();
              onClose?.();
            }}
          >
            ยกเลิก
          </button>
          <button
            type="button"
            className="btn btn-outline-primary fw-semibold"
            disabled={busy || readingCard || precheckState === 'existing_web' || precheckState === 'found_hosxp'}
            onClick={() => save(false)}
          >
            💾 บันทึกเข้าเว็บ
          </button>
          <button
            type="button"
            className="btn btn-success fw-bold"
            disabled={busy || readingCard || precheckState === 'existing_web' || precheckState === 'found_hosxp'}
            onClick={() => save(true)}
          >
            🚀 บันทึก &amp; ส่งเข้าคิวออก HN
          </button>
        </>
      }
    >
      <div className="mb-2">
        <CardReaderSourceBar
          value={cardSource}
          onChange={setCardSource}
          onAutoCard={(card, meta) =>
            applyCard(card, `จุดอ่านกลาง: ${meta?.stationLabel || cardSource.stationLabel || 'Auto-listen'}`)
          }
          disabled={busy || readingCard}
          compact
        />
        <div className="d-flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-outline-primary btn-sm flex-fill fw-semibold"
            style={{ minHeight: 38 }}
            disabled={busy || readingCard}
            onClick={read}
          >
            {readingCard ? 'กำลังอ่านบัตร…' : '💳 อ่านบัตรประชาชน'}
          </button>
          <button
            type="button"
            className="btn btn-outline-dark btn-sm flex-fill fw-semibold"
            style={{ minHeight: 38 }}
            disabled={busy || readingCard || cleanCidDigits(form.cid).length !== 13 || precheckState === 'checking'}
            onClick={() => runTwoLayerPrecheck()}
          >
            {precheckState === 'checking' ? 'กำลังตรวจซ้ำ…' : '🔎 ตรวจซ้ำในเว็บ & HOSxP'}
          </button>
        </div>
      </div>

      {/* 2-Layer Pre-check Banners */}
      {precheckState === 'checking' && (
        <div className="alert alert-info py-2 px-3 small mb-2 d-flex align-items-center gap-2" role="status">
          <span className="spinner-border spinner-border-sm flex-shrink-0" />
          <span>{precheckNote}</span>
        </div>
      )}
      {precheckState === 'not_found' && (
        <div className="alert alert-success py-2 px-3 small mb-2" role="status">
          {precheckNote}
        </div>
      )}
      {precheckState === 'warn' && precheckNote && (
        <div className="alert alert-warning py-2 px-3 small mb-2" role="status">
          {precheckNote}
        </div>
      )}
      {precheckState === 'existing_web' && existingWeb && (
        <div className="alert alert-success py-2 px-3 small mb-2" role="status">
          <div className="fw-bold mb-1">✅ {precheckNote}</div>
          <div>
            <strong>{existingWeb.name}</strong> • บ้าน {existingWeb.house || '-'} ม.{existingWeb.moo || '-'}
          </div>
          <button
            type="button"
            className="btn btn-sm btn-primary mt-2 fw-semibold"
            onClick={() => onRegistered?.(existingWeb.cid)}
          >
            ใช้รายชื่อเดิมทันที
          </button>
        </div>
      )}
      {precheckState === 'found_hosxp' && hosxpMatch?.candidate && (
        <div className="alert alert-primary py-2 px-3 small mb-2" role="status">
          <div className="fw-bold mb-1">🔎 {precheckNote}</div>
          <div>
            <strong>
              {hosxpMatch.candidate.title}
              {hosxpMatch.candidate.fname} {hosxpMatch.candidate.lname}
            </strong>{' '}
            • HN: <strong>{hosxpMatch.candidate.hn || 'ยังไม่มี HN'}</strong> • บ้าน{' '}
            {hosxpMatch.candidate.house || '-'} ม.{hosxpMatch.candidate.moo || '-'}
          </div>
          <button
            type="button"
            className="btn btn-sm btn-primary mt-2 fw-bold"
            disabled={busy}
            onClick={pullFromHosxp}
          >
            ⬇️ ดึงจาก HOSxP แทนการสร้างใหม่
          </button>
        </div>
      )}

      <fieldset disabled={busy || readingCard} className="row g-2">
        <div className="col-12 col-sm-6">
          <label className="form-label small fw-semibold mb-1" htmlFor="register-cid">
            เลขบัตรประชาชน (13 หลัก)
          </label>
          <input
            id="register-cid"
            className="form-control form-control-sm fw-bold"
            inputMode="numeric"
            maxLength={17}
            placeholder="กรอกหรืออ่านจากบัตร"
            value={form.cid}
            onChange={(e) => change('cid', e.target.value)}
          />
        </div>
        <div className="col-6 col-sm-3">
          <label className="form-label small fw-semibold mb-1" htmlFor="register-title">
            คำนำหน้า
          </label>
          <input
            id="register-title"
            list="hosxp-title-list"
            className="form-control form-control-sm"
            value={form.title}
            onChange={(e) => change('title', e.target.value)}
          />
          <datalist id="hosxp-title-list">
            {HOSXP_TITLE_OPTIONS.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </div>
        <div className="col-6 col-sm-3">
          <label className="form-label small fw-semibold mb-1" htmlFor="register-sex">
            เพศ
          </label>
          <select
            id="register-sex"
            className="form-select form-select-sm"
            value={form.sex}
            onChange={(e) => change('sex', e.target.value)}
          >
            {HOSXP_SEX_OPTIONS.map((s) => (
              <option key={s.code} value={s.code}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        <div className="col-6">
          <label className="form-label small fw-semibold mb-1" htmlFor="register-fname">
            ชื่อ
          </label>
          <input
            id="register-fname"
            className="form-control form-control-sm"
            value={form.fname}
            onChange={(e) => change('fname', e.target.value)}
          />
        </div>
        <div className="col-6">
          <label className="form-label small fw-semibold mb-1" htmlFor="register-lname">
            นามสกุล
          </label>
          <input
            id="register-lname"
            className="form-control form-control-sm"
            value={form.lname}
            onChange={(e) => change('lname', e.target.value)}
          />
        </div>

        <div className="col-12 col-sm-5">
          <label className="form-label small fw-semibold mb-1" htmlFor="register-birth_date">
            วันเกิด (ค.ศ.)
          </label>
          <input
            id="register-birth_date"
            type="date"
            className="form-control form-control-sm"
            value={form.birth_date}
            onChange={(e) => change('birth_date', e.target.value)}
          />
        </div>
        <div className="col-12 col-sm-7">
          <label className="form-label small fw-semibold mb-1" htmlFor="register-residency">
            ประเภทบุคคล (TypeArea)
          </label>
          <select
            id="register-residency"
            className="form-select form-select-sm"
            value={form.residencyType}
            onChange={(e) => change('residencyType', e.target.value)}
          >
            {HOSXP_TYPE_AREA_OPTIONS.map((opt) => (
              <option key={opt.code} value={opt.code}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="col-12 col-sm-6">
          <label className="form-label small fw-semibold mb-1" htmlFor="register-pttype">
            สิทธิการรักษา (pttype)
          </label>
          <select
            id="register-pttype"
            className="form-select form-select-sm"
            value={form.pttype}
            onChange={(e) => change('pttype', e.target.value)}
          >
            {HOSXP_PTTYPE_PRESETS.map((p) => (
              <option key={p.code} value={p.code}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <div className="col-6 col-sm-3">
          <label className="form-label small fw-semibold mb-1" htmlFor="register-hospmain">
            รพ.หลัก (5 หลัก)
          </label>
          <input
            id="register-hospmain"
            inputMode="numeric"
            maxLength={5}
            placeholder="เช่น 10708"
            className="form-control form-control-sm"
            value={form.hospmain}
            onChange={(e) => change('hospmain', e.target.value.replace(/\D/g, '').slice(0, 5))}
          />
        </div>
        <div className="col-6 col-sm-3">
          <label className="form-label small fw-semibold mb-1" htmlFor="register-occupation">
            อาชีพ
          </label>
          <select
            id="register-occupation"
            className="form-select form-select-sm"
            value={form.occupation}
            onChange={(e) => change('occupation', e.target.value)}
          >
            {HOSXP_OCCUPATION_PRESETS.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        {isInArea ? (
          <>
            <div className="col-6 col-sm-4">
              <label className="form-label small fw-semibold mb-1" htmlFor="register-house">
                บ้านเลขที่
              </label>
              <input
                id="register-house"
                className="form-control form-control-sm"
                placeholder="เช่น 334 หรือ 99/1"
                value={form.house}
                onChange={(e) => change('house', e.target.value)}
              />
            </div>
            <div className="col-6 col-sm-3">
              <label className="form-label small fw-semibold mb-1" htmlFor="register-moo">
                หมู่
              </label>
              <select
                id="register-moo"
                className="form-select form-select-sm"
                value={form.moo}
                onChange={(e) => change('moo', e.target.value)}
              >
                <option value="">เลือกหมู่</option>
                {VALID_MOOS.map((m) => (
                  <option key={m} value={m}>
                    หมู่ {m}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-12 col-sm-5">
              <label className="form-label small fw-semibold mb-1" htmlFor="register-vhv">
                อสม. ประจำบ้าน
              </label>
              <select
                id="register-vhv"
                className="form-select form-select-sm"
                value={form.vhv}
                onChange={(e) => change('vhv', e.target.value)}
              >
                <option value="">ไม่ระบุ อสม.</option>
                {vhvOptions.map((o) => (
                  <option key={o.name} value={o.name}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-12">
              <label className="d-flex gap-2 align-items-start small mt-1" style={{ cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  className="form-check-input mt-1"
                  checked={form.allowCreateNewHouse}
                  onChange={(e) => change('allowCreateNewHouse', e.target.checked)}
                />
                <span>
                  ยืนยันว่าเป็น<strong>บ้านปลูกใหม่จริง</strong> (หากยังไม่มีในตาราง <code>house</code> ของ HOSxP ให้อนุญาตสร้างแถวบ้านใหม่ตอนอนุมัติ)
                </span>
              </label>
            </div>
          </>
        ) : (
          <div className="col-12">
            <div className="alert alert-light border py-2 px-3 small mb-0">
              🌐 ประเภท <strong>Walk-in / นอกเขต (TypeArea 4)</strong> จะผูกเข้า <strong>หมู่ 0 นอกเขตบริการ</strong> (`village_id=1`, `house_id=4898`) ใน HOSxP ไม่ต้องสร้างบ้านเลขที่ใหม่
            </div>
          </div>
        )}
      </fieldset>

      {similarHouses.length > 0 && (
        <div className="alert alert-warning py-2 px-3 small mt-2 mb-0">
          <div className="fw-bold mb-1">⚠️ พบบ้านเลขที่ใกล้เคียงในหมู่ {form.moo}:</div>
          <div className="d-flex flex-wrap gap-1">
            {similarHouses.map((sh) => (
              <span key={`${sh.moo}-${sh.house}`} className="badge bg-white text-dark border">
                บ้าน {sh.house} ({sh.memberCount} คน)
              </span>
            ))}
          </div>
        </div>
      )}

      {message && (
        <p role="status" className="small text-primary fw-semibold mt-2 mb-0">
          {message}
        </p>
      )}
      <p className="small text-muted mt-2 mb-0">
        * ตามมาตรฐานขึ้นทะเบียน HOSxP (`PCU-HN` + `ptcardno` + `person` อิงต้นแบบ HN 0027461) รายการที่ส่งเข้าคิวจะไปรอตรวจยืนยันในแท็บ{' '}
        <strong>/hosxp-review#new-person-queue</strong>
      </p>
    </ModalShell>
  );
}
