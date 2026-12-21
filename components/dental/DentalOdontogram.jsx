'use client';
import { useState } from 'react';
import {
  DECIDUOUS_LOWER,
  DECIDUOUS_UPPER,
  DENTAL_GUM_MAP,
  DENTAL_GUM_TYPES,
  DENTITION_MODES,
  PERMANENT_LOWER,
  PERMANENT_UPPER,
  TOOTH_STATUS_MAP,
  TOOTH_STATUSES,
} from '@/lib/dental-screening.mjs';

function polarPoint(cx, cy, rx, ry, deg) {
  const rad = (deg * Math.PI) / 180;
  return {
    x: cx + rx * Math.cos(rad),
    y: cy + ry * Math.sin(rad),
  };
}

function arcPath(cx, cy, rx, ry, startDeg, endDeg, sweepFlag = 1) {
  const s = polarPoint(cx, cy, rx, ry, startDeg);
  const e = polarPoint(cx, cy, rx, ry, endDeg);
  return `M ${s.x.toFixed(1)} ${s.y.toFixed(1)} A ${rx} ${ry} 0 0 ${sweepFlag} ${e.x.toFixed(1)} ${e.y.toFixed(1)}`;
}

function layoutArch(teeth, cx, cy, rx, ry, startDeg, endDeg) {
  const count = teeth.length;
  return teeth.map((tooth, idx) => {
    const t = count <= 1 ? 0.5 : idx / (count - 1);
    const deg = startDeg + (endDeg - startDeg) * t;
    const pos = polarPoint(cx, cy, rx, ry, deg);
    const labelPos = polarPoint(cx, cy, rx + 24, ry + 24, deg);
    return { tooth, x: pos.x, y: pos.y, lx: labelPos.x, ly: labelPos.y, deg };
  });
}

function layoutInnerArch(teeth, cx, cy, rx, ry, startDeg, endDeg) {
  const count = teeth.length;
  return teeth.map((tooth, idx) => {
    const t = count <= 1 ? 0.5 : idx / (count - 1);
    const deg = startDeg + (endDeg - startDeg) * t;
    const pos = polarPoint(cx, cy, rx, ry, deg);
    const labelPos = polarPoint(cx, cy, rx - 21, ry - 21, deg);
    return { tooth, x: pos.x, y: pos.y, lx: labelPos.x, ly: labelPos.y, deg };
  });
}

