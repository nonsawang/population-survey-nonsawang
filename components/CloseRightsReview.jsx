'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { closeRightsPrice } from '@/lib/close-rights-prices.mjs';
import AgentCloseReview from './AgentCloseReview';
import CardReaderSourceBar from './CardReaderSourceBar';
import { getSavedCardSource, readCardWithSource } from '@/lib/eform-card.mjs';
import { validateCID } from '@/lib/utils';
import { maskedScreeningCid } from '@/lib/screening-search';
import {
  VERIFICATION_METHODS,
  VERIFICATION_METHOD_LABELS,
  cleanCidDigits,
  extractCidFromScanText,
  verifyMobileLast4AndDob,
  verifyMobileCid13,
  shouldAutoPollReadiness,
} from '@/lib/close-rights-identity.mjs';

const MAX_AUTO_POLL_ROUNDS = 30;

const INTENT_STATE_LABELS = {
  pending: { badge: 'text-bg-info', text: 'อยู่ในคิวรอตัวเชื่อม LAN ส่งปิดสิทธิ์ สปสช.' },
  reserved: { badge: 'text-bg-primary', text: 'กำลังส่งคำขอปิดสิทธิ์ไปยัง สปสช.' },
  confirmed: { badge: 'text-bg-success', text: 'ปิดสิทธิ์ สปสช. สำเร็จ (รอบันทึก Authen ลง HOSxP)' },
  written: { badge: 'text-bg-success', text: 'ปิดสิทธิ์และบันทึก Authen Code ลง HOSxP สำเร็จครบถ้วน' },
  manual_hosxp: { badge: 'text-bg-success', text: 'ปิดสิทธิ์ใน HOSxP แล้ว (Authen Code)' },
  reconcile: { badge: 'text-bg-warning', text: 'รอตรวจสอบผลตอบกลับกับ สปสช. (ห้ามส่งซ้ำ)' },
};

function virusLabel(hbv, hcv) {
  const parts = [];
  if (hbv) parts.push(`HBV: ${hbv === 'positive' ? 'บวก' : 'ลบ'}`);
  if (hcv) parts.push(`HCV: ${hcv === 'positive' ? 'บวก' : 'ลบ'}`);
  return parts.join(' / ');
}

