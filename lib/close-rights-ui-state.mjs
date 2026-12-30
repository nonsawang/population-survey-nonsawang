export function deriveCloseRightsUiState({
  kpi = 'FOBT',
  serviceKind = '',
  readiness = null,
  detail = null,
  intent = null,
  matched = false,
  elapsedSec = 0,
} = {}) {
  const isThaiMed = kpi === 'THAI_MED';
  const isHep = kpi === 'HEP';
  const serviceLabel = isThaiMed
    ? serviceKind === 'herbal'
      ? 'จ่ายยาสมุนไพร'
      : 'หัตถการนวด'
    : isHep
    ? 'ผล HBV/HCV'
    : 'ผล FIT';

  const isRecorded = isThaiMed
    ? Boolean(detail?.hasTodayService)
    : isHep
    ? Boolean(detail?.hasTodayHep)
    : Boolean(detail?.hasTodayFit);

  const isApproved = Boolean(detail?.isApproved);
  const isPrepared = kpi === 'FOBT' ? Boolean(detail?.isPrepared) : isApproved;
  const isImported = Boolean(detail?.isImported && detail?.vn);
  const isReconcile = intent?.state === 'reconcile';
  const isSyncFailed = detail?.syncStatus === 'failed';
  const isFailed = Boolean(readiness?.error || isSyncFailed || isReconcile);
  const isDone = Boolean(
    intent &&
      (['written', 'manual_hosxp'].includes(intent.state) ||
        (intent.state === 'confirmed' && intent.authenCode))
  );
  const isWorking = Boolean(
    !isFailed &&
      !isDone &&
      ((intent && ['pending', 'reserved', 'confirmed'].includes(intent.state)) ||
        (isRecorded && isApproved && isPrepared && !isImported))
  );

  let phase = 'idle';
  if (isFailed) {
    phase = 'error';
  } else if (isDone) {
    phase = 'done';
  } else if (isWorking) {
    phase = 'working';
  } else if (
    isRecorded &&
    isApproved &&
    isPrepared &&
    !intent &&
    (!matched || readiness?.canRequest || readiness?.canPreQueue)
  ) {
    phase = 'verify';
  }

  const secs = Math.max(0, Math.floor(Number(elapsedSec) || 0));
  const slowWarning = phase === 'working' && secs >= 45;
  const shouldCollapseIdentity = Boolean(
    phase === 'done' || (phase === 'idle' && !isRecorded) || matched
  );

  const badgeMap = {
    idle: {
      cls: 'bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle',
      text: isRecorded ? 'บันทึกแล้ว • รออนุมัติ' : 'ยังไม่บันทึกวันนี้',
    },
    verify: {
      cls: 'bg-warning-subtle text-warning-emphasis border border-warning-subtle',
      text: matched ? 'พร้อมกดยืนยันปิดสิทธิ์' : 'รอยืนยันตัวตน',
    },
    working: {
      cls: slowWarning
        ? 'bg-warning-subtle text-warning-emphasis border border-warning-subtle'
        : 'bg-info-subtle text-info-emphasis border border-info-subtle',
      text: intent?.vn
        ? 'กำลังปิดสิทธิ์ สปสช.'
        : intent?.awaitingVn
        ? 'กำลังออก VN + ปิดสิทธิ์'
        : 'กำลังออก VN ใน HOSxP',
    },
    done: {
      cls: 'bg-success text-white',
      text: 'ปิดสิทธิ์สำเร็จ',
    },
    error: {
      cls: 'bg-danger text-white',
      text: isReconcile ? 'รอตรวจผล สปสช.' : 'ติดปัญหา',
    },
  };

  const step1State = isRecorded ? 'done' : 'active';
  const step2State = isSyncFailed
    ? 'error'
    : isApproved && isPrepared
    ? 'done'
    : isRecorded
    ? 'active'
    : 'pending';
  const step3State = isImported
    ? 'done'
    : isWorking && !isImported
    ? 'working'
    : isApproved && isPrepared && !isImported
    ? 'active'
    : 'pending';
  const step4State = isDone
    ? 'done'
    : isReconcile
    ? 'error'
    : isWorking && (Boolean(intent) || isImported)
    ? 'working'
    : isImported && !intent
    ? 'active'
    : 'pending';

  const vnShort = detail?.vn ? String(detail.vn).slice(-6) : '';
  const steps = [
    { key: 'record', num: 1, label: 'บันทึก', state: step1State, sub: isRecorded ? serviceLabel : '' },
    { key: 'approve', num: 2, label: 'อนุมัติ/LAN', state: step2State, sub: isSyncFailed ? 'ผิดพลาด' : '' },
    { key: 'vn', num: 3, label: 'ออก VN', state: step3State, sub: vnShort ? `…${vnShort}` : '' },
    {
      key: 'close',
      num: 4,
      label: 'ปิดสิทธิ์',
      state: step4State,
      sub: intent?.authenCode ? String(intent.authenCode) : '',
    },
  ];

  let nextAction = '';
  if (phase === 'error') {
    if (readiness?.error) {
      nextAction = readiness.error;
    } else if (isReconcile) {
      nextAction = 'รอตรวจสอบผลตอบกลับจาก สปสช. ก่อน (ห้ามกดส่งซ้ำ)';
    } else {
      nextAction = `ตัวเชื่อม LAN นำเข้า HOSxP ไม่สำเร็จ: ${detail?.syncError || 'กรุณาตรวจสอบคิวส่ง HOSxP'}`;
    }
  } else if (phase === 'done') {
    nextAction = `ปิดสิทธิ์เรียบร้อยแล้ว${intent?.authenCode ? ` • Authen: ${intent.authenCode}` : ''}`;
  } else if (phase === 'working') {
    const base = intent?.vn
      ? `ได้ VN ${intent.vn} แล้ว — กำลังส่งปิดสิทธิ์ สปสช.`
      : intent?.awaitingVn
      ? 'รับคำสั่งปิดสิทธิ์ล่วงหน้าแล้ว — กำลังรอ LAN ออก VN และปิดสิทธิ์ต่อทันที'
      : 'กำลังรอตัวเชื่อม LAN สร้าง Visit และออกเลข VN';
    nextAction = slowWarning
      ? `${base} (${secs} วิ) • ใช้เวลานานกว่าปกติ กรุณาตรวจว่าเครื่อง LAN เปิดอยู่`
      : `${base} (${secs} วิ • ตรวจทุก 3 วิ)`;
  } else if (phase === 'verify') {
    if (!matched) {
      nextAction = readiness?.canPreQueue
        ? 'ยืนยันตัวตน (อ่านบัตร/มือถือ) เพื่อกดปิดสิทธิ์ล่วงหน้าได้ทันที'
        : `ออก VN ${detail?.vn || ''} แล้ว — ยืนยันตัวตนเพื่อปิดสิทธิ์ได้เลย`;
    } else {
      nextAction = readiness?.canPreQueue && !readiness?.canRequest
        ? 'ยืนยันตัวตนครบแล้ว — กดปุ่มปิดสิทธิ์ล่วงหน้าด้านล่างได้เลย'
        : `ยืนยันตัวตนครบแล้ว — กดปุ่มยืนยันปิดสิทธิ์ (${detail?.vn || ''}) ด้านล่างได้เลย`;
    }
  } else if (!isRecorded) {
    nextAction = `ยังไม่บันทึก${serviceLabel}วันนี้ — กรอกข้อมูลแล้วกดปุ่ม ⚡ บันทึก+อนุมัติ+ปิดสิทธิ์ ด้านล่างได้เลย`;
  } else {
    nextAction = 'บันทึกวันนี้แล้ว — กดปุ่มอนุมัติส่ง LAN เพื่อสร้าง VN และปิดสิทธิ์';
  }

  return {
    phase,
    isRecorded,
    isApproved,
    isPrepared,
    isImported,
    isDone,
    isWorking,
    isFailed,
    slowWarning,
    shouldCollapseIdentity,
    badge: badgeMap[phase],
    steps,
    nextAction,
  };
}

export function playCloseNotificationTone(kind = 'success') {
  try {
    if (typeof window === 'undefined') return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(kind === 'error' ? [120, 60, 120] : [60, 40, 80]);
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = kind === 'error' ? [320, 260] : [880, 1175];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === 'error' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.12);
      gain.gain.setValueAtTime(0.001, now + idx * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.12 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.12);
      osc.stop(now + idx * 0.12 + 0.18);
    });
    setTimeout(() => {
      ctx.close?.().catch?.(() => {});
    }, 600);
  } catch {
    // ignore autoplay / audio context restrictions
  }
}
