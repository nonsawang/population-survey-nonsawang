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
import {
  deriveCloseRightsUiState,
  playCloseNotificationTone,
} from '@/lib/close-rights-ui-state.mjs';

const MAX_AUTO_POLL_ROUNDS = 30;
const SOUND_PREF_KEY = 'close_rights_sound_enabled_v1';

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
  onNextPerson = null,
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

  // Smart Auto-poll & UX states
  const [autoPollPaused, setAutoPollPaused] = useState(false);
  const [autoPollRound, setAutoPollRound] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [identityExpanded, setIdentityExpanded] = useState(false);
  const [toastDismissed, setToastDismissed] = useState(false);
  const [copiedAuthen, setCopiedAuthen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const notifiedKeyRef = useRef('');

  useEffect(() => {
    try {
      const savedPref = window.localStorage.getItem(SOUND_PREF_KEY);
      if (savedPref === '0') setSoundEnabled(false);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SOUND_PREF_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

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
  const ui = deriveCloseRightsUiState({
    kpi,
    serviceKind,
    readiness,
    detail,
    intent,
    matched,
    elapsedSec,
  });

  // Reset transient toast/timer state when switching person
  useEffect(() => {
    setElapsedSec(0);
    setToastDismissed(false);
    setIdentityExpanded(false);
    setCopiedAuthen(false);
    notifiedKeyRef.current = '';
  }, [person?.personId, kpi, serviceKind]);

  // Live elapsed timer while LAN is working
  useEffect(() => {
    if (ui.phase !== 'working') {
      setElapsedSec(0);
      return undefined;
    }
    const timer = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [ui.phase]);

  // Chime / vibration notification when transitioning into done or error
  useEffect(() => {
    if (ui.phase === 'done') {
      const k = `done:${intent?.authenCode || intent?.vn || person?.personId || ''}`;
      if (notifiedKeyRef.current !== k) {
        notifiedKeyRef.current = k;
        setToastDismissed(false);
        if (soundEnabled) playCloseNotificationTone('success');
      }
    } else if (ui.phase === 'error') {
      const k = `err:${readiness?.error || detail?.syncError || intent?.state || ''}`;
      if (notifiedKeyRef.current !== k) {
        notifiedKeyRef.current = k;
        setToastDismissed(false);
        if (soundEnabled) playCloseNotificationTone('error');
      }
    }
  }, [ui.phase, intent?.authenCode, intent?.vn, intent?.state, readiness?.error, detail?.syncError, person?.personId, soundEnabled]);

  const copyAuthenCode = async () => {
    const code = String(intent?.authenCode || '').trim();
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopiedAuthen(true);
      setTimeout(() => setCopiedAuthen(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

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

  const cardBorderColor =
    ui.phase === 'done'
      ? '#16a34a'
      : ui.phase === 'error'
      ? '#dc2626'
      : ui.phase === 'working'
      ? ui.slowWarning
        ? '#d97706'
        : '#0284c7'
      : ui.phase === 'verify'
      ? '#f59e0b'
      : '#cbd5e1';

  const bannerCls =
    ui.phase === 'done'
      ? 'alert-success'
      : ui.phase === 'error'
      ? 'alert-danger'
      : ui.phase === 'working'
      ? ui.slowWarning
        ? 'alert-warning'
        : 'alert-info'
      : ui.phase === 'verify'
      ? 'alert-warning'
      : 'bg-light border text-secondary-emphasis';

  const nonDuplicateBlockers = (readiness?.blockers || []).filter(
    (b) =>
      ![
        'CURRENT_DAY_FIT_REQUIRED',
        'FIT_APPROVAL_REQUIRED',
        'FIT_PREPARATION_REQUIRED',
        'FIT_VISIT_REQUIRED',
        'CURRENT_DAY_HEP_REQUIRED',
        'HEP_APPROVAL_REQUIRED',
        'HEP_VISIT_REQUIRED',
        'CURRENT_DAY_THAI_MED_REQUIRED',
        'THAI_MED_APPROVAL_REQUIRED',
        'THAI_MED_VISIT_REQUIRED',
        'THAI_MED_IMPORT_FAILED',
      ].includes(b.code)
  );

  const showFloatingToast =
    !toastDismissed &&
    (ui.phase === 'working' || ui.phase === 'done' || (ui.phase === 'error' && Boolean(detail?.syncError || intent?.state === 'reconcile')));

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
    <>
      {/* Live Floating Status Toast (Set 2) */}
      {showFloatingToast && (
        <div
          className="position-fixed start-50 translate-middle-x px-2"
          style={{ top: 64, zIndex: 1050, width: 'max-content', maxWidth: '94vw' }}
          role="status"
          aria-live="polite"
        >
          <div
            className={`shadow-lg rounded-pill d-flex align-items-center gap-2 px-3 py-2 small fw-bold ${
              ui.phase === 'done'
                ? 'bg-success text-white'
                : ui.phase === 'error'
                ? 'bg-danger text-white'
                : ui.slowWarning
                ? 'bg-warning text-dark'
                : 'bg-dark text-white'
            }`}
          >
            {ui.phase === 'working' && <span className="spinner-border spinner-border-sm flex-shrink-0" />}
            <span>
              {ui.phase === 'done'
                ? `🎉 ปิดสิทธิ์สำเร็จ!${intent?.authenCode ? ` ${intent.authenCode}` : ''}`
                : ui.phase === 'error'
                ? `⚠️ ${intent?.state === 'reconcile' ? 'รอตรวจผล สปสช.' : 'นำเข้า HOSxP ไม่สำเร็จ'}`
                : intent?.vn
                ? `กำลังปิดสิทธิ์ สปสช. (${elapsedSec} วิ)`
                : `กำลังออก VN${intent?.awaitingVn ? ' + ปิดสิทธิ์' : ''} (${elapsedSec} วิ)`}
            </span>
            {ui.phase === 'working' && (
              <button
                type="button"
                className="btn btn-sm btn-light rounded-pill py-0 px-2 fw-bold"
                style={{ fontSize: '.72rem' }}
                disabled={checking}
                onClick={checkReadiness}
              >
                ตรวจทันที
              </button>
            )}
            {ui.phase === 'done' && intent?.authenCode && (
              <button
                type="button"
                className="btn btn-sm btn-light text-success rounded-pill py-0 px-2 fw-bold"
                style={{ fontSize: '.72rem' }}
                onClick={copyAuthenCode}
              >
                {copiedAuthen ? 'คัดลอกแล้ว ✓' : 'คัดลอก'}
              </button>
            )}
            {ui.phase === 'done' && onNextPerson && (
              <button
                type="button"
                className="btn btn-sm btn-warning text-dark rounded-pill py-0 px-2 fw-bold"
                style={{ fontSize: '.72rem' }}
                onClick={onNextPerson}
              >
                คนถัดไป →
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm py-0 px-1 text-reset border-0 bg-transparent"
              aria-label="ปิดการแจ้งเตือน"
              onClick={() => setToastDismissed(true)}
            >
              ×
            </button>
          </div>
        </div>
      )}

      <section
        className="card mt-3 shadow-sm"
        style={{ borderRadius: 16, border: `1.5px solid ${cardBorderColor}` }}
        aria-label="ตรวจรายการก่อนปิดสิทธิ์"
      >
        <div className="card-body p-3">
          {/* Compact Header */}
          <div className="d-flex flex-wrap gap-2 align-items-center justify-content-between mb-2">
            <div className="d-flex align-items-center gap-2 flex-wrap">
              <h6 className="fw-bold mb-0">ปิดสิทธิ์ สปสช.</h6>
              <span className={`badge rounded-pill ${ui.badge.cls}`}>{ui.badge.text}</span>
            </div>
            <div className="d-flex align-items-center gap-1">
              <button
                type="button"
                className="btn btn-sm btn-light border rounded-circle d-inline-flex align-items-center justify-content-center"
                style={{ width: 32, height: 32 }}
                title={soundEnabled ? 'ปิดเสียงแจ้งเตือน' : 'เปิดเสียงแจ้งเตือน'}
                aria-label={soundEnabled ? 'ปิดเสียงแจ้งเตือน' : 'เปิดเสียงแจ้งเตือน'}
                onClick={toggleSound}
              >
                {soundEnabled ? '🔔' : '🔕'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-light border rounded-circle d-inline-flex align-items-center justify-content-center"
                style={{ width: 32, height: 32 }}
                title="รีเฟรชสถานะความพร้อม / เลข VN"
                aria-label="รีเฟรชสถานะความพร้อม / เลข VN"
                disabled={checking || reading || busy}
                onClick={restartAutoPoll}
              >
                <i className={`fa-solid fa-rotate ${checking ? 'fa-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* 4-Step Horizontal Stepper (Set 1) */}
          <div
            className="d-grid gap-1 mb-2"
            style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}
            role="list"
            aria-label="ขั้นตอนการปิดสิทธิ์"
          >
            {ui.steps.map((st, idx) => {
              const circleStyle =
                st.state === 'done'
                  ? { background: '#16a34a', color: '#fff', borderColor: '#16a34a' }
                  : st.state === 'error'
                  ? { background: '#dc2626', color: '#fff', borderColor: '#dc2626' }
                  : st.state === 'working'
                  ? { background: '#0284c7', color: '#fff', borderColor: '#0284c7' }
                  : st.state === 'active'
                  ? { background: '#fff', color: '#0f172a', borderColor: '#0284c7' }
                  : { background: '#f1f5f9', color: '#64748b', borderColor: '#cbd5e1' };
              return (
                <div
                  key={st.key}
                  role="listitem"
                  className="text-center p-1 rounded-3 position-relative"
                  style={{ background: st.state === 'working' ? '#f0f9ff' : 'transparent' }}
                >
                  <div
                    className="mx-auto d-flex align-items-center justify-content-center rounded-circle fw-bold mb-1"
                    style={{ width: 26, height: 26, fontSize: '.75rem', border: '2px solid', ...circleStyle }}
                  >
                    {st.state === 'done' ? (
                      '✓'
                    ) : st.state === 'error' ? (
                      '!'
                    ) : st.state === 'working' ? (
                      <span className="spinner-border spinner-border-sm" style={{ width: 12, height: 12, borderWidth: 2 }} />
                    ) : (
                      st.num
                    )}
                  </div>
                  <div
                    className={`fw-semibold text-truncate ${st.state === 'pending' ? 'text-muted' : 'text-dark'}`}
                    style={{ fontSize: '.72rem', lineHeight: 1.15 }}
                  >
                    {st.label}
                  </div>
                  {st.sub && (
                    <div
                      className={`text-truncate ${st.state === 'error' ? 'text-danger' : 'text-muted'}`}
                      style={{ fontSize: '.64rem', lineHeight: 1.15 }}
                    >
                      {st.sub}
                    </div>
                  )}
                  {idx < 3 && (
                    <span
                      aria-hidden="true"
                      className="position-absolute top-0 end-0 translate-middle-y text-muted"
                      style={{ marginTop: 18, marginRight: -5, fontSize: '.65rem' }}
                    >
                      ›
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Success Hero Card (Set 3) */}
          {ui.phase === 'done' ? (
            <div className="p-3 rounded-3 mb-2" style={{ background: '#f0fdf4', border: '1.5px solid #86efac' }}>
              <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
                <div>
                  <div className="small fw-bold text-success mb-1">🎉 ปิดสิทธิ์ สปสช. สำเร็จครบถ้วน</div>
                  {intent?.authenCode && (
                    <div className="h5 fw-bold mb-1 text-dark" style={{ letterSpacing: '0.03em' }}>
                      {intent.authenCode}
                    </div>
                  )}
                  <div className="small text-muted">
                    VN: <strong>{intent?.vn || detail?.vn || '-'}</strong>
                    {intent?.seq && <> • Seq: <strong>{intent.seq}</strong></>}
                    {intent?.totalAmount > 0 && <> • {Number(intent.totalAmount).toFixed(2)} บ.</>}
                  </div>
                </div>
                <div className="d-flex gap-2 flex-wrap">
                  {intent?.authenCode && (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-success rounded-pill fw-bold px-3"
                      onClick={copyAuthenCode}
                    >
                      {copiedAuthen ? '✓ คัดลอกแล้ว' : '📋 คัดลอก Authen'}
                    </button>
                  )}
                  {onNextPerson && (
                    <button
                      type="button"
                      className="btn btn-sm btn-success rounded-pill fw-bold px-3"
                      onClick={onNextPerson}
                    >
                      รับคนถัดไป →
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            /* Single-line Next-Action Strip (Set 1 + Set 3) */
            <div
              className={`alert ${bannerCls} py-2 px-3 small d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2`}
              style={{ borderRadius: 12 }}
              role="status"
            >
              <div className="fw-semibold">
                {ui.phase === 'working' && (
                  <span className="spinner-border spinner-border-sm me-2" />
                )}
                {ui.nextAction}
              </div>
              <div className="d-flex gap-1 flex-wrap">
                {ui.isRecorded && !ui.isApproved && (
                  <button
                    type="button"
                    className={`btn btn-sm fw-bold rounded-pill px-3 ${ui.phase === 'error' ? 'btn-danger' : 'btn-warning'}`}
                    disabled={preparingHosxp || busy}
                    onClick={quickApproveAndPrepare}
                  >
                    {preparingHosxp
                      ? 'กำลังส่ง LAN…'
                      : detail?.syncStatus === 'failed'
                      ? '⚡ ลองส่ง LAN ใหม่'
                      : '⚡ อนุมัติส่ง LAN'}
                  </button>
                )}
                {kpi === 'FOBT' && ui.isRecorded && ui.isApproved && !ui.isPrepared && (
                  <button
                    type="button"
                    className="btn btn-sm btn-warning fw-bold rounded-pill px-3"
                    disabled={preparingHosxp || busy}
                    onClick={quickApproveAndPrepare}
                  >
                    {preparingHosxp ? 'กำลังเตรียม…' : '⚡ เตรียมส่ง HOSxP'}
                  </button>
                )}
                {autoPoll.active && !autoPollPaused && autoPollRound < MAX_AUTO_POLL_ROUNDS && (
                  <>
                    <button
                      type="button"
                      className="btn btn-sm btn-light border rounded-pill py-0 px-2"
                      style={{ minHeight: 28 }}
                      disabled={checking || busy}
                      onClick={checkReadiness}
                    >
                      ตรวจทันที
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary rounded-pill py-0 px-2"
                      style={{ minHeight: 28 }}
                      onClick={() => setAutoPollPaused(true)}
                    >
                      หยุดรอ
                    </button>
                  </>
                )}
                {autoPoll.active && (autoPollPaused || autoPollRound >= MAX_AUTO_POLL_ROUNDS) && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary rounded-pill py-0 px-2"
                    style={{ minHeight: 28 }}
                    disabled={checking || busy}
                    onClick={restartAutoPoll}
                  >
                    เริ่มรอใหม่
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Collapsible Step 1: Identity Verification (Card Reader OR Mobile Verification) */}
          {!intent && ui.shouldCollapseIdentity && !identityExpanded ? (
            <div className="mb-2">
              {matched ? (
                <div
                  className="d-flex flex-wrap justify-content-between align-items-center gap-2 px-3 py-2 rounded-3 small"
                  style={{ background: '#f0fdf4', border: '1px solid #bbf7d0' }}
                >
                  <span className="fw-semibold text-success">
                    ✅ ยืนยันตัวตนแล้ว ({cardVerifiedVia || 'อ่านบัตรแล้ว'})
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-link p-0 text-decoration-none fw-semibold"
                    onClick={() => setIdentityExpanded(true)}
                  >
                    เปลี่ยนวิธี
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary w-100 rounded-pill py-2"
                  onClick={() => setIdentityExpanded(true)}
                >
                  🪪 ยืนยันตัวตนล่วงหน้า (อ่านบัตร / โหมดมือถือ)
                </button>
              )}
            </div>
          ) : null}

          {!intent && (!ui.shouldCollapseIdentity || identityExpanded) && (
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

        {matched && !intent && (
          <>
            <div className="border rounded-3 p-2 px-3 mb-2 bg-light small">
              <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
                <div>
                  <strong>{person.name}</strong> • {maskedScreeningCid(person.cid)}
                  {detail?.vn && <span className="badge bg-primary ms-1">VN: {detail.vn}</span>}
                </div>
                <div className="fw-bold text-success">{effectiveBahtText}</div>
              </div>
              <div className="text-muted mt-1" style={{ fontSize: '.74rem' }}>
                {isThaiMed
                  ? `PG0060001 • ตรวจสอบสิทธิจริงใน HOSxP (ovst.pttype) และยอดรวมก่อนยิง สปสช.`
                  : isHep
                  ? `PG0060001${detail?.writtenViruses?.length ? ` (${detail.writtenViruses.join(' + ')})` : ''} • ตรวจยอดจริงใน HOSxP ก่อนยิง สปสช.`
                  : 'PG0060001 • ตรวจรายการค่าใช้จ่ายและสิทธิจริงใน HOSxP ก่อนยิง สปสช.'}
              </div>
            </div>
            <label className="d-flex gap-2 align-items-start small mb-2" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                className="form-check-input mt-0"
                checked={reviewed}
                disabled={!saved || busy || Boolean(intent)}
                onChange={(e) => setReviewed(e.target.checked)}
              />
              <span>ตรวจผู้รับบริการและข้อมูลคัดกรองข้างต้นแล้ว</span>
            </label>
          </>
        )}

        {nonDuplicateBlockers.length > 0 && !intent && (
          <div className="alert alert-warning small py-2 mb-2" role="status">
            <ul className="mb-0 ps-3">
              {nonDuplicateBlockers.map((item) => (
                <li key={item.code}>{item.message}</li>
              ))}
            </ul>
          </div>
        )}

        {!intent && (readiness?.canRequest || readiness?.canPreQueue || matched) && (
          <>
            <button
              type="button"
              className={`btn w-100 ${readiness?.canPreQueue && !readiness?.canRequest ? 'btn-success fw-bold' : 'btn-primary fw-bold'}`}
              style={{ minHeight: 44, borderRadius: 12 }}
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
                : readiness?.canPreQueue && !readiness?.canRequest
                ? `⚡ ยืนยันปิดสิทธิ์ล่วงหน้า ${kpiShortLabel} (ปิดทันทีที่ได้ VN)`
                : `ยืนยันเข้าคิวปิดสิทธิ์ ${kpiShortLabel}`}
            </button>
            <p id="close-rights-disabled-reason" className="small text-muted mt-1 mb-0">
              {readiness?.canPreQueue && !readiness?.canRequest
                ? 'ไม่ต้องรอเลข VN — LAN จะออก VN และปิดสิทธิ์ต่อทันทีในรอบเดียว'
                : readiness?.canRequest
                ? 'ยืนยันตัวตนและติ๊กตรวจข้อมูลด้านบนเพื่อกดปิดสิทธิ์'
                : 'รอบันทึก/อนุมัติและออก VN ใน HOSxP'}
            </p>
          </>
        )}
      </div>
    </section>
    </>
  );
}