export default function CloseRightsReview({
  person,
  kpi,
  serviceKind = '',
  serviceName,
  date,
  result,
  saved,
  busy,
  preVerifiedCard = null,
  refreshTrigger = 0,
  autoCloseOnVn = false,
  onVerifiedProofChange = null,
}) {
  const price = closeRightsPrice(kpi);
  const [reading, setReading] = useState(false);
  const [readiness, setReadiness] = useState(null);
  const [checking, setChecking] = useState(false);
  const [preparingHosxp, setPreparingHosxp] = useState(false);
  const [matched, setMatched] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [requested, setRequested] = useState(false);
  const [cardSource, setCardSource] = useState(
    () => getSavedCardSource() || { mode: 'local', stationId: '', stationLabel: '', autoListen: false }
  );
  const [cardVerifiedVia, setCardVerifiedVia] = useState('');
  const [verificationProof, setVerificationProof] = useState(null);

  // Mobile identity verification states
  const [verifyMode, setVerifyMode] = useState('card'); // 'card' | 'mobile'
  const [mobileMethod, setMobileMethod] = useState('last4_dob'); // 'last4_dob' | 'cid13'
  const [mobileLast4, setMobileLast4] = useState('');
  const [dobDay, setDobDay] = useState('');
  const [dobMonth, setDobMonth] = useState('');
  const [dobYearBe, setDobYearBe] = useState('');
  const [mobileCid13, setMobileCid13] = useState('');
  const [sawPhysicalCard, setSawPhysicalCard] = useState(false);
  const [scannerSupported, setScannerSupported] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');

  // Smart Auto-poll states
  const [autoPollPaused, setAutoPollPaused] = useState(false);
  const [autoPollRound, setAutoPollRound] = useState(0);

  const readinessLock = useRef(false);
  const submitLock = useRef(false);
  const pending = useRef(false);
  const generation = useRef(0);
  const vnPollTimer = useRef(null);
  const prevVnRef = useRef('');
  const prevAuthenRef = useRef('');
  const videoRef = useRef(null);
  const cameraStreamRef = useRef(null);
  const scanTimerRef = useRef(null);
  const dobMonthRef = useRef(null);
  const dobYearRef = useRef(null);

  const detail = readiness?.statusDetail;
  const intent = detail?.intent;
  const autoPoll = shouldAutoPollReadiness(readiness, kpi);

  const stopCameraScan = useCallback(() => {
    if (scanTimerRef.current) {
      clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (cameraStreamRef.current) {
      try {
        cameraStreamRef.current.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore camera cleanup errors
      }
      cameraStreamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
    setScanning(false);
  }, []);

  useEffect(() => {
    const supported =
      typeof window !== 'undefined' &&
      'BarcodeDetector' in window &&
      Boolean(navigator?.mediaDevices?.getUserMedia);
    setScannerSupported(supported);
  }, []);

  useEffect(() => () => {
    generation.current++;
    if (vnPollTimer.current) clearTimeout(vnPollTimer.current);
    stopCameraScan();
  }, [stopCameraScan]);

  const checkReadiness = useCallback(async () => {
    if (readinessLock.current || pending.current || !person?.personId) return;
    readinessLock.current = true;
    setChecking(true);
    const version = generation.current;
    try {
      const response = await fetch('/api/close-rights/readiness', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personId: person.personId,
          kpi,
          ...(kpi === 'THAI_MED' && serviceKind ? { serviceKind } : {}),
        }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json();
      if (version !== generation.current) return;
      if (!response.ok) {
        setReadiness({ error: data?.error || 'ตรวจความพร้อมไม่สำเร็จ กรุณาตรวจสิทธิ์บัญชีแล้วลองใหม่' });
        return;
      }
      setReadiness(data);
      if (data?.statusDetail?.intent) {
        setRequested(true);
      }
    } catch {
      if (version === generation.current) {
        setReadiness({ error: 'ตรวจความพร้อมไม่สำเร็จ กรุณาตรวจการเข้าสู่ระบบแล้วลองใหม่' });
      }
    } finally {
      readinessLock.current = false;
      if (version === generation.current) setChecking(false);
    }
  }, [person?.personId, kpi, serviceKind]);

  useEffect(() => {
    if (person?.personId && (kpi === 'FOBT' || kpi === 'HEP' || kpi === 'THAI_MED')) {
      checkReadiness();
    }
  }, [person?.personId, kpi, saved, refreshTrigger, checkReadiness]);

  // Carry over smartcard read done when opening the form (no need to read card twice)
  useEffect(() => {
    if (intent || matched || !preVerifiedCard?.cid || !person?.cid) return;
    const preCid = cleanCidDigits(preVerifiedCard.cid);
    const personCid = cleanCidDigits(person.cid);
    if (!/^\d{13}$/.test(preCid) || preCid !== personCid) return;
    setMatched(true);
    setCardVerifiedVia(preVerifiedCard.viaText || 'อ่านบัตรตอนเปิดรายการ');
    setVerificationProof(
      preVerifiedCard.proof || {
        method: VERIFICATION_METHODS.SMARTCARD_LOCAL,
        sawPhysicalCard: true,
      }
    );
    setReviewed(true);
  }, [preVerifiedCard, person?.cid, intent, matched]);

  useEffect(() => {
    if (typeof onVerifiedProofChange === 'function') {
      onVerifiedProofChange(matched ? verificationProof : null);
    }
  }, [matched, verificationProof, onVerifiedProofChange]);

  // Notify when VN or Authen Code arrives during polling
  useEffect(() => {
    const nextVn = String(detail?.vn || '').trim();
    const nextAuthen = String(intent?.authenCode || '').trim();

    if (nextVn && !prevVnRef.current && autoPollRound > 0 && !nextAuthen) {
      setMessage(`✅ ได้รับเลข VN จาก HOSxP แล้ว (VN: ${nextVn}) — พร้อมตรวจสอบและกดยืนยันปิดสิทธิ์`);
    }
    if (nextAuthen && !prevAuthenRef.current && autoPollRound > 0) {
      setMessage(`✅ ปิดสิทธิ์ สปสช. สำเร็จแล้ว! Authen Code: ${nextAuthen}`);
    }

    prevVnRef.current = nextVn;
    prevAuthenRef.current = nextAuthen;
  }, [detail?.vn, intent?.authenCode, autoPollRound]);

  // Smart visibility-aware Auto-poll for VN and Authen Code
  useEffect(() => {
    if (vnPollTimer.current) {
      clearTimeout(vnPollTimer.current);
      vnPollTimer.current = null;
    }
    if (!autoPoll.active || autoPollPaused || autoPollRound >= MAX_AUTO_POLL_ROUNDS) {
      return undefined;
    }

    let cancelled = false;
    const schedule = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      vnPollTimer.current = setTimeout(async () => {
        if (cancelled) return;
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
          return;
        }
        setAutoPollRound((prev) => prev + 1);
        await checkReadiness();
      }, 3000);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (!vnPollTimer.current) schedule();
      } else if (vnPollTimer.current) {
        clearTimeout(vnPollTimer.current);
        vnPollTimer.current = null;
      }
    };

    schedule();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      cancelled = true;
      if (vnPollTimer.current) {
        clearTimeout(vnPollTimer.current);
        vnPollTimer.current = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [autoPoll.active, autoPoll.reason, autoPollPaused, autoPollRound, checkReadiness]);

  function restartAutoPoll() {
    setAutoPollPaused(false);
    setAutoPollRound(0);
    checkReadiness();
  }

  async function quickApproveAndPrepare() {
    if (preparingHosxp || busy) return;
    if (kpi === 'FOBT' && !detail?.historyId) return;
    if (kpi === 'HEP' && (!person?.personId || !detail?.hasTodayHep)) return;
    if (kpi === 'THAI_MED' && (!person?.personId || !detail?.hasTodayService)) return;

    setPreparingHosxp(true);
    setMessage('');
    try {
      if (kpi === 'THAI_MED') {
        const res = await fetch('/api/thai-med', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'approve',
            personId: person.personId,
            screenDate: detail.screenDate || detail.today,
            ...(serviceKind ? { serviceKind } : {}),
          }),
          signal: AbortSignal.timeout(15000),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'อนุมัติบริการแพทย์แผนไทยส่ง LAN ไม่สำเร็จ');
        }
        setMessage('อนุมัติบริการแพทย์แผนไทยส่งเข้าคิวตัวเชื่อม LAN เรียบร้อยแล้ว ระบบกำลังเช็กเลข VN ให้อัตโนมัติทุก 3 วินาที…');
        setAutoPollPaused(false);
        setAutoPollRound(0);
        await checkReadiness();
        return;
      }

      if (kpi === 'HEP') {
        const res = await fetch('/api/hep-screening', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'approve_for_lan',
            personId: person.personId,
          }),
          signal: AbortSignal.timeout(15000),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'อนุมัติส่ง LAN ไม่สำเร็จ');
        }
        setMessage('อนุมัติผล HBV/HCV ส่งเข้าคิวตัวเชื่อม LAN เรียบร้อยแล้ว ระบบกำลังเช็กเลข VN ให้อัตโนมัติทุก 3 วินาที…');
        setAutoPollPaused(false);
        setAutoPollRound(0);
        await checkReadiness();
        return;
      }

      if (!detail.isApproved) {
        const { error: appErr } = await supabase.rpc('screening_review_approve', { p_history: detail.historyId });
        if (appErr) throw new Error(appErr.message || 'อนุมัติผลคัดกรองไม่สำเร็จ');
      }
      if (!detail.isPrepared) {
        const labResult = detail.labResult || (detail.result === 'ปกติ' ? 'Negative' : 'Positive');
        const { error: prepErr } = await supabase.rpc('hosxp_fit_prepare', {
          p_history: detail.historyId,
          p_confirmed_result: labResult,
        });
        if (prepErr) throw new Error(prepErr.message || 'เตรียมรายการส่ง HOSxP ไม่สำเร็จ');
      }
      setMessage('อนุมัติและส่งเข้าคิวตัวเชื่อม LAN เรียบร้อยแล้ว ระบบกำลังเช็กเลข VN ให้อัตโนมัติทุก 3 วินาที…');
      setAutoPollPaused(false);
      setAutoPollRound(0);
      await checkReadiness();
    } catch (err) {
      setMessage(err.message || 'ดำเนินการอนุมัติ/เตรียมรายการไม่สำเร็จ');
    } finally {
      setPreparingHosxp(false);
    }
  }

  async function requestClose({ forceAllowPending = false } = {}) {
    const canSend = readiness?.canRequest === true || readiness?.canPreQueue === true;
    const sendAllowPending = Boolean(forceAllowPending || (readiness?.canPreQueue && !readiness?.canRequest));
    if (submitLock.current || !matched || !reviewed || !saved || busy || !canSend) return;
    submitLock.current = true;
    setSubmitting(true);
    const version = generation.current;
    try {
      const response = await fetch('/api/close-rights/request', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personId: person.personId,
          cardCid: cleanCidDigits(person.cid),
          result,
          kpi,
          ...(kpi === 'THAI_MED' && serviceKind ? { serviceKind } : {}),
          confirm: true,
          ...(sendAllowPending ? { allowPendingVisit: true } : {}),
          verification: verificationProof || {
            method: VERIFICATION_METHODS.SMARTCARD_LOCAL,
            sawPhysicalCard: true,
          },
        }),
        signal: AbortSignal.timeout(20000),
      });
      const data = await response.json();
      if (version !== generation.current) return;
      if (!response.ok) {
        setMessage(data.error || 'รับคำสั่งไม่สำเร็จ');
        return;
      }
      setRequested(true);
      setAutoPollPaused(false);
      setAutoPollRound(0);
      setMessage(data.message || 'รับคำสั่งเข้าคิวปิดสิทธิ์เรียบร้อยแล้ว');
      await checkReadiness();
    } catch {
      if (version === generation.current) {
        setMessage('ยังยืนยันผลรับคำสั่งไม่ได้ กรุณาตรวจสถานะก่อนส่งซ้ำ');
      }
    } finally {
      submitLock.current = false;
      if (version === generation.current) setSubmitting(false);
    }
  }

  async function applyVerifiedCard(card, viaText, proof) {
    if (!validateCID(card?.cid).valid || cleanCidDigits(card.cid) !== cleanCidDigits(person.cid)) {
      setMatched(false);
      setReviewed(false);
      setCardVerifiedVia('');
      setVerificationProof(null);
      setMessage('เลขบัตรไม่ตรงกับรายการที่เลือก กรุณาตรวจผู้รับบริการและเลือกบุคคลใหม่');
      return false;
    }
    setMatched(true);
    setCardVerifiedVia(viaText);
    setVerificationProof(proof);
    setMessage(`เลขบัตรตรงกับผู้รับบริการที่เลือก (${viaText}) กรุณาตรวจวันที่และรายการด้านล่าง`);
    await checkReadiness();
    return true;
  }

  async function handleAutoCard(card, meta) {
    if (pending.current || busy || submitLock.current || requested || intent) return;
    const stationId = meta?.stationId || cardSource.stationId || '';
    const stationLabel = meta?.stationLabel || cardSource.stationLabel || 'Auto-listen';
    await applyVerifiedCard(card, `จุดอ่านกลาง: ${stationLabel}`, {
      method: VERIFICATION_METHODS.SMARTCARD_REMOTE,
      stationId,
      stationLabel,
      sawPhysicalCard: true,
    });
  }

  async function verifyCard() {
    if (pending.current || readinessLock.current || busy || submitLock.current || requested) return;
    stopCameraScan();
    pending.current = true;
    const request = ++generation.current;
    const usingRemote = cardSource?.mode === 'remote' && Boolean(cardSource?.stationId);
    setReading(true);
    setMatched(false);
    setReviewed(false);
    setCardVerifiedVia('');
    setVerificationProof(null);
    setMessage(
      usingRemote
        ? `กำลังส่งคำขอไปยังจุดอ่าน "${cardSource.stationLabel || cardSource.stationId}"…`
        : 'กำลังอ่านบัตร…'
    );
    try {
      const card = await readCardWithSource(cardSource);
      if (request !== generation.current) return;
      const stationLabel = cardSource.stationLabel || cardSource.stationId || '';
      const viaText = usingRemote ? `จุดอ่านกลาง: ${stationLabel}` : 'E-Form / NHSO Agent เครื่องนี้';
      await applyVerifiedCard(card, viaText, {
        method: usingRemote ? VERIFICATION_METHODS.SMARTCARD_REMOTE : VERIFICATION_METHODS.SMARTCARD_LOCAL,
        stationId: usingRemote ? cardSource.stationId : '',
        stationLabel: usingRemote ? stationLabel : '',
        sawPhysicalCard: true,
      });
    } catch (err) {
      if (request === generation.current) {
        setMessage(
          err?.message ||
            (usingRemote
              ? 'อ่านบัตรจากจุดกลางไม่สำเร็จ กรุณาตรวจบัตรและโปรแกรมตัวเชื่อมบน PC แล้วลองใหม่'
              : 'อ่านบัตรไม่สำเร็จ กรุณาตรวจ E-Form / NHSO Agent และเครื่องอ่าน แล้วลองใหม่')
        );
      }
    } finally {
      pending.current = false;
      if (request === generation.current) setReading(false);
    }
  }

  async function startCameraScan() {
    setScanError('');
    if (!scannerSupported) {
      setScanError('เบราว์เซอร์นี้ไม่รองรับสแกนบาร์โค้ดผ่านกล้องโดยตรง กรุณาใช้ Live Text หรือกรอกเลข 13 หลัก');
      return;
    }
    stopCameraScan();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      cameraStreamRef.current = stream;
      setScanning(true);

      let detector;
      try {
        detector = new window.BarcodeDetector({
          formats: ['code_128', 'code_39', 'qr_code', 'pdf417', 'ean_13'],
        });
      } catch {
        detector = new window.BarcodeDetector();
      }

      setTimeout(() => {
        if (videoRef.current && cameraStreamRef.current) {
          videoRef.current.srcObject = cameraStreamRef.current;
          videoRef.current.play?.().catch(() => {});
        }
      }, 60);

      scanTimerRef.current = setInterval(async () => {
        const videoEl = videoRef.current;
        if (!videoEl || videoEl.readyState < 2) return;
        try {
          const codes = await detector.detect(videoEl);
          for (const item of codes || []) {
            const foundCid = extractCidFromScanText(item?.rawValue || '');
            if (foundCid) {
              setMobileCid13(foundCid);
              stopCameraScan();
              setMessage('สแกนเลขบัตรประชาชน 13 หลักสำเร็จ กรุณาติ๊กยืนยันตรวจบัตรตัวจริงและกดปุ่มยืนยัน');
              return;
            }
          }
        } catch {
          // ignore single-frame decode error
        }
      }, 350);
    } catch {
      stopCameraScan();
      setScanError('เปิดกล้องไม่ได้ กรุณาอนุญาตสิทธิ์กล้องในเบราว์เซอร์ หรือพิมพ์/ใช้ Live Text แทน');
    }
  }

  async function handleMobileVerify() {
    if (busy || submitLock.current || requested || intent) return;
    stopCameraScan();
    setMatched(false);
    setReviewed(false);
    setCardVerifiedVia('');
    setVerificationProof(null);

    if (mobileMethod === 'last4_dob') {
      const check = verifyMobileLast4AndDob({
        personCid: person?.cid,
        personBirthDate: person?.birthDate,
        last4: mobileLast4,
        day: dobDay,
        month: dobMonth,
        yearBe: dobYearBe,
        sawPhysicalCard,
      });
      if (!check.ok) {
        setMessage(check.error);
        return;
      }
      const via = VERIFICATION_METHOD_LABELS[VERIFICATION_METHODS.MOBILE_LAST4_DOB];
      setMatched(true);
      setCardVerifiedVia(via);
      setVerificationProof({
        method: VERIFICATION_METHODS.MOBILE_LAST4_DOB,
        last4: check.last4,
        birthDate: check.birthDate,
        sawPhysicalCard: true,
      });
      setMessage(`✅ ยืนยันตัวตนสำเร็จ (${via}) — กรุณาตรวจรายการและติ๊กยืนยันก่อนกดส่ง`);
      await checkReadiness();
      return;
    }

    const check = verifyMobileCid13({
      personCid: person?.cid,
      inputCid: mobileCid13,
      sawPhysicalCard,
    });
    if (!check.ok) {
      setMessage(check.error);
      return;
    }
    const via = VERIFICATION_METHOD_LABELS[VERIFICATION_METHODS.MOBILE_CID13];
    setMatched(true);
    setCardVerifiedVia(via);
    setVerificationProof({
      method: VERIFICATION_METHODS.MOBILE_CID13,
      sawPhysicalCard: true,
    });
    setMessage(`✅ ยืนยันตัวตนสำเร็จ (${via}) — กรุณาตรวจรายการและติ๊กยืนยันก่อนกดส่ง`);
    await checkReadiness();
  }

  const switchVerifyMode = (nextMode) => {
    stopCameraScan();
    setScanError('');
    setVerifyMode(nextMode);
  };

  // For FOBT 1-click mode: once LAN creates VN, automatically submit close-rights request
  useEffect(() => {
    if (
      autoCloseOnVn &&
      kpi === 'FOBT' &&
      matched &&
      reviewed &&
      saved &&
      !busy &&
      !intent &&
      !requested &&
      !submitLock.current &&
      readiness?.canRequest === true
    ) {
      requestClose();
    }
  });

  const intentMeta = intent
    ? intent.awaitingVn && !intent.vn
      ? {
          badge: 'text-bg-primary',
          text: 'ปิดสิทธิ์ล่วงหน้าแล้ว — รอตัวเชื่อม LAN ออก VN และปิดสิทธิ์อัตโนมัติ (~10–20 วิ)',
        }
      : INTENT_STATE_LABELS[intent.state] || { badge: 'text-bg-secondary', text: intent.state }
    : null;
  const isHep = kpi === 'HEP';
  const isThaiMed = kpi === 'THAI_MED';
  const effectiveSatang = isHep
    ? detail?.estimatedAmount
      ? detail.estimatedAmount * 100
      : price?.totalSatang || 0
    : isThaiMed
    ? detail?.estimatedAmount > 0
      ? Math.round(Number(detail.estimatedAmount) * 100)
      : price?.defaultSatang || 0
    : price?.totalSatang || 0;
  const effectiveBahtText = effectiveSatang > 0 ? `${(effectiveSatang / 100).toFixed(2)} บาท` : 'ยังไม่ได้กำหนด';
  const kpiShortLabel = isHep ? 'HBV/HCV' : isThaiMed ? 'แพทย์แผนไทย' : 'FIT';
  const cleanCid13Count = cleanCidDigits(mobileCid13).length;

  if (readiness?.transport === 'agent') {
    return (
      <AgentCloseReview
        key={[person?.personId, kpi, date, result].join(':')}
        {...{ person, kpi, date, result, saved, busy, readiness }}
        onRefresh={checkReadiness}
      />
    );
  }

  return (
    <section className="card border-warning mt-3" aria-label="ตรวจรายการก่อนปิดสิทธิ์">
      <div className="card-body">
        <div className="d-flex flex-wrap gap-2 align-items-center justify-content-between mb-2">
          <h6 className="fw-bold mb-0">ปิดสิทธิ์โดยเจ้าหน้าที่ (สปสช.)</h6>
          {intent ? (
            <span className={`badge ${intentMeta.badge}`}>{intentMeta.text}</span>
          ) : readiness?.canRequest ? (
            <span className="badge text-bg-success">พร้อมส่งเข้าคิวปิดสิทธิ์ (VN: {detail?.vn})</span>
          ) : readiness?.canPreQueue ? (
            <span className="badge text-bg-primary">พร้อมกดปิดสิทธิ์ล่วงหน้า (ไม่ต้องรอ VN)</span>
          ) : (
            <span className="badge text-bg-warning">รอเตรียม Visit / ตรวจความพร้อม</span>
          )}
        </div>
        <p className="small text-muted mb-2">
          ยืนยันตัวตน (อ่านบัตร หรือ โหมดมือถือ) → ตรวจสถานะ VN จาก HOSxP → กดยืนยันเข้าคิวปิดสิทธิ์ด้วยตนเอง
        </p>

        {/* แสดงสถานะคิวปิดสิทธิ์หากเคยส่งคำขอแล้ว */}
        {intent && (
          <div className="alert alert-success small mb-3" role="status">
            <div className="fw-bold mb-1">
              <i className="fa-solid fa-circle-check me-1" />
              สถานะคิวปิดสิทธิ์: {intentMeta.text}
            </div>
            <div>
              {intent.vn ? (
                <>
                  VN: <strong>{intent.vn}</strong>
                </>
              ) : (
                <strong>รอตัวเชื่อม LAN สร้าง VN ใน HOSxP</strong>
              )}
              {intent.totalAmount > 0 && <span> • ยอด {Number(intent.totalAmount).toFixed(2)} บ.</span>}
              {intent.id && (
                <>
                  {' '}
                  • รหัสคำขอ: <code>{intent.id}</code>
                </>
              )}
            </div>
            {intent.authenCode && (
              <div className="mt-1">
                Authen Code: <strong className="text-success">{intent.authenCode}</strong>
                {intent.seq && (
                  <span>
                    {' '}
                    • Seq: <strong>{intent.seq}</strong>
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* แสดงสถานะความพร้อมสำหรับ FIT หรือ HBV/HCV */}
        {detail && (
          <div className="border rounded p-3 mb-3 bg-light small">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <strong>สถานะความพร้อมของผู้รับบริการรายนี้</strong>
              {detail.vn && <span className="badge bg-primary">VN: {detail.vn}</span>}
            </div>

            {isThaiMed ? (
              <>
                <ul className="list-unstyled mb-0">
                  <li className="mb-1">
                    <i
                      className={`fa-solid ${
                        detail.hasTodayService ? 'fa-circle-check text-success' : 'fa-circle-xmark text-danger'
                      } me-2`}
                    />
                    1. บันทึก{serviceKind === 'herbal' ? 'จ่ายยาสมุนไพร' : serviceKind === 'massage' ? 'หัตถการนวด' : 'บริการแพทย์แผนไทย'}วันนี้ ({detail.today}):{' '}
                    <strong>
                      {detail.hasTodayService
                        ? `บันทึกแล้ว (${detail.serviceText || detail.cc || 'พร้อม'})`
                        : 'ยังไม่ได้บันทึกบริการของวันนี้'}
                    </strong>
                  </li>
                  <li className="mb-1">
                    <i
                      className={`fa-solid ${
                        detail.syncStatus === 'failed'
                          ? 'fa-circle-exclamation text-danger'
                          : detail.isApproved
                          ? 'fa-circle-check text-success'
                          : 'fa-clock text-warning'
                      } me-2`}
                    />
                    2. อนุมัติส่ง LAN:{' '}
                    <strong>
                      {detail.syncStatus === 'failed'
                        ? 'นำเข้าไม่สำเร็จ (กดลองส่ง LAN ใหม่ด้านล่าง)'
                        : detail.isApproved
                        ? 'อนุมัติแล้ว'
                        : 'รออนุมัติส่ง LAN'}
                    </strong>
                  </li>
                  <li>
                    <i
                      className={`fa-solid ${
                        detail.syncStatus === 'failed'
                          ? 'fa-circle-xmark text-danger'
                          : detail.isImported
                          ? 'fa-circle-check text-success'
                          : 'fa-clock text-warning'
                      } me-2`}
                    />
                    3. ตัวเชื่อม LAN สร้าง Visit ใน HOSxP:{' '}
                    <strong>
                      {detail.syncStatus === 'failed'
                        ? `นำเข้าไม่สำเร็จ: ${detail.syncError || 'กรุณาตรวจสอบคิวส่ง HOSxP'}`
                        : detail.isImported
                        ? `นำเข้าสำเร็จ (VN: ${detail.vn}${
                            detail.estimatedAmount > 0
                              ? ` • ${Number(detail.estimatedAmount).toFixed(2)} บ.`
                              : ''
                          })`
                        : 'รอตัวเชื่อม LAN นำเข้า HOSxP'}
                    </strong>
                  </li>
                </ul>

                {detail.hasTodayService && !detail.isApproved && (
                  <div className="mt-2 pt-2 border-top">
                    <button
                      type="button"
                      className="btn btn-sm btn-warning fw-bold w-100"
                      disabled={preparingHosxp || busy}
                      onClick={quickApproveAndPrepare}
                    >
                      {preparingHosxp
                        ? 'กำลังอนุมัติส่งเข้าคิว LAN…'
                        : detail.syncStatus === 'failed'
                        ? '⚡ ลองอนุมัติส่งเข้าคิว LAN (HOSxP) อีกครั้ง'
                        : '⚡ อนุมัติผลและส่งเข้าคิวสร้าง VN (HOSxP) ทันที'}
                    </button>
                  </div>
                )}
              </>
            ) : isHep ? (
              <>
                <ul className="list-unstyled mb-0">
                  <li className="mb-1">
                    <i
                      className={`fa-solid ${
                        detail.hasTodayHep ? 'fa-circle-check text-success' : 'fa-circle-xmark text-danger'
                      } me-2`}
                    />
                    1. บันทึกผลแยก HBV / HCV ของวันนี้ ({detail.today}):{' '}
                    <strong>
                      {detail.hasTodayHep
                        ? `บันทึกแล้ว (${virusLabel(detail.hbvResult, detail.hcvResult)})`
                        : 'ยังไม่ได้บันทึกผลแยกของวันนี้'}
                    </strong>
                  </li>
                  <li className="mb-1">
                    <i
                      className={`fa-solid ${
                        detail.isApproved ? 'fa-circle-check text-success' : 'fa-clock text-warning'
                      } me-2`}
                    />
                    2. อนุมัติผลคัดกรองส่ง LAN: <strong>{detail.isApproved ? 'อนุมัติแล้ว' : 'รออนุมัติส่ง LAN'}</strong>
                  </li>
                  <li>
                    <i
                      className={`fa-solid ${
                        detail.isImported ? 'fa-circle-check text-success' : 'fa-clock text-warning'
                      } me-2`}
                    />
                    3. ตัวเชื่อม LAN สร้าง Visit ใน HOSxP:{' '}
                    <strong>
                      {detail.isImported
                        ? `นำเข้าสำเร็จ (VN: ${detail.vn}${
                            detail.writtenViruses?.length ? ` • ${detail.writtenViruses.join('+')}` : ''
                          }${
                            detail.skippedViruses?.length ? ` • ข้ามเดิม: ${detail.skippedViruses.join(',')}` : ''
                          })`
                        : 'รอตัวเชื่อม LAN นำเข้า HOSxP'}
                    </strong>
                  </li>
                </ul>

                {detail.hasTodayHep && !detail.isApproved && (
                  <div className="mt-2 pt-2 border-top">
                    <button
                      type="button"
                      className="btn btn-sm btn-warning fw-bold w-100"
                      disabled={preparingHosxp || busy}
                      onClick={quickApproveAndPrepare}
                    >
                      {preparingHosxp
                        ? 'กำลังอนุมัติส่งเข้าคิว LAN…'
                        : '⚡ อนุมัติผลและส่งเข้าคิวสร้าง VN (HOSxP) ทันที'}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <ul className="list-unstyled mb-0">
                  <li className="mb-1">
                    <i
                      className={`fa-solid ${
                        detail.hasTodayFit ? 'fa-circle-check text-success' : 'fa-circle-xmark text-danger'
                      } me-2`}
                    />
                    1. บันทึกผล FIT ของวันนี้ ({detail.today}):{' '}
                    <strong>{detail.hasTodayFit ? `บันทึกแล้ว (${detail.result})` : 'ยังไม่ได้บันทึกผลของวันนี้'}</strong>
                  </li>
                  <li className="mb-1">
                    <i
                      className={`fa-solid ${
                        detail.isApproved ? 'fa-circle-check text-success' : 'fa-clock text-warning'
                      } me-2`}
                    />
                    2. อนุมัติผลคัดกรอง: <strong>{detail.isApproved ? 'อนุมัติแล้ว' : 'รออนุมัติผล'}</strong>
                  </li>
                  <li className="mb-1">
                    <i
                      className={`fa-solid ${
                        detail.isPrepared ? 'fa-circle-check text-success' : 'fa-clock text-warning'
                      } me-2`}
                    />
                    3. เตรียมรายการส่ง HOSxP:{' '}
                    <strong>{detail.isPrepared ? `เตรียมแล้ว (${detail.labResult})` : 'รอเตรียมรายการ'}</strong>
                  </li>
                  <li>
                    <i
                      className={`fa-solid ${
                        detail.isImported ? 'fa-circle-check text-success' : 'fa-clock text-warning'
                      } me-2`}
                    />
                    4. ตัวเชื่อม LAN สร้าง Visit ใน HOSxP:{' '}
                    <strong>
                      {detail.isImported
                        ? `นำเข้าสำเร็จ (VN: ${detail.vn}${
                            detail.labOrderNumber ? ` • ใบแล็บ ${detail.labOrderNumber}` : ''
                          })`
                        : 'รอตัวเชื่อม LAN นำเข้า HOSxP'}
                    </strong>
                  </li>
                </ul>

                {detail.hasTodayFit && (!detail.isApproved || !detail.isPrepared) && (
                  <div className="mt-2 pt-2 border-top">
                    <button
                      type="button"
                      className="btn btn-sm btn-warning fw-bold w-100"
                      disabled={preparingHosxp || busy}
                      onClick={quickApproveAndPrepare}
                    >
                      {preparingHosxp
                        ? 'กำลังอนุมัติและส่งเข้าคิว HOSxP…'
                        : '⚡ อนุมัติผลและส่งเข้าคิวสร้าง VN (HOSxP) ทันที'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Smart Auto-poll Status Box */}
        {autoPoll.active && (
          <div
            className="alert alert-info py-2 px-3 small d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3"
            role="status"
          >
            <div>
              {!autoPollPaused && autoPollRound < MAX_AUTO_POLL_ROUNDS ? (
                <>
                  <span className="spinner-border spinner-border-sm me-2" />
                  {autoPoll.reason === 'intent'
                    ? `กำลังติดตามผลปิดสิทธิ์ / Authen Code อัตโนมัติ (รอบที่ ${autoPollRound + 1}/${MAX_AUTO_POLL_ROUNDS})`
                    : `กำลังรอเลข VN จาก HOSxP อัตโนมัติ (รอบที่ ${autoPollRound + 1}/${MAX_AUTO_POLL_ROUNDS} • ตรวจทุก 3 วิ)`}
                </>
              ) : (
                <span>หยุดรออัตโนมัติแล้ว ({autoPollRound}/{MAX_AUTO_POLL_ROUNDS} รอบ)</span>
              )}
            </div>
            <div className="d-flex gap-1">
              {!autoPollPaused && autoPollRound < MAX_AUTO_POLL_ROUNDS ? (
                <>
                  <button
                    type="button"
                    className="btn btn-sm btn-light border py-0 px-2"
                    style={{ minHeight: 30 }}
                    disabled={checking || busy}
                    onClick={checkReadiness}
                  >
                    ตรวจทันที
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary py-0 px-2"
                    style={{ minHeight: 30 }}
                    onClick={() => setAutoPollPaused(true)}
                  >
                    หยุดรอ
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm btn-primary py-0 px-2"
                  style={{ minHeight: 30 }}
                  disabled={checking || busy}
                  onClick={restartAutoPoll}
                >
                  เริ่มรออัตโนมัติอีกครั้ง
                </button>
              )}
            </div>
          </div>
        )}

        {/* Step 1: Identity Verification (Card Reader OR Mobile Verification) */}
        {!intent && (
          <div className="mb-2">
            <div className="btn-group w-100 mb-2" role="group" aria-label="เลือกวิธียืนยันตัวตน">
              <button
                type="button"
                className={`btn btn-sm fw-semibold ${verifyMode === 'card' ? 'btn-primary' : 'btn-outline-primary'}`}
                style={{ minHeight: 40 }}
                disabled={reading || busy}
                onClick={() => switchVerifyMode('card')}
              >
                💳 อ่านบัตร (PC / จุดกลาง)
              </button>
              <button
                type="button"
                className={`btn btn-sm fw-semibold ${verifyMode === 'mobile' ? 'btn-primary' : 'btn-outline-primary'}`}
                style={{ minHeight: 40 }}
                disabled={reading || busy}
                onClick={() => switchVerifyMode('mobile')}
              >
                📱 ยืนยันบนมือถือ (ไม่มีเครื่องอ่าน)
              </button>
            </div>

            {verifyMode === 'card' ? (
              <>
                <CardReaderSourceBar
                  value={cardSource}
                  onChange={setCardSource}
                  onAutoCard={handleAutoCard}
                  disabled={reading || checking || busy || Boolean(intent)}
                  compact
                />
                <button
                  type="button"
                  className="btn btn-outline-primary w-100"
                  style={{ minHeight: 44 }}
                  onClick={verifyCard}
                  disabled={reading || checking || busy || Boolean(intent)}
                >
                  {reading
                    ? cardSource?.mode === 'remote'
                      ? 'กำลังอ่านบัตรจากจุดกลาง…'
                      : 'กำลังอ่านบัตร…'
                    : matched
                    ? `✓ อ่านบัตรและยืนยันตัวตนแล้ว${cardVerifiedVia ? ` (${cardVerifiedVia})` : ''}`
                    : cardSource?.mode === 'remote' && cardSource?.stationId
                    ? `1. อ่านบัตรจากจุดกลาง (${cardSource.stationLabel || cardSource.stationId})`
                    : '1. อ่านบัตรเพื่อตรวจผู้รับบริการ'}
                </button>
              </>
            ) : (
              <div className="border rounded-3 p-3 bg-light">
                <div className="d-flex flex-wrap gap-2 mb-2">
                  <button
                    type="button"
                    className={`btn btn-sm flex-fill ${
                      mobileMethod === 'last4_dob' ? 'btn-dark fw-semibold' : 'btn-outline-secondary bg-white'
                    }`}
                    style={{ minHeight: 38 }}
                    onClick={() => {
                      stopCameraScan();
                      setMobileMethod('last4_dob');
                    }}
                  >
                    4 หลักท้าย + วันเกิด พ.ศ.
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm flex-fill ${
                      mobileMethod === 'cid13' ? 'btn-dark fw-semibold' : 'btn-outline-secondary bg-white'
                    }`}
                    style={{ minHeight: 38 }}
                    onClick={() => setMobileMethod('cid13')}
                  >
                    สแกน / กรอกเลข 13 หลัก
                  </button>
                </div>

                {mobileMethod === 'last4_dob' ? (
                  <>
                    {!person?.birthDate && (
                      <div className="alert alert-warning py-1 px-2 small mb-2">
                        ไม่พบวันเกิดในทะเบียนรายนี้ กรุณาเปลี่ยนไปใช้ปุ่ม <strong>สแกน / กรอกเลข 13 หลัก</strong> ด้านบน
                      </div>
                    )}
                    <div className="mb-2">
                      <label htmlFor="cr-mobile-last4" className="form-label small fw-semibold mb-1">
                        เลขท้ายบัตรประชาชน 4 หลัก
                      </label>
                      <input
                        id="cr-mobile-last4"
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={4}
                        placeholder="เช่น 4108"
                        className="form-control fw-bold"
                        style={{ minHeight: 44, letterSpacing: '0.15em' }}
                        value={mobileLast4}
                        onChange={(e) => setMobileLast4(cleanCidDigits(e.target.value).slice(0, 4))}
                      />
                    </div>
                    <div className="mb-2">
                      <label className="form-label small fw-semibold mb-1">วันเกิดตามบัตรประชาชน (พ.ศ.)</label>
                      <div className="row g-2">
                        <div className="col-3">
                          <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            maxLength={2}
                            placeholder="วัน (DD)"
                            aria-label="วันเกิด"
                            className="form-control text-center"
                            style={{ minHeight: 44 }}
                            value={dobDay}
                            onChange={(e) => {
                              const v = cleanCidDigits(e.target.value).slice(0, 2);
                              setDobDay(v);
                              if (v.length === 2) dobMonthRef.current?.focus();
                            }}
                          />
                        </div>
                        <div className="col-4">
                          <input
                            ref={dobMonthRef}
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            maxLength={2}
                            placeholder="เดือน (MM)"
                            aria-label="เดือนเกิด"
                            className="form-control text-center"
                            style={{ minHeight: 44 }}
                            value={dobMonth}
                            onChange={(e) => {
                              const v = cleanCidDigits(e.target.value).slice(0, 2);
                              setDobMonth(v);
                              if (v.length === 2) dobYearRef.current?.focus();
                            }}
                          />
                        </div>
                        <div className="col-5">
                          <input
                            ref={dobYearRef}
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            maxLength={4}
                            placeholder="ปี พ.ศ. (2536)"
                            aria-label="ปีเกิด พ.ศ."
                            className="form-control text-center"
                            style={{ minHeight: 44 }}
                            value={dobYearBe}
                            onChange={(e) => setDobYearBe(cleanCidDigits(e.target.value).slice(0, 4))}
                          />
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="mb-2">
                    <div className="d-flex justify-content-between align-items-center mb-1">
                      <label htmlFor="cr-mobile-cid13" className="form-label small fw-semibold mb-0">
                        เลขบัตรประชาชน 13 หลัก
                      </label>
                      <span className="badge bg-secondary-subtle text-secondary-emphasis">
                        {cleanCid13Count}/13 หลัก
                      </span>
                    </div>
                    <input
                      id="cr-mobile-cid13"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={17}
                      placeholder="กรอกหรือสแกน 13 หลัก"
                      className="form-control fw-bold mb-2"
                      style={{ minHeight: 44, letterSpacing: '0.08em' }}
                      value={mobileCid13}
                      onChange={(e) => setMobileCid13(cleanCidDigits(e.target.value).slice(0, 13))}
                    />
                    {scannerSupported && (
                      <div className="mb-2">
                        {!scanning ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-primary w-100 fw-semibold"
                            style={{ minHeight: 38 }}
                            onClick={startCameraScan}
                          >
                            📷 สแกนบาร์โค้ดจากกล้อง
                          </button>
                        ) : (
                          <div className="border rounded p-2 bg-dark text-center">
                            <video
                              ref={videoRef}
                              playsInline
                              muted
                              autoPlay
                              className="w-100 rounded mb-2"
                              style={{ maxHeight: 200, objectFit: 'cover' }}
                            />
                            <button
                              type="button"
                              className="btn btn-sm btn-light w-100"
                              onClick={stopCameraScan}
                            >
                              ปิดกล้อง
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    {scanError && <div className="small text-danger mb-1">{scanError}</div>}
                    <div className="small text-muted">
                      💡 บน iPhone/iPad: แตะในช่องเลขบัตรแล้วเลือก &ldquo;สแกนข้อความ (Live Text)&rdquo; เพื่อใช้กล้องส่องเลข 13 หลักบนบัตรได้ทันที
                    </div>
                  </div>
                )}

                <label className="d-flex gap-2 align-items-start small my-2" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    className="form-check-input mt-1"
                    checked={sawPhysicalCard}
                    onChange={(e) => setSawPhysicalCard(e.target.checked)}
                  />
                  <span>
                    ข้าพเจ้าตรวจสอบบัตรประชาชนตัวจริงต่อหน้าผู้รับบริการแล้ว{' '}
                    <span className="text-muted">(ระบบจะบันทึก Audit Log)</span>
                  </span>
                </label>

                <button
                  type="button"
                  className={`btn w-100 fw-bold ${matched ? 'btn-success' : 'btn-outline-primary'}`}
                  style={{ minHeight: 44 }}
                  disabled={busy || checking}
                  onClick={handleMobileVerify}
                >
                  {matched
                    ? `✓ ยืนยันตัวตนบนมือถือแล้ว${cardVerifiedVia ? ` (${cardVerifiedVia})` : ''}`
                    : '✓ 1. ยืนยันตัวตนบนมือถือ'}
                </button>
              </div>
            )}
          </div>
        )}

        {message && (
          <p role="status" aria-live="polite" className="small mt-2 text-primary fw-semibold">
            {message}
          </p>
        )}

        {matched && (
          <>
            <h6 className="fw-bold mt-2">2. ตรวจรายการคัดกรองที่เลือก</h6>
            <dl className="row small mb-2">
              <dt className="col-4">ผู้รับบริการ</dt>
              <dd className="col-8">{person.name}</dd>
              <dt className="col-4">เลขบัตร</dt>
              <dd className="col-8">{maskedScreeningCid(person.cid)}</dd>
              <dt className="col-4">การยืนยันตัวตน</dt>
              <dd className="col-8 fw-semibold text-success">{cardVerifiedVia || 'ยืนยันแล้ว'}</dd>
              <dt className="col-4">บริการ</dt>
              <dd className="col-8">{serviceName}</dd>
              <dt className="col-4">วันที่คัดกรอง</dt>
              <dd className="col-8">{date || 'ยังไม่ระบุ'}</dd>
              <dt className="col-4">ผลคัดกรอง</dt>
              <dd className="col-8">
                {isHep ? virusLabel(detail?.hbvResult, detail?.hcvResult) || result || 'ยังไม่ระบุ' : result || 'ยังไม่ระบุ'}
                {!saved && ' (ยังไม่ได้บันทึกการเปลี่ยนแปลง)'}
              </dd>
              {detail?.vn && (
                <>
                  <dt className="col-4">เลข Visit (VN)</dt>
                  <dd className="col-8 fw-bold text-success">{detail.vn}</dd>
                </>
              )}
            </dl>
            <div className="border rounded p-3 mb-3 bg-light">
              <h6 className="fw-bold">ค่าบริการที่ต้องตรวจสอบ</h6>
              <dl className="row small mb-0">
                <dt className="col-7">ค่าบริการรวมต่อคน</dt>
                <dd className="col-5 text-end fw-bold">{effectiveBahtText}</dd>
                <dt className="col-7">{isThaiMed ? 'ยอดที่เบิกได้ตามสิทธิ' : 'ยอดที่เบิกได้ (PP)'}</dt>
                <dd className="col-5 text-end">{effectiveSatang > 0 ? effectiveBahtText : 'รอตรวจสิทธิ'}</dd>
                <dt className="col-7">ยอดที่ผู้ป่วยต้องชำระ</dt>
                <dd className="col-5 text-end">0.00 บาท</dd>
              </dl>
              <p className="small text-muted mb-0">
                {isThaiMed
                  ? `รหัสบริการ PG0060001 (${effectiveBahtText}) ตัวเชื่อม LAN จะตรวจสอบสิทธิจริงใน HOSxP (ovst.pttype) และยอดรวมหัตถการ+ยาสมุนไพรก่อนยิง API สปสช.`
                  : isHep
                  ? `รหัสบริการ PG0060001 (${effectiveBahtText}${
                      detail?.writtenViruses?.length ? ` สำหรับ ${detail.writtenViruses.join(' + ')}` : ''
                    }) ตัวเชื่อม LAN จะตรวจสอบยอดจริงใน HOSxP ก่อนยิง API สปสช.`
                  : price
                  ? 'รหัสบริการ PG0060001 (60.00 บาท) ตัวเชื่อม LAN จะตรวจสอบรายการค่าใช้จ่ายและสิทธิจริงใน HOSxP ก่อนยิง API สปสช.'
                  : 'ต้องตรวจรายการค่าใช้จ่ายใน HOSxP ก่อนปิดสิทธิ์'}
              </p>
            </div>
            <label className="d-flex gap-2 align-items-start mb-3">
              <input
                type="checkbox"
                className="form-check-input"
                checked={reviewed}
                disabled={!saved || busy || Boolean(intent)}
                onChange={(e) => setReviewed(e.target.checked)}
              />
              <span>ตรวจผู้รับบริการและข้อมูลคัดกรองข้างต้นแล้ว</span>
            </label>
          </>
        )}

        <button
          type="button"
          className="btn btn-outline-secondary w-100 mb-2"
          disabled={checking || reading || busy}
          onClick={restartAutoPoll}
        >
          {checking ? 'กำลังตรวจความพร้อม…' : 'รีเฟรชสถานะความพร้อม / เลข VN'}
        </button>

        {readiness?.error && (
          <div className="alert alert-danger small" role="alert">
            {readiness.error}
          </div>
        )}

        {readiness && !readiness.error && readiness.blockers?.length > 0 && !intent && (
          <div className="alert alert-warning small" role="status">
            <strong>ขั้นตอนที่ต้องทำก่อนกดยืนยันปิดสิทธิ์:</strong>
            <ul className="mb-0 mt-1">
              {readiness.blockers.map((item) => (
                <li key={item.code}>{item.message}</li>
              ))}
            </ul>
          </div>
        )}

        <button
          type="button"
          className={`btn w-100 ${readiness?.canPreQueue && !readiness?.canRequest ? 'btn-success fw-bold' : 'btn-primary'}`}
          style={{ minHeight: 44 }}
          onClick={() => requestClose()}
          disabled={
            submitting ||
            requested ||
            Boolean(intent) ||
            !matched ||
            !reviewed ||
            !saved ||
            busy ||
            (readiness?.canRequest !== true && readiness?.canPreQueue !== true)
          }
          aria-describedby="close-rights-disabled-reason"
        >
          {submitting
            ? 'กำลังรับคำยืนยัน…'
            : intent || requested
            ? `✓ ส่งเข้าคิวปิดสิทธิ์ ${kpiShortLabel} แล้ว`
            : readiness?.canPreQueue && !readiness?.canRequest
            ? `⚡ 3. ยืนยันปิดสิทธิ์ล่วงหน้า ${kpiShortLabel} (ปิดทันทีที่ได้ VN)`
            : `3. ยืนยันเข้าคิวปิดสิทธิ์ ${kpiShortLabel}`}
        </button>
        <p id="close-rights-disabled-reason" className="small text-muted mt-2 mb-0">
          {intent
            ? intent.vn
              ? `รายการนี้อยู่ในระบบปิดสิทธิ์แล้ว (VN: ${intent.vn})`
              : 'ส่งคำสั่งปิดสิทธิ์ล่วงหน้าแล้ว — ตัวเชื่อม LAN จะออก VN และปิดสิทธิ์อัตโนมัติในรอบเดียว'
            : readiness?.canPreQueue && !readiness?.canRequest
            ? 'ไม่ต้องรอเลข VN — กดยืนยันล่วงหน้าได้ทันที ตัวเชื่อม LAN จะออก VN แล้วปิดสิทธิ์ สปสช. ต่อให้ในรอบเดียวกัน'
            : readiness?.canRequest
            ? 'พร้อมส่งเข้าคิวปิดสิทธิ์ — กรุณายืนยันตัวตนและติ๊กยืนยันด้านบนเพื่อกดปุ่มที่ 3'
            : 'เมื่อบันทึกผลของวันนี้ อนุมัติผล และตัวเชื่อม LAN สร้าง VN ใน HOSxP แล้ว ปุ่มยืนยันปิดสิทธิ์จะเปิดให้กดทันที'}
        </p>
      </div>
    </section>
  );
}