export default function DentalOdontogram({
  mode = 'permanent',
  onModeChange,
  teethMap = {},
  gumSextants = {},
  onTeethChange,
  onGumChange,
  onUndo,
  canUndo = false,
  onReset,
}) {
  const [brushKind, setBrushKind] = useState('tooth'); // 'tooth' | 'gum'
  const [activeToothStatus, setActiveToothStatus] = useState('D');
  const [activeGumStatus, setActiveGumStatus] = useState(1);

  const showPermanent = mode === 'permanent' || mode === 'mixed';
  const showDeciduous = mode === 'deciduous' || mode === 'mixed';

  const cx = 280;
  const upperCy = 278;
  const lowerCy = 322;

  const permUpperNodes = showPermanent
    ? layoutArch(PERMANENT_UPPER, cx, upperCy, 184, 192, 184, 356)
    : [];
  const permLowerNodes = showPermanent
    ? layoutArch(PERMANENT_LOWER, cx, lowerCy, 184, 192, 176, 4)
    : [];

  const decUpperNodes = showDeciduous
    ? mode === 'deciduous'
      ? layoutArch(DECIDUOUS_UPPER, cx, upperCy, 166, 172, 188, 352)
      : layoutInnerArch(DECIDUOUS_UPPER, cx, upperCy, 128, 134, 190, 350)
    : [];
  const decLowerNodes = showDeciduous
    ? mode === 'deciduous'
      ? layoutArch(DECIDUOUS_LOWER, cx, lowerCy, 166, 172, 172, 8)
      : layoutInnerArch(DECIDUOUS_LOWER, cx, lowerCy, 128, 134, 170, 10)
    : [];

  const sextants = [
    { id: '1', label: 'S1', path: arcPath(cx, upperCy, 234, 240, 184, 235, 1), labelPos: polarPoint(cx, upperCy, 256, 258, 210) },
    { id: '2', label: 'S2', path: arcPath(cx, upperCy, 234, 240, 240, 300, 1), labelPos: polarPoint(cx, upperCy, 256, 258, 270) },
    { id: '3', label: 'S3', path: arcPath(cx, upperCy, 234, 240, 305, 356, 1), labelPos: polarPoint(cx, upperCy, 256, 258, 330) },
    { id: '6', label: 'S6', path: arcPath(cx, lowerCy, 234, 240, 176, 125, 0), labelPos: polarPoint(cx, lowerCy, 256, 258, 150) },
    { id: '5', label: 'S5', path: arcPath(cx, lowerCy, 234, 240, 120, 60, 0), labelPos: polarPoint(cx, lowerCy, 256, 258, 90) },
    { id: '4', label: 'S4', path: arcPath(cx, lowerCy, 234, 240, 55, 4, 0), labelPos: polarPoint(cx, lowerCy, 256, 258, 30) },
  ];

  const handleToothTap = (tooth) => {
    if (brushKind !== 'tooth') return;
    const current = teethMap[tooth] || 'S';
    const nextStatus = current === activeToothStatus ? 'S' : activeToothStatus;
    onTeethChange?.({ ...teethMap, [tooth]: nextStatus });
  };

  const handleGumTap = (sextantId) => {
    if (brushKind === 'gum') {
      const current = Number(gumSextants[sextantId] ?? 0);
      const next = current === activeGumStatus ? 0 : activeGumStatus;
      onGumChange?.({ ...gumSextants, [sextantId]: next });
      return;
    }
    // Convenience: tapping sextant arc while in tooth mode cycles gum status smoothly
    const order = [0, 1, 2, 5, 3, 4, 9];
    const current = Number(gumSextants[sextantId] ?? 0);
    const next = order[(order.indexOf(current) + 1) % order.length];
    onGumChange?.({ ...gumSextants, [sextantId]: next });
  };

  const paintArch = (half) => {
    const next = { ...teethMap };
    const targets = [];
    if (half === 'upper') {
      if (showPermanent) targets.push(...PERMANENT_UPPER);
      if (showDeciduous) targets.push(...DECIDUOUS_UPPER);
    } else {
      if (showPermanent) targets.push(...PERMANENT_LOWER);
      if (showDeciduous) targets.push(...DECIDUOUS_LOWER);
    }
    for (const t of targets) {
      next[t] = activeToothStatus;
    }
    onTeethChange?.(next);
  };

  const setAllGumNormal = () => {
    onGumChange?.({ '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0 });
  };

  const renderTooth = (node, radius, labelInside = false) => {
    const statusCode = teethMap[node.tooth] || 'S';
    const meta = TOOTH_STATUS_MAP[statusCode] || TOOTH_STATUS_MAP.S;
    return (
      <g
        key={node.tooth}
        role="button"
        tabIndex={0}
        aria-label={`ซี่ ${node.tooth} สถานะ ${meta.shortLabel}`}
        onClick={() => handleToothTap(node.tooth)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleToothTap(node.tooth);
          }
        }}
        style={{ cursor: 'pointer', touchAction: 'manipulation' }}
      >
        <circle
          cx={node.x}
          cy={node.y}
          r={radius}
          fill={meta.fillColor}
          stroke={meta.strokeColor}
          strokeWidth={statusCode === 'S' ? 1.8 : 2.6}
        />
        {meta.badgeText ? (
          <text
            x={node.x}
            y={node.y + 4.5}
            textAnchor="middle"
            fontSize={meta.badgeText.length > 1 ? 10 : 12.5}
            fontWeight="800"
            fill={meta.textColor}
            pointerEvents="none"
          >
            {meta.badgeText}
          </text>
        ) : labelInside ? (
          <text
            x={node.x}
            y={node.y + 3.8}
            textAnchor="middle"
            fontSize="10.5"
            fontWeight="600"
            fill="#475569"
            pointerEvents="none"
          >
            {node.tooth}
          </text>
        ) : null}
        {!labelInside && (
          <text
            x={node.lx}
            y={node.ly + 3.5}
            textAnchor="middle"
            fontSize="11"
            fontWeight="700"
            fill="#334155"
            pointerEvents="none"
          >
            {node.tooth}
          </text>
        )}
      </g>
    );
  };

  return (
    <div className="bg-white border rounded-4 p-2 p-md-3 shadow-sm">
      {/* Mode Switcher + Undo/Reset */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div className="btn-group flex-wrap" role="group" aria-label="ชุดฟัน">
          {DENTITION_MODES.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => onModeChange?.(m.key)}
              className={`btn btn-sm fw-bold ${mode === m.key ? 'btn-primary text-white' : 'btn-outline-secondary'}`}
              style={{ minHeight: 36 }}
            >
              {m.short}
            </button>
          ))}
        </div>
        <div className="d-flex gap-1">
          <button
            type="button"
            className="btn btn-sm btn-light border fw-semibold"
            style={{ minHeight: 36 }}
            disabled={!canUndo}
            onClick={onUndo}
          >
            ↩️ ย้อนกลับ
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline-danger fw-semibold"
            style={{ minHeight: 36 }}
            onClick={onReset}
          >
            รีเซ็ต
          </button>
        </div>
      </div>

      {/* Tooth Status Palette */}
      <div className="mb-2">
        <div className="small fw-bold text-dark mb-1">
          1. เลือกสถานะฟัน แล้วแตะที่ซี่ฟัน:
        </div>
        <div className="d-flex flex-wrap gap-1">
          {TOOTH_STATUSES.map((st) => {
            const active = brushKind === 'tooth' && activeToothStatus === st.code;
            return (
              <button
                key={st.code}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setBrushKind('tooth');
                  setActiveToothStatus(st.code);
                }}
                className={`btn btn-sm fw-semibold d-inline-flex align-items-center gap-1 ${
                  active ? 'btn-dark text-white shadow-sm' : 'btn-light border text-dark'
                }`}
                style={{ minHeight: 34, borderRadius: 999, fontSize: '.78rem' }}
              >
                <span
                  style={{
                    width: 11,
                    height: 11,
                    borderRadius: '50%',
                    background: st.fillColor,
                    border: `2px solid ${st.strokeColor}`,
                    display: 'inline-block',
                  }}
                />
                <span>{st.shortLabel}</span>
                {st.badgeText && <span className="opacity-75">({st.badgeText})</span>}
              </button>
            );
          })}
        </div>
      </div>

      {/* Gum Sextant Palette */}
      <div className="mb-2 pt-2 border-top">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-1 mb-1">
          <div className="small fw-bold text-dark">
            2. เลือกสภาวะเหงือก (แตะโค้ง S1–S6):
          </div>
          <button
            type="button"
            className="btn btn-sm btn-outline-success py-0 px-2"
            style={{ fontSize: '.74rem', minHeight: 26 }}
            onClick={setAllGumNormal}
          >
            เหงือกปกติทั้งหมด
          </button>
        </div>
        <div className="d-flex flex-wrap gap-1">
          {DENTAL_GUM_TYPES.map((g) => {
            const active = brushKind === 'gum' && activeGumStatus === g.id;
            return (
              <button
                key={g.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setBrushKind('gum');
                  setActiveGumStatus(g.id);
                }}
                className={`btn btn-sm fw-semibold d-inline-flex align-items-center gap-1 ${
                  active ? 'btn-success text-white shadow-sm' : 'btn-light border text-dark'
                }`}
                style={{ minHeight: 32, borderRadius: 999, fontSize: '.76rem' }}
              >
                <span
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    background: g.color,
                    display: 'inline-block',
                  }}
                />
                <span>
                  {g.short} ({g.id})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Curved SVG Dental Arch */}
      <div className="text-center mt-2" style={{ overflow: 'hidden' }}>
        <svg
          viewBox="0 0 560 600"
          style={{ width: '100%', maxWidth: 460, height: 'auto', display: 'block', margin: '0 auto', userSelect: 'none' }}
          role="group"
          aria-label="ผังฟัน Odontogram"
        >
          {/* Left/Right orientation cues */}
          <text x="20" y="304" fontSize="12" fontWeight="700" fill="#94a3b8">ขวา (R)</text>
          <text x="502" y="304" fontSize="12" fontWeight="700" fill="#94a3b8">ซ้าย (L)</text>

          {/* Midline dashed guide */}
          <line x1={cx} y1="60" x2={cx} y2="540" stroke="#e2e8f0" strokeWidth="1.5" strokeDasharray="5 5" />
          <line x1="65" y1="300" x2="495" y2="300" stroke="#e2e8f0" strokeWidth="1.5" strokeDasharray="5 5" />

          {/* Sextant CPI Arcs (S1-S6) */}
          {sextants.map((sx) => {
            const val = Number(gumSextants[sx.id] ?? 0);
            const gMeta = DENTAL_GUM_MAP[val] || DENTAL_GUM_MAP[0];
            return (
              <g
                key={sx.id}
                role="button"
                tabIndex={0}
                aria-label={`เหงือกส่วน ${sx.label} สถานะ ${gMeta.name}`}
                onClick={() => handleGumTap(sx.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleGumTap(sx.id);
                  }
                }}
                style={{ cursor: 'pointer', touchAction: 'manipulation' }}
              >
                <path
                  d={sx.path}
                  fill="none"
                  stroke={gMeta.color}
                  strokeWidth="12"
                  strokeLinecap="round"
                  opacity="0.88"
                />
                <text
                  x={sx.labelPos.x}
                  y={sx.labelPos.y + 4}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="800"
                  fill={val === 0 ? '#047857' : val === 9 ? '#64748b' : '#b91c1c'}
                  pointerEvents="none"
                >
                  {sx.label}:{val}
                </text>
              </g>
            );
          })}

          {/* Permanent teeth */}
          {permUpperNodes.map((n) => renderTooth(n, 15.5, false))}
          {permLowerNodes.map((n) => renderTooth(n, 15.5, false))}

          {/* Deciduous teeth */}
          {decUpperNodes.map((n) =>
            renderTooth(n, mode === 'deciduous' ? 19 : 13.5, mode === 'mixed')
          )}
          {decLowerNodes.map((n) =>
            renderTooth(n, mode === 'deciduous' ? 19 : 13.5, mode === 'mixed')
          )}

          {/* Center whole-arch quick buttons */}
          <g
            role="button"
            tabIndex={0}
            aria-label={`กำหนดฟันบนทั้งปากเป็น ${TOOTH_STATUS_MAP[activeToothStatus]?.shortLabel}`}
            onClick={() => paintArch('upper')}
            style={{ cursor: 'pointer' }}
          >
            <rect x="208" y="252" width="144" height="36" rx="18" fill="#f8fafc" stroke="#94a3b8" strokeWidth="1.5" />
            <text x="280" y="274" textAnchor="middle" fontSize="13" fontWeight="700" fill="#334155">
              ฟันบนทั้งปาก ({TOOTH_STATUS_MAP[activeToothStatus]?.shortLabel})
            </text>
          </g>
          <g
            role="button"
            tabIndex={0}
            aria-label={`กำหนดฟันล่างทั้งปากเป็น ${TOOTH_STATUS_MAP[activeToothStatus]?.shortLabel}`}
            onClick={() => paintArch('lower')}
            style={{ cursor: 'pointer' }}
          >
            <rect x="208" y="312" width="144" height="36" rx="18" fill="#f8fafc" stroke="#94a3b8" strokeWidth="1.5" />
            <text x="280" y="334" textAnchor="middle" fontSize="13" fontWeight="700" fill="#334155">
              ฟันล่างทั้งปาก ({TOOTH_STATUS_MAP[activeToothStatus]?.shortLabel})
            </text>
          </g>
        </svg>
        <div className="small text-muted mt-1">
          แตะซี่ฟันซ้ำเพื่อกลับเป็น &ldquo;ฟันดี&rdquo; • แตะโค้ง S1–S6 รอบนอกเพื่อเปลี่ยนสภาวะเหงือก
        </div>
      </div>
    </div>
  );
}
