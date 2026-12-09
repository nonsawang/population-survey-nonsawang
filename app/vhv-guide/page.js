'use client';
import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import TopBar from '@/components/TopBar';
import {
  GUIDE_CHAPTERS,
  GUIDE_FAQS,
  FONT_SCALES,
  clampFontScaleLevel,
  resolveChapterIndex,
  buildChapterShareUrl,
} from '@/lib/vhv-guide-data.mjs';

const FONT_STORAGE_KEY = 'vhv_guide_font_scale';

function TargetButton({
  targetId,
  practiceMode,
  activeTargetId,
  completedTargets,
  onPracticeTap,
  pulse,
  videoPulse = false,
  className = '',
  style = {},
  children,
}) {
  const isTarget = practiceMode && activeTargetId === targetId;
  const isDone = practiceMode && completedTargets?.has(targetId);

  const combinedStyle = {
    position: 'relative',
    transition: 'all .25s ease',
    ...style,
    ...(isTarget
      ? {
          outline: '3px solid #f59e0b',
          outlineOffset: 2,
          boxShadow: pulse
            ? '0 0 0 6px rgba(245, 158, 11, 0.42)'
            : '0 0 0 2px rgba(245, 158, 11, 0.25)',
          transform: pulse ? 'scale(1.02)' : 'scale(1)',
        }
      : !practiceMode && videoPulse
        ? {
            boxShadow: pulse ? '0 0 0 4px rgba(37, 99, 235, 0.35)' : 'none',
          }
        : {}),
  };

  if (!practiceMode) {
    return (
      <div className={className} style={combinedStyle}>
        {children}
        {videoPulse && (
          <span
            className="badge bg-warning text-dark position-absolute"
            style={{ top: -8, right: 6, fontSize: '.6rem', pointerEvents: 'none' }}
          >
            ตัวอย่างปุ่ม
          </span>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onPracticeTap?.(targetId)}
      className={className}
      style={{
        border: style.border ?? 'none',
        cursor: 'pointer',
        textAlign: style.textAlign || 'center',
        ...combinedStyle,
      }}
    >
      {children}
      {isTarget && (
        <span
          className="badge bg-warning text-dark position-absolute shadow-sm"
          style={{
            top: -11,
            right: 4,
            fontSize: '.62rem',
            zIndex: 5,
            pointerEvents: 'none',
          }}
        >
          👆 แตะตรงนี้
        </span>
      )}
      {isDone && !isTarget && (
        <span
          className="badge bg-success position-absolute"
          style={{
            top: -8,
            right: 4,
            fontSize: '.58rem',
            zIndex: 4,
            pointerEvents: 'none',
          }}
        >
          ✓
        </span>
      )}
    </button>
  );
}

function PhoneMockupScreen({
  type,
  tick,
  practiceMode,
  activeTargetId,
  completedTargets,
  onPracticeTap,
}) {
  const pulse = tick % 2 === 0;
  const tapProps = {
    practiceMode,
    activeTargetId,
    completedTargets,
    onPracticeTap,
    pulse,
  };

  if (type === 'login') {
    return (
      <div className="p-3">
        <div className="text-center mb-2">
          <div
            className="mx-auto rounded-circle d-flex align-items-center justify-content-center text-white mb-1"
            style={{ width: 40, height: 40, background: '#1e40af' }}
          >
            <i className="fa-solid fa-hospital" />
          </div>
          <div className="fw-bold small">ระบบสุขภาพโนนสว่าง</div>
          <div className="text-muted" style={{ fontSize: '.68rem' }}>
            เปิดผ่าน LINE LIFF
          </div>
        </div>

        <TargetButton
          {...tapProps}
          targetId="line-btn"
          videoPulse={pulse}
          className="p-2 rounded-3 text-white fw-bold text-center mb-2 w-100"
          style={{ background: '#00B900', fontSize: '.8rem' }}
        >
          <i className="fa-brands fa-line me-1" /> 1. กดเข้าสู่ระบบด้วย LINE
        </TargetButton>

        <div className="border rounded-3 p-2 bg-white" style={{ fontSize: '.74rem' }}>
          <div className="d-flex align-items-center gap-2 mb-2">
            <div
              className="rounded-circle bg-success text-white d-flex align-items-center justify-content-center fw-bold"
              style={{ width: 26, height: 26, fontSize: '.65rem' }}
            >
              อสม
            </div>
            <div className="text-start">
              <div className="fw-bold">อสม.สมศรี (LINE)</div>
              <div className="text-muted" style={{ fontSize: '.63rem' }}>
                ผูกบัญชีครั้งแรกด้วยเลขบัตร 13 หลัก
              </div>
            </div>
          </div>

          <div className="d-flex gap-1 mb-2">
            <TargetButton
              {...tapProps}
              targetId="vhv-role"
              className="btn btn-sm btn-primary flex-fill py-1 fw-bold"
              style={{ fontSize: '.7rem' }}
            >
              ✓ อสม.
            </TargetButton>
            <div className="btn btn-sm btn-outline-secondary flex-fill py-1" style={{ fontSize: '.7rem' }}>
              เจ้าหน้าที่
            </div>
          </div>

          <div className="mb-2 text-start">
            <div className="text-muted mb-1" style={{ fontSize: '.65rem' }}>
              เลขบัตรประชาชน 13 หลัก
            </div>
            <div className="form-control form-control-sm bg-light fw-bold text-primary" style={{ letterSpacing: 1.5 }}>
              1459900XXXXXX
            </div>
          </div>

          <TargetButton
            {...tapProps}
            targetId="bind-btn"
            videoPulse={!pulse}
            className="btn btn-sm btn-primary w-100 fw-bold"
            style={{ fontSize: '.74rem' }}
          >
            ยืนยันและผูกบัญชี LINE
          </TargetButton>
        </div>
      </div>
    );
  }

  if (type === 'bottom-nav') {
    return (
      <div className="d-flex flex-column justify-content-between" style={{ minHeight: 332 }}>
        <div>
          {/* Top Bar mini preview */}
          <div
            className="px-2 py-1 text-white d-flex justify-content-between align-items-center"
            style={{ background: '#1e3a8a', fontSize: '.65rem' }}
          >
            <span className="fw-bold">🏥 อสม.สมศรี • ม.1</span>
            <span className="d-flex gap-1">
              <span className="badge bg-info text-dark">🎬 คู่มือ</span>
              <span className="badge bg-light text-dark">ออก</span>
            </span>
          </div>

          <div className="p-2 px-3" style={{ fontSize: '.74rem' }}>
            <div className="fw-bold text-primary mb-2">🏠 บ้านที่ฉันรับผิดชอบ</div>

            <div className="row g-1 mb-2 text-center">
              <div className="col-4">
                <div className="p-2 rounded-3 border bg-white">
                  <div className="fw-bold text-primary">15</div>
                  <div style={{ fontSize: '.6rem' }}>ทั้งหมด</div>
                </div>
              </div>
              <div className="col-4">
                <div className="p-2 rounded-3 border" style={{ background: '#ecfdf5' }}>
                  <div className="fw-bold text-success">12</div>
                  <div style={{ fontSize: '.6rem' }}>ครบแล้ว</div>
                </div>
              </div>
              <div className="col-4">
                <TargetButton
                  {...tapProps}
                  targetId="filter-pending"
                  videoPulse={pulse}
                  className="p-2 rounded-3 border w-100"
                  style={{ background: '#fffbeb' }}
                >
                  <div className="fw-bold text-warning">3</div>
                  <div style={{ fontSize: '.6rem' }}>ยังไม่ครบ</div>
                </TargetButton>
              </div>
            </div>

            <div className="border rounded-3 p-2 bg-white shadow-sm d-flex justify-content-between align-items-center">
              <div className="text-start">
                <div className="fw-bold">บ้านเลขที่ 24/1 ม.1</div>
                <div className="text-muted" style={{ fontSize: '.63rem' }}>
                  สมาชิก 4 คน • เหลือสำรวจ 1 คน
                </div>
              </div>
              <TargetButton
                {...tapProps}
                targetId="house-card"
                videoPulse={!pulse}
                className="btn btn-sm btn-primary rounded-pill px-2 py-1 fw-bold"
                style={{ fontSize: '.66rem' }}
              >
                เปิดสำรวจ →
              </TargetButton>
            </div>
          </div>
        </div>

        {/* Fixed 4-button Mobile Bottom Bar preview */}
        <div className="bg-white border-top px-1 py-1 d-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)', gap: 2 }}>
          <TargetButton
            {...tapProps}
            targetId="nav-my-houses"
            className="py-1 rounded-2 text-primary fw-bold bg-primary-subtle"
            style={{ fontSize: '.62rem' }}
          >
            <div>🏠</div>บ้านของฉัน
          </TargetButton>
          <div className="text-center py-1 text-muted" style={{ fontSize: '.62rem' }}>
            <div>🔍</div>สำรวจฯ
          </div>
          <div className="text-center py-1 text-muted" style={{ fontSize: '.62rem' }}>
            <div>🩺</div>คัดกรอง
          </div>
          <div className="text-center py-1 text-muted" style={{ fontSize: '.62rem' }}>
            <div>🗺️</div>แผนที่
          </div>
        </div>
      </div>
    );
  }

  if (type === 'gps') {
    return (
      <div className="p-3" style={{ fontSize: '.75rem' }}>
        <div className="border rounded-3 p-2 bg-white shadow-sm mb-2">
          <div className="d-flex justify-content-between align-items-center mb-2">
            <div className="text-start">
              <div className="fw-bold text-primary">🏠 ม.5 บ้านเลขที่ 99/1</div>
              <div className="text-muted" style={{ fontSize: '.63rem' }}>
                บ้านใหม่นอกฐาน HOSxP
              </div>
            </div>
            <span className="badge bg-primary-subtle text-primary" style={{ fontSize: '.6rem' }}>
              บ้านใหม่
            </span>
          </div>
          <TargetButton
            {...tapProps}
            targetId="pin-btn"
            videoPulse={pulse}
            className="btn btn-sm w-100 rounded-pill fw-bold"
            style={{
              background: '#e0f2fe',
              color: '#0369a1',
              border: '2px solid #0284c7',
              fontSize: '.72rem',
            }}
          >
            📍 บันทึกพิกัดบ้าน / เข้าคิว HOSxP
          </TargetButton>
        </div>

        <TargetButton
          {...tapProps}
          targetId="gps-lock"
          className="p-2 rounded-3 border bg-white w-100 text-start mb-2"
          style={{ borderColor: '#bae6fd' }}
        >
          <div className="fw-bold text-success" style={{ fontSize: '.72rem' }}>
            🛰️ จับสัญญาณต่อเนื่องได้ ±18 เมตร
          </div>
          <div className="text-muted" style={{ fontSize: '.63rem' }}>
            16.123457, 103.654321 • ผ่านเกณฑ์ ≤ 100 ม.
          </div>
        </TargetButton>

        <TargetButton
          {...tapProps}
          targetId="gps-confirm"
          videoPulse={!pulse}
          className="btn btn-sm btn-success w-100 rounded-pill fw-bold"
          style={{ fontSize: '.72rem' }}
        >
          ✓ ยืนยันบันทึก (เก็บพิกัดชั่วคราวบ้านใหม่)
        </TargetButton>
      </div>
    );
  }

  if (type === 'survey-card') {
    const showResidencyTab = practiceMode && activeTargetId !== 'tab-health';
    return (
      <div className="p-3" style={{ fontSize: '.74rem' }}>
        <div className="border rounded-3 p-2 bg-white shadow-sm">
          <div className="d-flex justify-content-between align-items-center mb-2">
            <strong className="text-primary">นายสมชาย ใจดี (อายุ 58)</strong>
            <span className="badge bg-warning-subtle text-warning-emphasis" style={{ fontSize: '.6rem' }}>
              รอสำรวจ
            </span>
          </div>

          <div className="d-flex gap-1 mb-2">
            <TargetButton
              {...tapProps}
              targetId="tab-health"
              className={`btn btn-sm flex-fill py-1 fw-bold ${
                !showResidencyTab ? 'btn-primary' : 'btn-outline-secondary'
              }`}
              style={{ fontSize: '.66rem' }}
            >
              🩺 ข้อมูล/โรค
            </TargetButton>
            <TargetButton
              {...tapProps}
              targetId="tab-residency"
              className={`btn btn-sm flex-fill py-1 fw-bold ${
                showResidencyTab ? 'btn-primary' : 'btn-outline-secondary'
              }`}
              style={{ fontSize: '.66rem' }}
            >
              🏡 อยู่อาศัย/ย้ายบ้าน
            </TargetButton>
          </div>

          {!showResidencyTab ? (
            <div className="p-2 rounded-2 bg-light mb-2 text-start">
              <div className="text-muted mb-1" style={{ fontSize: '.64rem' }}>
                สถานะในบ้าน: <strong>เจ้าบ้าน</strong> • โรคประจำตัว (ติ๊กหลายโรคได้)
              </div>
              <div className="d-flex flex-wrap gap-1">
                <span className="badge bg-primary">✓ ความดันฯ</span>
                <span className="badge bg-primary">✓ เบาหวาน</span>
                <span className="badge bg-white text-dark border">ปกติ</span>
              </div>
            </div>
          ) : (
            <div className="p-2 rounded-2 bg-light mb-2 text-start">
              <div className="fw-bold mb-1" style={{ fontSize: '.66rem' }}>
                Type 1 — มีชื่อและอยู่จริง • จำหน่าย: 9 (ไม่จำหน่าย)
              </div>
              <div className="badge bg-warning-subtle text-dark border">
                🚚 ย้ายบ้านในทะเบียน (ในหมู่ทันที / ข้ามหมู่รอกดยืนยัน)
              </div>
            </div>
          )}

          <TargetButton
            {...tapProps}
            targetId="save-person"
            videoPulse={pulse}
            className="btn btn-sm btn-primary w-100 fw-bold rounded-pill"
            style={{ fontSize: '.72rem' }}
          >
            💾 บันทึกข้อมูลสมาชิก
          </TargetButton>
        </div>
      </div>
    );
  }

  if (type === 'add-person') {
    return (
      <div className="p-3" style={{ fontSize: '.73rem' }}>
        <div className="p-2 rounded-3 border bg-warning-subtle mb-2 text-start">
          <div className="fw-bold text-warning-emphasis" style={{ fontSize: '.69rem' }}>
            ⚠️ พบเลขบ้านคล้ายกันในหมู่ 5
          </div>
          <div className="text-muted mb-1" style={{ fontSize: '.63rem' }}>
            ค้นหา &ldquo;024/1&rdquo; ไม่พบ — แต่พบบ้าน &ldquo;24/1&rdquo; (4 คน)
          </div>
          <TargetButton
            {...tapProps}
            targetId="check-similar"
            videoPulse={pulse}
            className="btn btn-sm btn-warning text-dark fw-bold rounded-pill w-100 py-1"
            style={{ fontSize: '.66rem' }}
          >
            เปิดบ้าน &ldquo;24/1&rdquo; นี้แทน
          </TargetButton>
        </div>

        <div className="p-2 rounded-3 border bg-white shadow-sm text-start">
          <div className="fw-bold text-primary mb-1" style={{ fontSize: '.72rem' }}>
            ➕ เพิ่มผู้อาศัยใหม่
          </div>
          <div className="p-1 px-2 rounded-2 bg-danger-subtle border border-danger-subtle mb-2">
            <div className="fw-bold text-danger" style={{ fontSize: '.64rem' }}>
              พบชื่อ &ldquo;นางสมศรี ใจดี&rdquo; อยู่บ้าน 10 ม.5 แล้ว
            </div>
            <TargetButton
              {...tapProps}
              targetId="check-dup-name"
              className="btn btn-sm btn-outline-danger bg-white rounded-pill w-100 mt-1 py-0 fw-bold"
              style={{ fontSize: '.64rem' }}
            >
              ใช้คนนี้ย้ายเข้าบ้านแทน
            </TargetButton>
          </div>
          <TargetButton
            {...tapProps}
            targetId="save-new-person"
            videoPulse={!pulse}
            className="btn btn-sm btn-success w-100 rounded-pill fw-bold"
            style={{ fontSize: '.7rem' }}
          >
            บันทึกคนใหม่เข้าบ้านนี้ (ถ้าเป็นคนใหม่จริง)
          </TargetButton>
        </div>
      </div>
    );
  }

  if (type === 'screening-2570') {
    return (
      <div className="p-3" style={{ fontSize: '.74rem' }}>
        <div className="p-2 rounded-3 border bg-white shadow-sm mb-2 d-flex justify-content-between align-items-center">
          <div className="text-start">
            <div className="fw-bold">นางสาย ใจดี (อายุ 45 ปี)</div>
            <div className="text-muted" style={{ fontSize: '.63rem' }}>
              ม.1 บ้าน 24/1 • ยังไม่คัดกรอง 2570
            </div>
          </div>
          <TargetButton
            {...tapProps}
            targetId="open-2570"
            videoPulse={pulse}
            className="btn btn-sm btn-primary rounded-pill px-2 py-1 fw-bold"
            style={{ fontSize: '.66rem' }}
          >
            📋 คัดกรอง 2570
          </TargetButton>
        </div>

        {/* Fullscreen 2570 Mobile Stepper Card Preview */}
        <div className="rounded-3 border bg-white overflow-hidden shadow-sm">
          <div
            className="px-2 py-1 text-white d-flex justify-content-between align-items-center"
            style={{ background: '#0f766e', fontSize: '.66rem' }}
          >
            <span className="fw-bold">คัดกรอง 2570 • นางสาย (45 ปี)</span>
            <span className="badge bg-light text-dark">⋯</span>
          </div>
          <div className="p-2 text-start">
            <div className="badge bg-info-subtle text-info-emphasis border mb-1" style={{ fontSize: '.61rem' }}>
              อายุ &lt; 60 ปี: ซ่อนหมวดผู้สูงอายุให้อัตโนมัติ
            </div>
            <div className="p-2 rounded-2 bg-light" style={{ fontSize: '.66rem' }}>
              หมวด 2/18: พฤติกรรมสุขภาพ (สูบบุหรี่ / สุรา / ออกกำลังกาย)
            </div>
          </div>
          <div className="px-2 py-1 bg-light border-top d-flex justify-content-between align-items-center gap-1">
            <span className="btn btn-sm btn-outline-secondary py-0 px-2" style={{ fontSize: '.64rem' }}>
              ← ก่อนหน้า
            </span>
            <TargetButton
              {...tapProps}
              targetId="next-tab"
              className="btn btn-sm btn-outline-primary py-0 px-2 fw-bold"
              style={{ fontSize: '.64rem' }}
            >
              ถัดไป →
            </TargetButton>
            <TargetButton
              {...tapProps}
              targetId="save-2570"
              videoPulse={!pulse}
              className="btn btn-sm btn-success py-0 px-2 fw-bold"
              style={{ fontSize: '.64rem' }}
            >
              💾 บันทึก
            </TargetButton>
          </div>
        </div>
      </div>
    );
  }

  // Chapter 7: health-map
  return (
    <div className="p-3" style={{ fontSize: '.74rem' }}>
      <TargetButton
        {...tapProps}
        targetId="map-mode"
        className="p-2 rounded-3 border bg-white shadow-sm w-100 mb-2 d-flex justify-content-between align-items-center"
      >
        <span className="fw-bold text-primary" style={{ fontSize: '.7rem' }}>
          🗺️ โหมด: สถานะงานสำรวจ
        </span>
        <span className="badge bg-light text-dark border" style={{ fontSize: '.62rem' }}>
          🟢 🟠 🔴
        </span>
      </TargetButton>

      <div
        className="rounded-3 border position-relative p-2 mb-2"
        style={{
          height: 112,
          background: 'linear-gradient(135deg, #e2e8f0 0%, #f1f5f9 100%)',
        }}
      >
        <span className="badge bg-success position-absolute" style={{ top: 14, left: 22, fontSize: '.64rem' }}>
          🏠 12
        </span>
        <span className="badge bg-danger position-absolute" style={{ top: 68, right: 24, fontSize: '.64rem' }}>
          🏠 55
        </span>
        <div className="position-absolute" style={{ top: 34, left: '36%' }}>
          <TargetButton
            {...tapProps}
            targetId="map-pin"
            videoPulse={pulse}
            className="badge bg-warning text-dark px-2 py-1 shadow-sm"
            style={{ fontSize: '.7rem' }}
          >
            🟠 บ้าน 24/1
          </TargetButton>
        </div>
        <div
          className="position-absolute bg-white rounded-2 px-2 py-1 border"
          style={{ bottom: 6, left: 6, fontSize: '.58rem' }}
        >
          🟢ครบ • 🟠รอ KPI • 🔴ยังไม่สำรวจ
        </div>
      </div>

      <div className="border rounded-3 p-2 bg-white shadow-sm d-flex justify-content-between align-items-center">
        <div className="text-start">
          <div className="fw-bold">บ้านเลขที่ 24/1 ม.1</div>
          <div className="text-warning-emphasis" style={{ fontSize: '.63rem' }}>
            🟠 รอคัดกรอง 2570 (1 คน)
          </div>
        </div>
        <TargetButton
          {...tapProps}
          targetId="map-open-house"
          videoPulse={!pulse}
          className="btn btn-sm btn-primary rounded-pill px-2 py-1 fw-bold"
          style={{ fontSize: '.66rem' }}
        >
          เปิดดูบ้านนี้ →
        </TargetButton>
      </div>
    </div>
  );
}

export default function VhvGuidePage() {
  const [currentIdx, setCurrentIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [speechRate, setSpeechRate] = useState(1.0);
  const [sceneProgress, setSceneProgress] = useState(0);
  const [tick, setTick] = useState(0);
  const [copiedNotice, setCopiedNotice] = useState('');

  // Step 1 Upgrade States: Practice Mode, Font Scale, FAQ Accordion
  const [guideMode, setGuideMode] = useState('video'); // 'video' | 'practice'
  const [practiceStepIdx, setPracticeStepIdx] = useState(0);
  const [practiceFeedback, setPracticeFeedback] = useState(null);
  const [completedChapters, setCompletedChapters] = useState(() => new Set());
  const [fontScaleLevel, setFontScaleLevel] = useState(0);
  const [openFaqId, setOpenFaqId] = useState(GUIDE_FAQS[0]?.id || '');

  const audioRef = useRef(null);
  const timerRef = useRef(null);
  const playerCardRef = useRef(null);
  const currentScene = GUIDE_CHAPTERS[currentIdx] || GUIDE_CHAPTERS[0];
  const fontScaleObj = FONT_SCALES[fontScaleLevel] || FONT_SCALES[0];

  // Read ?chapter=... deep link and saved font scale preference on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const chapterParam = params.get('chapter');
    if (chapterParam) {
      setCurrentIdx(resolveChapterIndex(chapterParam, GUIDE_CHAPTERS));
    }
    try {
      const savedScale = window.localStorage.getItem(FONT_STORAGE_KEY);
      if (savedScale !== null) {
        setFontScaleLevel(clampFontScaleLevel(savedScale));
      }
    } catch {
      // Ignore storage failures
    }
  }, []);

  const changeFontScale = (delta) => {
    setFontScaleLevel((prev) => {
      const next = clampFontScaleLevel(prev + delta);
      try {
        window.localStorage.setItem(FONT_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage failures
      }
      return next;
    });
  };

  // Stop any active audio and speech synthesis
  const generationRef = useRef(0);
  const stopAudio = useCallback(() => {
    generationRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const [audioError, setAudioError] = useState('');
  const [narrationEnded, setNarrationEnded] = useState(false);
  const speechRateRef = useRef(speechRate);
  speechRateRef.current = speechRate;

  const playAudioForScene = useCallback(
    (scene) => {
      stopAudio();
      setNarrationEnded(false);
      setSceneProgress(0);
      setAudioError('');
      if (!voiceEnabled) return;
      const generation = generationRef.current;
      const current = () => generation === generationRef.current;
      const done = () => {
        if (current()) {
          setSceneProgress(100);
          setNarrationEnded(true);
        }
      };
      const fail = () => {
        if (current()) {
          setAudioError('เล่นเสียงไม่สำเร็จ กรุณากดฟังซ้ำ');
          setIsPlaying(false);
        }
      };
      const fallback = () => {
        if (!current()) return;
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
          fail();
          return;
        }
        const utter = new SpeechSynthesisUtterance(scene.voiceText);
        utter.lang = 'th-TH';
        utter.rate = speechRateRef.current;
        utter.onend = done;
        utter.onerror = fail;
        window.speechSynthesis.speak(utter);
      };
      if (!scene.audioSrc) {
        fallback();
        return;
      }
      const audio = new Audio(scene.audioSrc);
      audioRef.current = audio;
      audio.playbackRate = speechRateRef.current;
      audio.onended = done;
      audio.ontimeupdate = () => {
        if (current() && Number.isFinite(audio.duration) && audio.duration > 0) {
          setSceneProgress((audio.currentTime / audio.duration) * 100);
        }
      };
      audio.play().catch(fallback);
    },
    [voiceEnabled, stopAudio]
  );

  useEffect(() => {
    if (!isPlaying || !voiceEnabled || !narrationEnded || guideMode !== 'video') return;
    if (currentIdx < GUIDE_CHAPTERS.length - 1) {
      setNarrationEnded(false);
      setCurrentIdx(currentIdx + 1);
    } else {
      setIsPlaying(false);
    }
  }, [isPlaying, voiceEnabled, narrationEnded, currentIdx, guideMode]);

  useEffect(() => {
    if (isPlaying && guideMode === 'video') {
      playAudioForScene(currentScene);
    } else {
      stopAudio();
    }
    return () => stopAudio();
  }, [currentIdx, isPlaying, guideMode, currentScene, playAudioForScene, stopAudio]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speechRate;
    }
  }, [speechRate]);

  // Progress timer when voiceover is disabled in video mode
  useEffect(() => {
    if (!isPlaying || voiceEnabled || guideMode !== 'video') {
      if (timerRef.current) clearInterval(timerRef.current);
      return;
    }
    const stepMs = 250;
    const totalMs = currentScene.durationSec * 1000;
    timerRef.current = setInterval(() => {
      setTick((t) => t + 1);
      setSceneProgress((prev) => {
        const next = prev + (stepMs / totalMs) * 100;
        if (next >= 100) {
          setCurrentIdx((idx) => {
            if (idx < GUIDE_CHAPTERS.length - 1) return idx + 1;
            setIsPlaying(false);
            return idx;
          });
          return 0;
        }
        return next;
      });
    }, stepMs);

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isPlaying, voiceEnabled, guideMode, currentScene.durationSec]);

  // Subtle visual pulse tick
  useEffect(() => {
    if (isPlaying && guideMode === 'video') return;
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [isPlaying, guideMode]);

  const handleTogglePlay = () => {
    if (guideMode !== 'video') setGuideMode('video');
    if (!isPlaying && currentIdx === GUIDE_CHAPTERS.length - 1 && sceneProgress >= 95) {
      setCurrentIdx(0);
      setSceneProgress(0);
    }
    setIsPlaying((p) => !p);
  };

  const handleSelectScene = (index, scrollTop = false) => {
    const safeIdx = Math.max(0, Math.min(GUIDE_CHAPTERS.length - 1, index));
    setCurrentIdx(safeIdx);
    setSceneProgress(0);
    setPracticeStepIdx(0);
    setPracticeFeedback(null);
    if (typeof window !== 'undefined') {
      const targetId = GUIDE_CHAPTERS[safeIdx]?.id;
      if (targetId) {
        window.history.replaceState(null, '', `?chapter=${targetId}`);
      }
      if (scrollTop) {
        playerCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  const handleSwitchMode = (nextMode) => {
    setGuideMode(nextMode);
    if (nextMode === 'practice') {
      setIsPlaying(false);
      stopAudio();
      setPracticeStepIdx(0);
      setPracticeFeedback(null);
    }
  };

  const practiceSteps = currentScene.practiceSteps || [];
  const activePracticeStep = practiceSteps[practiceStepIdx] || null;
  const practiceFinished = practiceSteps.length > 0 && practiceStepIdx >= practiceSteps.length;
  const completedTargetSet = new Set(
    practiceSteps.slice(0, practiceStepIdx).map((s) => s.targetId)
  );

  const handlePracticeTap = (tappedTargetId) => {
    if (practiceFinished || !activePracticeStep) return;
    if (tappedTargetId === activePracticeStep.targetId) {
      const nextIdx = practiceStepIdx + 1;
      setPracticeStepIdx(nextIdx);
      if (nextIdx >= practiceSteps.length) {
        setCompletedChapters((prev) => {
          const next = new Set(prev);
          next.add(currentScene.id);
          return next;
        });
        setPracticeFeedback({
          tone: 'success',
          text: `🎉 เยี่ยมมาก! คุณลองกดบทที่ ${currentScene.id} ครบทุกขั้นแล้ว`,
        });
      } else {
        setPracticeFeedback({
          tone: 'success',
          text: `✅ กดถูกแล้ว! ขั้นต่อไป: ${practiceSteps[nextIdx].instruction}`,
        });
      }
    } else {
      setPracticeFeedback({
        tone: 'warning',
        text: `ลองแตะที่ปุ่มกรอบสีส้ม ("👆 แตะตรงนี้") ตามขั้นตอนด้านบนนะครับ`,
      });
    }
  };

  const handleCopyChapterLink = async () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const chapterUrl = buildChapterShareUrl(origin, currentScene.id);
    const shareText = `📘 คู่มือ อสม. (${currentScene.badge}: ${currentScene.title})\n${chapterUrl}`;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareText);
        setCopiedNotice(`คัดลอกลิงก์บทที่ ${currentScene.id} แล้ว ส่งเข้ากลุ่ม LINE ได้เลย`);
        setTimeout(() => setCopiedNotice(''), 3500);
        return;
      } catch {
        // fallback below
      }
    }
    if (typeof window !== 'undefined') {
      window.prompt('คัดลอกลิงก์บทนี้:', chapterUrl);
    }
  };

  const handleShareLine = async () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const shareUrl = buildChapterShareUrl(origin, currentScene.id);
    const shareText = `🎬 คู่มือ อสม. ระบบสำรวจสุขภาพโนนสว่าง (${currentScene.badge}: ${currentScene.title})`;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({ title: shareText, text: shareText, url: shareUrl });
        return;
      } catch {
        // fallback
      }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
      setCopiedNotice('คัดลอกลิงก์คู่มือแล้ว สามารถวางส่งในกลุ่ม LINE อสม. ได้เลย');
      setTimeout(() => setCopiedNotice(''), 3500);
    }
  };

  return (
    <>
      <TopBar />
      <main className="container py-4" style={{ maxWidth: 960 }}>
        {/* Header */}
        <div
          className="card border-0 shadow-sm mb-3 text-white overflow-hidden"
          style={{
            borderRadius: 18,
            background: 'linear-gradient(135deg, #065f46 0%, #047857 55%, #0ea5e9 100%)',
          }}
        >
          <div className="card-body p-4">
            <div className="d-flex justify-content-between align-items-start flex-wrap gap-3">
              <div>
                <span className="badge bg-warning text-dark mb-2">
                  <i className="fa-brands fa-line me-1" /> คู่มือ Interactive 7 บทล่าสุดสำหรับ อสม.
                </span>
                <h1 className="h4 fw-bold mb-1">
                  คู่มือสอนใช้งาน &amp; ฝึกแตะหน้าจอมือถือ (ผ่าน LINE LIFF)
                </h1>
                <p className="mb-0 small text-white-50">
                  รพ.สต.บ้านโนนสว่าง • ดูแบบวิดีโอพร้อมเสียงบรรยาย หรือสลับโหมด &ldquo;ลองแตะตามทีละขั้น&rdquo; ได้เลย
                </p>
              </div>
              <div className="d-flex gap-2 flex-wrap align-items-center">
                {/* Font Size ก- / ก+ Controls */}
                <div
                  className="btn-group btn-group-sm bg-white rounded-pill p-1 shadow-sm"
                  role="group"
                  aria-label="ปรับขนาดตัวอักษร"
                >
                  <button
                    type="button"
                    className="btn btn-sm btn-light rounded-pill fw-bold"
                    disabled={fontScaleLevel === 0}
                    onClick={() => changeFontScale(-1)}
                    aria-label="ลดขนาดตัวอักษร"
                  >
                    ก-
                  </button>
                  <span className="px-2 d-flex align-items-center text-dark fw-semibold" style={{ fontSize: '.78rem' }}>
                    {fontScaleObj.label}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-light rounded-pill fw-bold"
                    disabled={fontScaleLevel === FONT_SCALES.length - 1}
                    onClick={() => changeFontScale(1)}
                    aria-label="เพิ่มขนาดตัวอักษร"
                  >
                    ก+
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleCopyChapterLink}
                  className="btn btn-sm btn-outline-light fw-bold rounded-pill px-3"
                >
                  📋 คัดลอกลิงก์บทนี้
                </button>
                <button
                  type="button"
                  onClick={handleShareLine}
                  className="btn btn-sm btn-light fw-bold rounded-pill px-3"
                >
                  <i className="fa-solid fa-share-nodes me-1 text-success" /> แชร์เข้ากลุ่ม LINE
                </button>
                <Link href="/login" className="btn btn-sm btn-warning fw-bold rounded-pill px-3">
                  <i className="fa-solid fa-right-to-bracket me-1" /> ไปหน้าใช้งานจริง
                </Link>
              </div>
            </div>
            {copiedNotice && (
              <div className="alert alert-light py-2 px-3 mt-3 mb-0 small text-success fw-bold">
                <i className="fa-solid fa-circle-check me-1" /> {copiedNotice}
              </div>
            )}
          </div>
        </div>

        {/* Main Interactive Card */}
        <div
          id="guide-player-card"
          ref={playerCardRef}
          className="card border-0 shadow-sm mb-3"
          style={{ borderRadius: 18 }}
        >
          <div className="card-body p-3 p-md-4">
            {/* Mode Switch + Player Top Control Bar */}
            <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 pb-3 mb-3 border-bottom">
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <div className="btn-group" role="group" aria-label="เลือกรูปแบบการเรียนรู้">
                  <button
                    type="button"
                    onClick={() => handleSwitchMode('video')}
                    className={`btn btn-sm fw-bold ${
                      guideMode === 'video' ? 'btn-success' : 'btn-outline-success'
                    }`}
                  >
                    🎬 ดูแบบวิดีโอ
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchMode('practice')}
                    className={`btn btn-sm fw-bold ${
                      guideMode === 'practice' ? 'btn-warning text-dark' : 'btn-outline-warning text-dark'
                    }`}
                  >
                    👆 ลองแตะตามทีละขั้น
                  </button>
                </div>

                {guideMode === 'video' && (
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    className={`btn btn-sm ${isPlaying ? 'btn-danger' : 'btn-primary'} rounded-pill px-3 fw-bold shadow-sm`}
                  >
                    <i className={`fa-solid ${isPlaying ? 'fa-pause' : 'fa-play'} me-1`} />
                    {isPlaying ? 'หยุดเล่น' : 'เล่นพร้อมเสียงบรรยาย'}
                  </button>
                )}

                <button
                  type="button"
                  disabled={currentIdx === 0}
                  onClick={() => handleSelectScene(Math.max(0, currentIdx - 1))}
                  className="btn btn-outline-secondary btn-sm rounded-pill px-3"
                >
                  <i className="fa-solid fa-backward-step" /> บทก่อนหน้า
                </button>
                <button
                  type="button"
                  disabled={currentIdx === GUIDE_CHAPTERS.length - 1}
                  onClick={() => handleSelectScene(Math.min(GUIDE_CHAPTERS.length - 1, currentIdx + 1))}
                  className="btn btn-outline-secondary btn-sm rounded-pill px-3"
                >
                  บทถัดไป <i className="fa-solid fa-forward-step" />
                </button>
              </div>

              <div className="d-flex align-items-center gap-2">
                <button
                  type="button"
                  onClick={() => setVoiceEnabled((v) => !v)}
                  className={`btn btn-sm rounded-pill px-3 ${
                    voiceEnabled ? 'btn-primary' : 'btn-outline-secondary'
                  }`}
                >
                  <i className={`fa-solid ${voiceEnabled ? 'fa-volume-high' : 'fa-volume-xmark'} me-1`} />
                  {voiceEnabled ? 'เสียงบรรยาย: เปิด' : 'เสียงบรรยาย: ปิด'}
                </button>
                <select
                  aria-label="ความเร็วเสียงบรรยาย"
                  className="form-select form-select-sm"
                  style={{ width: 95 }}
                  value={speechRate}
                  onChange={(e) => setSpeechRate(Number(e.target.value))}
                >
                  <option value={0.9}>ช้า (0.9x)</option>
                  <option value={1.0}>ปกติ (1x)</option>
                  <option value={1.15}>เร็ว (1.15x)</option>
                </select>
              </div>
            </div>

            {audioError && <div role="alert" className="alert alert-warning py-2 small">{audioError}</div>}

            {/* Scene Progress Timeline */}
            <div className="mb-3">
              <div className="d-flex justify-content-between small text-muted mb-1 flex-wrap gap-1">
                <span>
                  กำลังดู: <strong className="text-dark">{currentScene.badge}</strong> — {currentScene.title}
                </span>
                <span>
                  {guideMode === 'practice'
                    ? `โหมดลองแตะ: ขั้นที่ ${Math.min(practiceStepIdx + 1, practiceSteps.length)}/${practiceSteps.length}`
                    : `บทที่ ${currentIdx + 1} จาก ${GUIDE_CHAPTERS.length}`}
                </span>
              </div>
              <div className="progress" style={{ height: 8, borderRadius: 8 }}>
                <div
                  className={`progress-bar ${guideMode === 'practice' ? 'bg-warning' : 'bg-success'}`}
                  role="progressbar"
                  style={{
                    width:
                      guideMode === 'practice'
                        ? `${practiceSteps.length ? (practiceStepIdx / practiceSteps.length) * 100 : 100}%`
                        : `${((currentIdx + sceneProgress / 100) / GUIDE_CHAPTERS.length) * 100}%`,
                    transition: 'width .25s linear',
                  }}
                />
              </div>
            </div>

            {/* Practice Mode Active Instruction Banner */}
            {guideMode === 'practice' && (
              <div
                className={`alert py-2 px-3 mb-3 ${
                  practiceFinished ? 'alert-success' : 'alert-warning'
                }`}
                style={{ borderRadius: 12, fontSize: `${fontScaleObj.scale}rem` }}
              >
                {practiceFinished ? (
                  <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
                    <span className="fw-bold">
                      🎉 เก่งมาก! ลองแตะบทที่ {currentScene.id} ครบทุกขั้นตอนแล้ว
                    </span>
                    <div className="d-flex gap-2">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-success rounded-pill fw-bold"
                        onClick={() => {
                          setPracticeStepIdx(0);
                          setPracticeFeedback(null);
                        }}
                      >
                        🔄 ลองแตะอีกครั้ง
                      </button>
                      {currentIdx < GUIDE_CHAPTERS.length - 1 && (
                        <button
                          type="button"
                          className="btn btn-sm btn-success rounded-pill fw-bold"
                          onClick={() => handleSelectScene(currentIdx + 1)}
                        >
                          ไปบทถัดไป →
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="fw-bold">
                      👆 ขั้นที่ {practiceStepIdx + 1} / {practiceSteps.length}:{' '}
                      {activePracticeStep?.instruction}
                    </div>
                    {activePracticeStep?.hint && (
                      <div className="small text-muted mt-1">{activePracticeStep.hint}</div>
                    )}
                    {practiceFeedback && (
                      <div
                        className={`small fw-bold mt-1 ${
                          practiceFeedback.tone === 'success' ? 'text-success' : 'text-danger'
                        }`}
                      >
                        {practiceFeedback.text}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Main Split View: Left = Phone Screen Simulation, Right = Step-by-Step Explanation */}
            <div className="row g-4 align-items-center">
              {/* Mobile Phone Frame */}
              <div className="col-12 col-md-5">
                <div
                  className="mx-auto shadow"
                  style={{
                    maxWidth: 304,
                    borderRadius: 28,
                    border: '7px solid #1e293b',
                    background: '#f8fafc',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    className="d-flex justify-content-between align-items-center px-3 py-1 text-white"
                    style={{ background: '#0f172a', fontSize: '.68rem' }}
                  >
                    <span>LINE LIFF</span>
                    <span>5G • 100%</span>
                  </div>
                  <PhoneMockupScreen
                    type={currentScene.mockup}
                    tick={tick}
                    practiceMode={guideMode === 'practice'}
                    activeTargetId={activePracticeStep?.targetId || ''}
                    completedTargets={completedTargetSet}
                    onPracticeTap={handlePracticeTap}
                  />
                </div>
              </div>

              {/* Explanation & Subtitle Panel (scaled with ก- / ก+) */}
              <div className="col-12 col-md-7" style={{ fontSize: `${fontScaleObj.scale}rem` }}>
                <div className="d-flex align-items-center gap-2 mb-2 flex-wrap">
                  <span className="badge bg-success-subtle text-success">{currentScene.badge}</span>
                  {completedChapters.has(currentScene.id) && (
                    <span className="badge bg-warning text-dark">✓ ฝึกแตะบทนี้แล้ว</span>
                  )}
                </div>
                <h2 className="h5 fw-bold text-dark mb-3">{currentScene.title}</h2>

                {/* Voiceover Subtitle Box */}
                <div
                  className="p-3 rounded-3 mb-3 border"
                  style={{ background: '#f0fdf4', borderColor: '#bbf7d0' }}
                >
                  <div className="fw-bold text-success mb-1" style={{ fontSize: '0.9em' }}>
                    <i className="fa-solid fa-microphone-lines me-1" /> คำอธิบายสั้น (กดฟังเสียงได้):
                  </div>
                  <p className="mb-2 text-dark" style={{ lineHeight: 1.65, fontSize: '0.95em' }}>
                    &ldquo;{currentScene.displayText}&rdquo;
                  </p>
                  <div className="d-flex gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => playAudioForScene(currentScene)}
                      className="btn btn-sm btn-outline-success rounded-pill px-3"
                      disabled={!voiceEnabled}
                    >
                      <i className="fa-solid fa-volume-high me-1" /> ฟังเสียงบทนี้
                    </button>
                    {guideMode === 'video' && (
                      <button
                        type="button"
                        onClick={() => handleSwitchMode('practice')}
                        className="btn btn-sm btn-warning text-dark rounded-pill px-3 fw-bold"
                      >
                        👆 ลองแตะตามบทนี้
                      </button>
                    )}
                  </div>
                </div>

                {/* Actionable Steps */}
                <h3 className="h6 fw-bold mb-2">ขั้นตอนการปฏิบัติ:</h3>
                <ol className="ps-3 mb-3" style={{ lineHeight: 1.75, fontSize: '0.95em' }}>
                  {currentScene.steps.map((step, i) => (
                    <li key={i} className="mb-1">
                      {step}
                    </li>
                  ))}
                </ol>

                <div
                  className="alert alert-warning py-2 px-3 mb-0"
                  style={{ borderRadius: 10, fontSize: '0.9em' }}
                >
                  <i className="fa-solid fa-lightbulb me-1" /> <strong>ข้อแนะนำ:</strong> {currentScene.tip}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Chapter Playlist Selector (7 Chapters) */}
        <div className="card border-0 shadow-sm mb-3" style={{ borderRadius: 18 }}>
          <div className="card-body p-3 p-md-4">
            <h2 className="h6 fw-bold mb-3">
              <i className="fa-solid fa-list-ol me-2 text-primary" />
              สารบัญบทเรียนทั้งหมด 7 บท (แตะเลือกหรือส่งลิงก์รายบทได้ทันที)
            </h2>
            <div className="row g-2">
              {GUIDE_CHAPTERS.map((scene, index) => {
                const active = index === currentIdx;
                const practiced = completedChapters.has(scene.id);
                return (
                  <div key={scene.id} className="col-12 col-md-6">
                    <button
                      type="button"
                      onClick={() => handleSelectScene(index, true)}
                      className={`w-100 text-start p-3 rounded-3 border d-flex align-items-center justify-content-between gap-2 ${
                        active ? 'border-primary bg-primary-subtle' : 'bg-white'
                      }`}
                      style={{ transition: 'all .15s' }}
                    >
                      <div>
                        <div className="small fw-bold text-primary">
                          {scene.badge}
                          {practiced && (
                            <span className="badge bg-success ms-2" style={{ fontSize: '.68rem' }}>
                              ✓ ฝึกแล้ว
                            </span>
                          )}
                        </div>
                        <div className="fw-semibold text-dark" style={{ fontSize: `${0.9 * fontScaleObj.scale}rem` }}>
                          {scene.title}
                        </div>
                      </div>
                      <span className={`badge rounded-pill ${active ? 'bg-primary' : 'bg-light text-secondary border'}`}>
                        {active ? 'กำลังดู' : 'ดูบทนี้'}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Quick Troubleshooting FAQ Card Section */}
        <div className="card border-0 shadow-sm" style={{ borderRadius: 18 }}>
          <div className="card-body p-3 p-md-4" style={{ fontSize: `${fontScaleObj.scale}rem` }}>
            <h2 className="h6 fw-bold mb-1">
              <i className="fa-solid fa-circle-question me-2 text-danger" />
              ติดปัญหาตรงไหน? แก้ได้ใน 10 วินาที (FAQ)
            </h2>
            <p className="small text-muted mb-3">
              รวมคำถามที่ อสม. เจอบ่อยระหว่างลงพื้นที่ แตะหัวข้อเพื่อดูวิธีแก้ไขทันที
            </p>

            <div className="d-flex flex-column gap-2">
              {GUIDE_FAQS.map((faq) => {
                const isOpen = openFaqId === faq.id;
                const chapterIdx = resolveChapterIndex(faq.relatedChapterId, GUIDE_CHAPTERS);
                return (
                  <div key={faq.id} className="border rounded-3 overflow-hidden bg-white">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqId(isOpen ? '' : faq.id)}
                      className="w-100 text-start p-3 bg-light border-0 d-flex justify-content-between align-items-center gap-2 fw-bold text-dark"
                      style={{ fontSize: '0.95em' }}
                    >
                      <span>{faq.question}</span>
                      <i className={`fa-solid fa-chevron-${isOpen ? 'up' : 'down'} text-muted`} />
                    </button>
                    {isOpen && (
                      <div className="p-3 border-top" style={{ fontSize: '0.92em' }}>
                        <p className="mb-2 text-dark">{faq.answer}</p>
                        <ol className="ps-3 mb-2" style={{ lineHeight: 1.7 }}>
                          {faq.steps.map((st, idx) => (
                            <li key={idx}>{st}</li>
                          ))}
                        </ol>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-primary rounded-pill fw-bold"
                          onClick={() => handleSelectScene(chapterIdx, true)}
                        >
                          📖 เปิดคู่มือบทที่ {faq.relatedChapterId} →
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </main>
    </>
  );
}
