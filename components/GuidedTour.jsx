'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  shouldAutoStartTour,
  markTourSeen,
  computeSpotlightTooltipPosition,
} from '@/lib/guided-tour-config.mjs';

export default function GuidedTour({
  tourId,
  steps = [],
  enabled = false,
  autoStart = true,
  triggerLabel = '❓ สอนกดหน้านี้',
  triggerClassName = '',
  hideTrigger = false,
}) {
  const [open, setOpen] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [targetRect, setTargetRect] = useState(null);
  const [viewport, setViewport] = useState({ width: 390, height: 844 });
  const autoCheckedRef = useRef(false);
  const scrolledKeyRef = useRef('');

  const activeStep = steps[stepIdx] || null;

  const startTour = useCallback(() => {
    if (!steps.length) return;
    scrolledKeyRef.current = '';
    setStepIdx(0);
    setOpen(true);
  }, [steps.length]);

  const closeTour = useCallback(() => {
    setOpen(false);
    setTargetRect(null);
    scrolledKeyRef.current = '';
    if (typeof window !== 'undefined') {
      markTourSeen(tourId, window.localStorage);
    }
  }, [tourId]);

  useEffect(() => {
    if (!enabled || !autoStart || !steps.length || autoCheckedRef.current) return undefined;
    autoCheckedRef.current = true;
    if (typeof window === 'undefined') return undefined;
    if (!shouldAutoStartTour(tourId, window.localStorage)) return undefined;

    const timer = setTimeout(() => {
      scrolledKeyRef.current = '';
      setStepIdx(0);
      setOpen(true);
    }, 450);
    return () => clearTimeout(timer);
  }, [enabled, autoStart, tourId, steps.length]);

  useEffect(() => {
    if (!open || !activeStep || typeof window === 'undefined') return undefined;

    const measure = () => {
      const vw = window.innerWidth || 390;
      const vh = window.innerHeight || 844;
      setViewport({ width: vw, height: vh });

      const candidates = activeStep.selector
        ? Array.from(document.querySelectorAll(activeStep.selector))
        : [];
      let el = null;
      let rect = null;
      for (const node of candidates) {
        const r = node.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          el = node;
          rect = r;
          break;
        }
      }
      if (!el || !rect) {
        setTargetRect(null);
        return;
      }

      const stepKey = `${tourId}:${stepIdx}:${activeStep.selector}`;
      if (scrolledKeyRef.current !== stepKey) {
        scrolledKeyRef.current = stepKey;
        if (rect.top < 16 || rect.bottom > vh - 16) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        }
      }

      const pad = 6;
      setTargetRect({
        top: Math.max(4, Math.round(rect.top - pad)),
        left: Math.max(4, Math.round(rect.left - pad)),
        width: Math.round(rect.width + pad * 2),
        height: Math.round(rect.height + pad * 2),
        bottom: Math.round(rect.bottom + pad),
        right: Math.round(rect.right + pad),
      });
    };

    measure();
    const settleTimer = setTimeout(measure, 300);
    const onKeyDown = (e) => {
      if (e.key === 'Escape') closeTour();
    };

    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(settleTimer);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, activeStep, tourId, stepIdx, closeTour]);

  if (!enabled || !steps.length) return null;

  const tooltipPos = computeSpotlightTooltipPosition({
    targetRect,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
  });

  return (
    <>
      {!hideTrigger && (
        <button
          type="button"
          onClick={startTour}
          className={
            triggerClassName ||
            'btn btn-sm btn-outline-primary bg-white rounded-pill px-2 py-1 fw-semibold'
          }
          style={
            triggerClassName
              ? undefined
              : { fontSize: '.78rem', minHeight: 32, whiteSpace: 'nowrap' }
          }
        >
          {triggerLabel}
        </button>
      )}

      {open && activeStep && (
        <>
          {/* Click-shield backdrop */}
          <div
            aria-hidden="true"
            onClick={closeTour}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 2149,
              background: targetRect ? 'transparent' : 'rgba(15, 23, 42, 0.72)',
            }}
          />

          {/* Spotlight cutout ring */}
          {targetRect && (
            <div
              aria-hidden="true"
              style={{
                position: 'fixed',
                top: targetRect.top,
                left: targetRect.left,
                width: targetRect.width,
                height: targetRect.height,
                borderRadius: 14,
                border: '3px solid #f59e0b',
                boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.72)',
                pointerEvents: 'none',
                zIndex: 2150,
                transition: 'all .2s ease',
              }}
            />
          )}

          {/* Instructional tooltip card */}
          <div
            role="dialog"
            aria-modal="true"
            aria-label={activeStep.title}
            className="bg-white shadow-lg border"
            style={{
              position: 'fixed',
              top: tooltipPos.top,
              left: tooltipPos.left,
              width: tooltipPos.width,
              maxWidth: 'calc(100vw - 24px)',
              borderRadius: 16,
              padding: 16,
              zIndex: 2151,
              borderColor: '#f59e0b',
            }}
          >
            <div className="d-flex justify-content-between align-items-center mb-2">
              <span className="badge bg-warning text-dark fw-bold" style={{ fontSize: '.78rem' }}>
                ขั้นที่ {stepIdx + 1} / {steps.length}
              </span>
              <button
                type="button"
                onClick={closeTour}
                className="btn btn-sm btn-light border rounded-pill px-2 py-0 fw-semibold text-muted"
                style={{ fontSize: '.78rem', minHeight: 28 }}
              >
                ข้าม
              </button>
            </div>

            <div className="fw-bold text-dark mb-1" style={{ fontSize: '1.04rem', lineHeight: 1.35 }}>
              {activeStep.title}
            </div>
            <p className="mb-3 text-secondary" style={{ fontSize: '.94rem', lineHeight: 1.5 }}>
              {activeStep.description}
            </p>

            <div className="d-flex justify-content-between align-items-center gap-2">
              {stepIdx > 0 ? (
                <button
                  type="button"
                  onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                  className="btn btn-sm btn-outline-secondary rounded-pill px-3 fw-semibold"
                  style={{ minHeight: 38 }}
                >
                  ← ย้อนกลับ
                </button>
              ) : (
                <span />
              )}

              {stepIdx < steps.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setStepIdx((i) => Math.min(steps.length - 1, i + 1))}
                  className="btn btn-sm btn-primary rounded-pill px-3 fw-bold"
                  style={{ minHeight: 38 }}
                >
                  ถัดไป →
                </button>
              ) : (
                <button
                  type="button"
                  onClick={closeTour}
                  className="btn btn-sm btn-success rounded-pill px-3 fw-bold"
                  style={{ minHeight: 38 }}
                >
                  ✅ เข้าใจแล้ว
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
