'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  applyDentalPreset,
  computeOcclusionPairs,
  DECIDUOUS_LOWER,
  DECIDUOUS_SET,
  DECIDUOUS_UPPER,
  DENTAL_GUM_MAP,
  DENTAL_GUM_TYPES,
  DENTAL_ODONTOGRAM_PRESETS,
  DENTITION_MODES,
  getToothAnatomyType,
  PERMANENT_LOWER,
  PERMANENT_UPPER,
  TOOTH_STATUS_MAP,
  TOOTH_STATUSES,
} from '@/lib/dental-screening.mjs';

const VIEW_STORAGE_KEY = 'dental_odontogram_view_v1';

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

function layoutArch(teeth, cx, cy, rx, ry, startDeg, endDeg, isUpper) {
  const count = teeth.length;
  return teeth.map((tooth, idx) => {
    const t = count <= 1 ? 0.5 : idx / (count - 1);
    const deg = startDeg + (endDeg - startDeg) * t;
    const pos = polarPoint(cx, cy, rx, ry, deg);
    const labelPos = polarPoint(cx, cy, rx + 26, ry + 26, deg);
    const angle = isUpper ? deg - 270 : deg - 90;
    return { tooth, x: pos.x, y: pos.y, lx: labelPos.x, ly: labelPos.y, deg, angle };
  });
}

function layoutInnerArch(teeth, cx, cy, rx, ry, startDeg, endDeg, isUpper) {
  const count = teeth.length;
  return teeth.map((tooth, idx) => {
    const t = count <= 1 ? 0.5 : idx / (count - 1);
    const deg = startDeg + (endDeg - startDeg) * t;
    const pos = polarPoint(cx, cy, rx, ry, deg);
    const labelPos = polarPoint(cx, cy, rx - 22, ry - 22, deg);
    const angle = isUpper ? deg - 270 : deg - 90;
    return { tooth, x: pos.x, y: pos.y, lx: labelPos.x, ly: labelPos.y, deg, angle };
  });
}

function crownPathFor(anatomyType) {
  if (anatomyType === 'molar') {
    return 'M -12 -7 C -12 -13 -5 -14 0 -12 C 5 -14 12 -13 12 -7 C 13 -2 13 2 12 7 C 12 13 5 14 0 12 C -5 14 -12 13 -12 7 C -13 2 -13 -2 -12 -7 Z';
  }
  if (anatomyType === 'premolar') {
    return 'M -10 -5 C -10 -12 -4 -13 0 -12 C 4 -13 10 -12 10 -5 C 11 0 11 2 10 6 C 10 12 4 13 0 12 C -4 13 -10 12 -10 6 C -11 2 -11 0 -10 -5 Z';
  }
  if (anatomyType === 'canine') {
    return 'M 0 -14 C 5 -12 10 -6 9 3 C 8 10 4 13 0 13 C -4 13 -8 10 -9 3 C -10 -6 -5 -12 0 -14 Z';
  }
  return 'M -9 -10 C -9 -12 -6 -13 0 -13 C 6 -13 9 -12 9 -10 L 8 7 C 8 11 5 13 0 13 C -5 13 -8 11 -8 7 Z';
}

function ToothAnatomyGlyph({
  tooth,
  statusCode = 'S',
  scale = 1,
  isDeciduous = false,
  showUprightLabel = true,
  rotationDeg = 0,
}) {
  const anatomy = getToothAnatomyType(tooth);
  const path = crownPathFor(anatomy);

  let fill = isDeciduous ? '#fffbeb' : '#ffffff';
  let stroke = isDeciduous ? '#ca8a04' : '#64748b';
  let strokeWidth = 1.65;
  let strokeDasharray;
  let opacity = 1;

  if (statusCode === 'D') {
    fill = '#fee2e2'; stroke = '#dc2626'; strokeWidth = 2.1;
  } else if (statusCode === 'F') {
    fill = '#dbeafe'; stroke = '#2563eb'; strokeWidth = 2.1;
  } else if (statusCode === 'M') {
    fill = '#1e293b'; stroke = '#0f172a'; strokeWidth = 2;
  } else if (statusCode === 'E') {
    fill = '#f1f5f9'; stroke = '#64748b'; strokeWidth = 1.5; strokeDasharray = '3 2'; opacity = 0.78;
  } else if (statusCode === 'R') {
    fill = '#ffedd5'; stroke = '#ea580c'; strokeWidth = 2.1;
  } else if (statusCode === 'C') {
    fill = '#f3e8ff'; stroke = '#7c3aed'; strokeWidth = 2.8;
  } else if (statusCode === 'L') {
    fill = '#dcfce7'; stroke = '#16a34a'; strokeWidth = 2.1;
  } else if (statusCode === 'N') {
    fill = '#fef3c7'; stroke = '#d97706'; strokeWidth = 2; strokeDasharray = '3.5 2';
  } else if (statusCode === 'U') {
    fill = '#f8fafc'; stroke = '#cbd5e1'; strokeWidth = 1.5; strokeDasharray = '3 2.5'; opacity = 0.72;
  }

  const badgeText = TOOTH_STATUS_MAP[statusCode]?.badgeText || '';

  return (
    <g opacity={opacity}>
      <g transform={`scale(${scale}) rotate(${rotationDeg})`}>
        <path
          d={path}
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeDasharray={strokeDasharray}
          strokeLinejoin="round"
        />

        {statusCode === 'S' && anatomy === 'molar' && (
          <g stroke={isDeciduous ? '#d97706' : '#64748b'} strokeWidth="1.2" opacity="0.35" strokeLinecap="round" fill="none">
            <path d="M -6 0 L 6 0" />
            <path d="M 0 -6 L 0 6" />
          </g>
        )}
        {statusCode === 'S' && anatomy === 'premolar' && (
          <path d="M -5.5 0 L 5.5 0" stroke={isDeciduous ? '#d97706' : '#64748b'} strokeWidth="1.2" opacity="0.35" strokeLinecap="round" />
        )}
        {statusCode === 'S' && anatomy === 'canine' && (
          <path d="M 0 -8 L 0 6" stroke={isDeciduous ? '#d97706' : '#64748b'} strokeWidth="1.1" opacity="0.3" strokeLinecap="round" />
        )}
        {statusCode === 'S' && anatomy === 'incisor' && (
          <path d="M -5.5 -6 L 5.5 -6" stroke={isDeciduous ? '#d97706' : '#64748b'} strokeWidth="1.2" opacity="0.3" strokeLinecap="round" />
        )}

        {statusCode === 'C' && (
          <path d={path} fill="none" stroke="#c4b5fd" strokeWidth="1.2" transform="scale(0.76)" />
        )}
        {statusCode === 'D' && <circle cx="0" cy="0" r="6.2" fill="#dc2626" opacity="0.22" />}
        {statusCode === 'F' && <rect x="-6.5" y="-3.8" width="13" height="7.6" rx="3" fill="#2563eb" opacity="0.28" />}
        {statusCode === 'L' && (
          <g stroke="#16a34a" strokeWidth="2.4" opacity="0.45" strokeLinecap="round">
            <path d="M -6.5 0 L 6.5 0" />
            <path d="M 0 -6 L 0 6" />
          </g>
        )}
        {statusCode === 'R' && (
          <path
            d="M -7.5 -2 L -3.5 3 L 0 -3 L 3.5 3 L 7.5 -2"
            fill="none"
            stroke="#ea580c"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.55"
          />
        )}
        {(statusCode === 'M' || statusCode === 'E') && (
          <g
            stroke={statusCode === 'M' ? '#ffffff' : '#475569'}
            strokeWidth={statusCode === 'M' ? '2.6' : '2.2'}
            strokeLinecap="round"
          >
            <path d="M -6.5 -6.5 L 6.5 6.5" />
            <path d="M 6.5 -6.5 L -6.5 6.5" />
          </g>
        )}
      </g>

      {showUprightLabel && badgeText && statusCode !== 'M' && statusCode !== 'E' && (
        <text
          x="0"
          y={4 * scale}
          textAnchor="middle"
          fontSize={(badgeText.length > 1 ? 9.5 : 11.5) * scale}
          fontWeight="800"
          fill={TOOTH_STATUS_MAP[statusCode]?.textColor || '#0f172a'}
          pointerEvents="none"
        >
          {badgeText}
        </text>
      )}
    </g>
  );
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
  onApplyPreset,
  age,
  previousExamDate = '',
  onCopyPreviousExam,
}) {
  const [brushKind, setBrushKind] = useState('tooth'); // 'tooth' | 'gum'
  const [activeToothStatus, setActiveToothStatus] = useState('D');
  const [activeGumStatus, setActiveGumStatus] = useState(1);
  const [viewMode, setViewMode] = useState('arch'); // 'arch' | 'linear'
  const [showOcclusion, setShowOcclusion] = useState(() => Number(age) >= 60);
  const [occlusionTouched, setOcclusionTouched] = useState(false);
  const [swipePaintMode, setSwipePaintMode] = useState(false);
  const [dragPreviewMap, setDragPreviewMap] = useState(null);

  const dragRef = useRef({
    active: false,
    targetStatus: 'D',
    painted: new Set(),
    draftMap: null,
  });
  const suppressClickRef = useRef(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(VIEW_STORAGE_KEY);
      if (saved === 'arch' || saved === 'linear') {
        setViewMode(saved);
      } else if (window.innerWidth < 640) {
        setViewMode('linear');
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    if (!occlusionTouched) {
      setShowOcclusion(Number(age) >= 60);
    }
  }, [age, occlusionTouched]);

  const effectiveTeethMap = dragPreviewMap || teethMap;

  const endDrag = () => {
    if (!dragRef.current.active) return;
    const finalMap = dragRef.current.draftMap;
    dragRef.current.active = false;
    dragRef.current.draftMap = null;
    dragRef.current.painted.clear();
    setDragPreviewMap(null);
    if (finalMap) {
      onTeethChange?.(finalMap);
    }
    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 80);
  };

  useEffect(() => {
    const handleUp = () => endDrag();
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onTeethChange]);

  const startDrag = (tooth, e) => {
    if (brushKind !== 'tooth') return;
    const isMouseLeft = e.pointerType === 'mouse' && e.button === 0;
    if (!isMouseLeft && !swipePaintMode) return;
    const current = teethMap[tooth] || 'S';
    const targetStatus = current === activeToothStatus ? 'S' : activeToothStatus;
    const draftMap = { ...teethMap, [tooth]: targetStatus };
    dragRef.current = {
      active: true,
      targetStatus,
      painted: new Set([tooth]),
      draftMap,
    };
    setDragPreviewMap(draftMap);
  };

  const moveDrag = (e) => {
    if (!dragRef.current.active) return;
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-tooth]');
    const tooth = hit?.getAttribute?.('data-tooth');
    if (tooth && !dragRef.current.painted.has(tooth)) {
      dragRef.current.painted.add(tooth);
      const nextDraft = {
        ...dragRef.current.draftMap,
        [tooth]: dragRef.current.targetStatus,
      };
      dragRef.current.draftMap = nextDraft;
      setDragPreviewMap(nextDraft);
    }
  };

  const handleViewChange = (nextView) => {
    setViewMode(nextView);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, nextView);
    } catch {
      // ignore storage errors
    }
  };

  const showPermanent = mode === 'permanent' || mode === 'mixed';
  const showDeciduous = mode === 'deciduous' || mode === 'mixed';

  const occlusionPairs = useMemo(
    () => (showPermanent ? computeOcclusionPairs(effectiveTeethMap, mode) : []),
    [showPermanent, effectiveTeethMap, mode]
  );
  const matchedOcclusionCount = occlusionPairs.filter((p) => p.matched).length;

  const cx = 280;
  const upperCy = 278;
  const lowerCy = 322;

  const permUpperNodes = showPermanent
    ? layoutArch(PERMANENT_UPPER, cx, upperCy, 184, 192, 184, 356, true)
    : [];
  const permLowerNodes = showPermanent
    ? layoutArch(PERMANENT_LOWER, cx, lowerCy, 184, 192, 176, 4, false)
    : [];

  const permUpperByTooth = Object.fromEntries(permUpperNodes.map((n) => [n.tooth, n]));
  const permLowerByTooth = Object.fromEntries(permLowerNodes.map((n) => [n.tooth, n]));

  const decUpperNodes = showDeciduous
    ? mode === 'deciduous'
      ? layoutArch(DECIDUOUS_UPPER, cx, upperCy, 166, 172, 188, 352, true)
      : layoutInnerArch(DECIDUOUS_UPPER, cx, upperCy, 126, 132, 190, 350, true)
    : [];
  const decLowerNodes = showDeciduous
    ? mode === 'deciduous'
      ? layoutArch(DECIDUOUS_LOWER, cx, lowerCy, 166, 172, 172, 8, false)
      : layoutInnerArch(DECIDUOUS_LOWER, cx, lowerCy, 126, 132, 170, 10, false)
    : [];

  const sextants = [
    { id: '1', label: 'S1', name: 'บนขวา', path: arcPath(cx, upperCy, 236, 242, 184, 235, 1), labelPos: polarPoint(cx, upperCy, 258, 260, 210) },
    { id: '2', label: 'S2', name: 'บนหน้า', path: arcPath(cx, upperCy, 236, 242, 240, 300, 1), labelPos: polarPoint(cx, upperCy, 258, 260, 270) },
    { id: '3', label: 'S3', name: 'บนซ้าย', path: arcPath(cx, upperCy, 236, 242, 305, 356, 1), labelPos: polarPoint(cx, upperCy, 258, 260, 330) },
    { id: '6', label: 'S6', name: 'ล่างขวา', path: arcPath(cx, lowerCy, 236, 242, 176, 125, 0), labelPos: polarPoint(cx, lowerCy, 258, 260, 150) },
    { id: '5', label: 'S5', name: 'ล่างหน้า', path: arcPath(cx, lowerCy, 236, 242, 120, 60, 0), labelPos: polarPoint(cx, lowerCy, 258, 260, 90) },
    { id: '4', label: 'S4', name: 'ล่างซ้าย', path: arcPath(cx, lowerCy, 236, 242, 55, 4, 0), labelPos: polarPoint(cx, lowerCy, 258, 260, 30) },
  ];

  const handleToothTap = (tooth) => {
    if (suppressClickRef.current) return;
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

  const handlePresetClick = (presetKey) => {
    if (onApplyPreset) {
      onApplyPreset(presetKey);
      return;
    }
    const next = applyDentalPreset(presetKey, { teethMap, gumSextants, mode });
    if (next.mode !== mode) onModeChange?.(next.mode);
    onTeethChange?.(next.teethMap);
    onGumChange?.(next.gumSextants);
  };

  const visiblePresets = DENTAL_ODONTOGRAM_PRESETS.filter(
    (p) => !(p.key === 'no_wisdom' && mode === 'deciduous')
  );

  const renderArchTooth = (node, scale = 1.05, labelInside = false) => {
    const statusCode = effectiveTeethMap[node.tooth] || 'S';
    const meta = TOOTH_STATUS_MAP[statusCode] || TOOTH_STATUS_MAP.S;
    const isDeciduous = DECIDUOUS_SET.has(node.tooth);
    return (
      <g
        key={node.tooth}
        data-tooth={node.tooth}
        role="button"
        tabIndex={0}
        aria-label={`ซี่ ${node.tooth} สถานะ ${meta.shortLabel}`}
        onPointerDown={(e) => startDrag(node.tooth, e)}
        onClick={() => handleToothTap(node.tooth)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleToothTap(node.tooth);
          }
        }}
        style={{ cursor: 'pointer', touchAction: swipePaintMode ? 'none' : 'manipulation' }}
      >
        <circle cx={node.x} cy={node.y} r={17.5 * scale} fill="transparent" />
        <g transform={`translate(${node.x.toFixed(1)}, ${node.y.toFixed(1)})`}>
          <ToothAnatomyGlyph
            tooth={node.tooth}
            statusCode={statusCode}
            scale={scale}
            isDeciduous={isDeciduous}
            rotationDeg={node.angle}
          />
          {labelInside && statusCode === 'S' && (
            <text
              x="0"
              y="3.5"
              textAnchor="middle"
              fontSize="9.5"
              fontWeight="700"
              fill={isDeciduous ? '#92400e' : '#475569'}
              pointerEvents="none"
            >
              {node.tooth}
            </text>
          )}
        </g>
        {!labelInside && (
          <text
            x={node.lx}
            y={node.ly + 3.5}
            textAnchor="middle"
            fontSize="11"
            fontWeight="700"
            fill={isDeciduous ? '#92400e' : '#334155'}
            pointerEvents="none"
          >
            {node.tooth}
          </text>
        )}
      </g>
    );
  };

  const renderLinearToothButton = (tooth, labelPosition = 'top') => {
    const statusCode = effectiveTeethMap[tooth] || 'S';
    const meta = TOOTH_STATUS_MAP[statusCode] || TOOTH_STATUS_MAP.S;
    const isDeciduous = DECIDUOUS_SET.has(tooth);
    const numEl = (
      <span
        className="fw-bold"
        style={{
          fontSize: '0.68rem',
          lineHeight: 1,
          color: isDeciduous ? '#92400e' : '#334155',
        }}
      >
        {tooth}
      </span>
    );
    return (
      <button
        key={tooth}
        type="button"
        data-tooth={tooth}
        aria-label={`ซี่ ${tooth} สถานะ ${meta.shortLabel}`}
        onPointerDown={(e) => startDrag(tooth, e)}
        onClick={() => handleToothTap(tooth)}
        className="btn p-1 d-flex flex-column align-items-center justify-content-center gap-1 border-0 bg-transparent"
        style={{
          minHeight: 54,
          touchAction: swipePaintMode ? 'none' : 'manipulation',
          borderRadius: 10,
          backgroundColor: statusCode !== 'S' ? 'rgba(15, 23, 42, 0.03)' : undefined,
        }}
      >
        {labelPosition === 'top' && numEl}
        <svg viewBox="-17 -17 34 34" width="34" height="34" aria-hidden="true">
          <ToothAnatomyGlyph
            tooth={tooth}
            statusCode={statusCode}
            scale={1.08}
            isDeciduous={isDeciduous}
          />
        </svg>
        {labelPosition === 'bottom' && numEl}
      </button>
    );
  };

  const renderLinearGumBar = (ids) => (
    <div className="d-grid gap-1" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
      {ids.map((id) => {
        const sx = sextants.find((s) => s.id === id);
        const val = Number(gumSextants[id] ?? 0);
        const gMeta = DENTAL_GUM_MAP[val] || DENTAL_GUM_MAP[0];
        return (
          <button
            key={id}
            type="button"
            onClick={() => handleGumTap(id)}
            aria-label={`เหงือกส่วน ${sx.label} ${sx.name} สถานะ ${gMeta.name}`}
            className="btn btn-sm border d-flex align-items-center justify-content-center gap-1 px-1"
            style={{
              background: gMeta.bg,
              borderColor: gMeta.color,
              minHeight: 32,
              borderRadius: 10,
              fontSize: '.74rem',
              touchAction: 'manipulation',
            }}
          >
            <span
              style={{
                width: 9,
                height: 9,
                borderRadius: '50%',
                background: gMeta.color,
                display: 'inline-block',
                flexShrink: 0,
              }}
            />
            <span className="fw-bold text-dark">
              {sx.label}:{val}
            </span>
            <span className="text-muted d-none d-sm-inline">{sx.name}</span>
          </button>
        );
      })}
    </div>
  );

  const renderQuadrantRow = (teeth, labelPosition, title) => (
    <div>
      {title && (
        <div className="text-muted fw-semibold px-1 mb-1" style={{ fontSize: '.68rem' }}>
          {title}
        </div>
      )}
      <div
        className="d-grid"
        style={{
          gridTemplateColumns: `repeat(${teeth.length}, minmax(0, 1fr))`,
          gap: 2,
        }}
      >
        {teeth.map((t) => renderLinearToothButton(t, labelPosition))}
      </div>
    </div>
  );

  return (
    <div className="bg-white border rounded-4 p-2 p-md-3 shadow-sm">
      {/* Mode Switcher + View Switcher + Occlusion Toggle + Undo/Reset */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
        <div className="d-flex flex-wrap align-items-center gap-2">
          <div className="btn-group" role="group" aria-label="ชุดฟัน">
            {DENTITION_MODES.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => onModeChange?.(m.key)}
                className={`btn btn-sm fw-bold ${mode === m.key ? 'btn-primary text-white' : 'btn-outline-secondary'}`}
                style={{ minHeight: 34 }}
              >
                {m.short}
              </button>
            ))}
          </div>

          <div className="btn-group" role="group" aria-label="มุมมองผังฟัน">
            <button
              type="button"
              onClick={() => handleViewChange('arch')}
              className={`btn btn-sm fw-semibold ${viewMode === 'arch' ? 'btn-dark text-white' : 'btn-outline-secondary'}`}
              style={{ minHeight: 34 }}
            >
              ผังโค้ง
            </button>
            <button
              type="button"
              onClick={() => handleViewChange('linear')}
              className={`btn btn-sm fw-semibold ${viewMode === 'linear' ? 'btn-dark text-white' : 'btn-outline-secondary'}`}
              style={{ minHeight: 34 }}
            >
              แถวตรง (จิ้มง่าย)
            </button>
          </div>

          {showPermanent && (
            <button
              type="button"
              aria-pressed={showOcclusion}
              onClick={() => {
                setOcclusionTouched(true);
                setShowOcclusion((prev) => !prev);
              }}
              className={`btn btn-sm fw-semibold ${
                showOcclusion ? 'btn-success text-white' : 'btn-outline-success'
              }`}
              style={{ minHeight: 34, borderRadius: 999 }}
            >
              คู่สบ 8 คู่ ({matchedOcclusionCount}/8)
            </button>
          )}
        </div>

        <div className="d-flex gap-1">
          <button
            type="button"
            className="btn btn-sm btn-light border fw-semibold"
            style={{ minHeight: 34 }}
            disabled={!canUndo}
            onClick={onUndo}
          >
            ↩️ ย้อนกลับ
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline-danger fw-semibold"
            style={{ minHeight: 34 }}
            onClick={onReset}
          >
            รีเซ็ต
          </button>
        </div>
      </div>

      {/* Smart Age-Group Quick Presets + Copy Previous Exam */}
      <div className="d-flex flex-wrap align-items-center gap-1 mb-2 pb-2 border-bottom">
        <span className="small fw-bold text-muted me-1">ตั้งค่าด่วน:</span>
        {onCopyPreviousExam && (
          <button
            type="button"
            title="คัดลอกผังฟันและสภาวะเหงือกจากการตรวจครั้งก่อนมาอัปเดตต่อ (ยังคงวันที่ตรวจวันนี้)"
            onClick={onCopyPreviousExam}
            className="btn btn-sm btn-outline-info fw-bold"
            style={{ borderRadius: 999, fontSize: '.74rem', minHeight: 28, padding: '2px 10px' }}
          >
            📋 ดึงผังฟันเดิม ({previousExamDate})
          </button>
        )}
        {visiblePresets.map((preset) => {
          const highlight =
            (preset.key === 'edentulous' && Number(age) >= 60) ||
            (preset.key === 'child_6y' && Number(age) >= 5 && Number(age) <= 8) ||
            (preset.key === 'child_12y' && Number(age) >= 11 && Number(age) <= 13);
          return (
            <button
              key={preset.key}
              type="button"
              title={preset.description}
              onClick={() => handlePresetClick(preset.key)}
              className={`btn btn-sm fw-semibold ${
                highlight ? 'btn-outline-primary' : 'btn-light border text-dark'
              }`}
              style={{ borderRadius: 999, fontSize: '.74rem', minHeight: 28, padding: '2px 10px' }}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {/* Tooth Status Palette + Swipe-to-Paint Toggle */}
      <div className="mb-2">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-1 mb-1">
          <div className="small fw-bold text-dark">
            1. เลือกสถานะฟัน แล้วแตะที่ซี่ฟัน:
          </div>
          <button
            type="button"
            aria-pressed={swipePaintMode}
            onClick={() => setSwipePaintMode((prev) => !prev)}
            className={`btn btn-sm fw-semibold py-0 px-2 ${
              swipePaintMode ? 'btn-warning text-dark shadow-sm' : 'btn-outline-secondary'
            }`}
            style={{ fontSize: '.74rem', minHeight: 26, borderRadius: 999 }}
          >
            🖌️ ลากนิ้วระบาย: {swipePaintMode ? 'เปิด' : 'ปิด'}
          </button>
        </div>
        {swipePaintMode && (
          <div className="alert alert-warning py-1 px-2 small mb-2" style={{ fontSize: '.74rem' }}>
            โหมดลากนิ้วระบายเปิดอยู่ — ลากผ่านหลายซี่ได้เลย (ปิดโหมดนี้หากต้องการเลื่อนหน้าจอ)
          </div>
        )}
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
            2. เลือกสภาวะเหงือก (แตะ S1–S6):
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

      {/* View Mode Body with pointer drag handlers */}
      <div
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        style={swipePaintMode ? { touchAction: 'none', userSelect: 'none' } : { userSelect: 'none' }}
      >
        {viewMode === 'arch' ? (
          <div className="text-center mt-2" style={{ overflow: 'hidden' }}>
            <svg
              viewBox="0 0 560 600"
              style={{ width: '100%', maxWidth: 470, height: 'auto', display: 'block', margin: '0 auto', userSelect: 'none' }}
              role="group"
              aria-label="ผังฟัน Odontogram แบบโค้ง"
            >
              {/* Quadrant watermarks */}
              <text x="16" y="42" fontSize="11" fontWeight="700" fill="#cbd5e1">Q1 บนขวา</text>
              <text x="478" y="42" fontSize="11" fontWeight="700" fill="#cbd5e1">Q2 บนซ้าย</text>
              <text x="16" y="572" fontSize="11" fontWeight="700" fill="#cbd5e1">Q4 ล่างขวา</text>
              <text x="474" y="572" fontSize="11" fontWeight="700" fill="#cbd5e1">Q3 ล่างซ้าย</text>

              {/* Left/Right orientation cues */}
              <text x="16" y="304" fontSize="12" fontWeight="700" fill="#94a3b8">ขวา (R)</text>
              <text x="502" y="304" fontSize="12" fontWeight="700" fill="#94a3b8">ซ้าย (L)</text>

              {/* Midline dashed guide */}
              <line x1={cx} y1="60" x2={cx} y2="540" stroke="#e2e8f0" strokeWidth="1.5" strokeDasharray="5 5" />
              <line x1="65" y1="300" x2="495" y2="300" stroke="#e2e8f0" strokeWidth="1.5" strokeDasharray="5 5" />

              {/* Posterior Occlusion Connector Lines (8 pairs) */}
              {showOcclusion && showPermanent && occlusionPairs.map((pair) => {
                const up = permUpperByTooth[pair.upper];
                const lo = permLowerByTooth[pair.lower];
                if (!up || !lo) return null;
                return (
                  <line
                    key={`${pair.upper}-${pair.lower}`}
                    x1={up.x.toFixed(1)}
                    y1={up.y.toFixed(1)}
                    x2={lo.x.toFixed(1)}
                    y2={lo.y.toFixed(1)}
                    stroke={pair.matched ? '#10b981' : '#cbd5e1'}
                    strokeWidth={pair.matched ? 3 : 1.5}
                    strokeDasharray={pair.matched ? undefined : '4 4'}
                    opacity={pair.matched ? 0.65 : 0.7}
                    pointerEvents="none"
                  />
                );
              })}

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
              {permUpperNodes.map((n) => renderArchTooth(n, 1.06, false))}
              {permLowerNodes.map((n) => renderArchTooth(n, 1.06, false))}

              {/* Deciduous teeth */}
              {decUpperNodes.map((n) =>
                renderArchTooth(n, mode === 'deciduous' ? 1.24 : 0.88, mode === 'mixed')
              )}
              {decLowerNodes.map((n) =>
                renderArchTooth(n, mode === 'deciduous' ? 1.24 : 0.88, mode === 'mixed')
              )}

              {/* Center whole-arch quick buttons */}
              <g
                role="button"
                tabIndex={0}
                aria-label={`กำหนดฟันบนทั้งปากเป็น ${TOOTH_STATUS_MAP[activeToothStatus]?.shortLabel}`}
                onClick={() => paintArch('upper')}
                style={{ cursor: 'pointer' }}
              >
                <rect x="206" y="252" width="148" height="36" rx="18" fill="#f8fafc" stroke="#94a3b8" strokeWidth="1.5" />
                <text x="280" y="274" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="#334155">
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
                <rect x="206" y="312" width="148" height="36" rx="18" fill="#f8fafc" stroke="#94a3b8" strokeWidth="1.5" />
                <text x="280" y="334" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="#334155">
                  ฟันล่างทั้งปาก ({TOOTH_STATUS_MAP[activeToothStatus]?.shortLabel})
                </text>
              </g>
            </svg>
          </div>
        ) : (
          <div className="d-flex flex-column gap-2 mt-2" role="group" aria-label="ผังฟัน Odontogram แบบแถวตรง">
            {renderLinearGumBar(['1', '2', '3'])}

            <div className="border rounded-3 p-2" style={{ background: '#f8fafc' }}>
              <div className="d-flex justify-content-between align-items-center mb-1">
                <span className="small fw-bold text-secondary">ขวา (R) — ฟันบน</span>
                <span className="small fw-bold text-secondary">ซ้าย (L)</span>
              </div>

              {showPermanent && (
                <div className="row g-2">
                  <div className="col-12 col-md-6">
                    {renderQuadrantRow(PERMANENT_UPPER.slice(0, 8), 'top', 'Q1 บนขวา (18–11)')}
                  </div>
                  <div className="col-12 col-md-6">
                    {renderQuadrantRow(PERMANENT_UPPER.slice(8, 16), 'top', 'Q2 บนซ้าย (21–28)')}
                  </div>
                </div>
              )}

              {showDeciduous && (
                <div
                  className={`${showPermanent ? 'mt-2 pt-2 border-top' : ''} rounded-3 px-1 py-1`}
                  style={{ background: '#fffbeb' }}
                >
                  <div className="small fw-bold mb-1 text-center" style={{ color: '#92400e', fontSize: '.72rem' }}>
                    ฟันน้ำนมบน (55–51 | 61–65)
                  </div>
                  <div className="row g-1">
                    <div className="col-12 col-sm-6">
                      {renderQuadrantRow(DECIDUOUS_UPPER.slice(0, 5), 'top')}
                    </div>
                    <div className="col-12 col-sm-6">
                      {renderQuadrantRow(DECIDUOUS_UPPER.slice(5, 10), 'top')}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Occlusion Pairs Pill Row in Linear View */}
            {showOcclusion && showPermanent && (
              <div className="border rounded-3 p-2 text-center" style={{ background: '#f0fdf4' }}>
                <div className="small fw-bold text-success mb-1">
                  คู่สบฟันหลัง: {matchedOcclusionCount} / 8 คู่
                  {Number(age) >= 60 && (
                    <span
                      className={`badge ms-2 ${
                        matchedOcclusionCount >= 4 ? 'bg-success' : 'bg-danger'
                      }`}
                    >
                      {matchedOcclusionCount >= 4 ? 'ผ่านเกณฑ์ ≥4 คู่' : 'ต่ำกว่าเกณฑ์ 4 คู่'}
                    </span>
                  )}
                </div>
                <div className="d-flex flex-wrap justify-content-center gap-1">
                  {occlusionPairs.map((pair) => (
                    <span
                      key={`${pair.upper}-${pair.lower}`}
                      className={`badge ${
                        pair.matched
                          ? 'bg-success-subtle text-success border border-success-subtle'
                          : 'bg-light text-muted border'
                      }`}
                      style={{ fontSize: '.7rem' }}
                    >
                      {pair.upper}-{pair.lower} {pair.matched ? '✓' : '—'}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Whole-arch Quick Bar */}
            <div className="d-flex flex-wrap justify-content-center gap-2 py-1">
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary rounded-pill px-3 fw-semibold"
                onClick={() => paintArch('upper')}
              >
                ฟันบนทั้งปาก ({TOOTH_STATUS_MAP[activeToothStatus]?.shortLabel})
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary rounded-pill px-3 fw-semibold"
                onClick={() => paintArch('lower')}
              >
                ฟันล่างทั้งปาก ({TOOTH_STATUS_MAP[activeToothStatus]?.shortLabel})
              </button>
            </div>

            <div className="border rounded-3 p-2" style={{ background: '#f8fafc' }}>
              {showDeciduous && (
                <div
                  className={`${showPermanent ? 'mb-2 pb-2 border-bottom' : ''} rounded-3 px-1 py-1`}
                  style={{ background: '#fffbeb' }}
                >
                  <div className="small fw-bold mb-1 text-center" style={{ color: '#92400e', fontSize: '.72rem' }}>
                    ฟันน้ำนมล่าง (85–81 | 71–75)
                  </div>
                  <div className="row g-1">
                    <div className="col-12 col-sm-6">
                      {renderQuadrantRow(DECIDUOUS_LOWER.slice(0, 5), 'bottom')}
                    </div>
                    <div className="col-12 col-sm-6">
                      {renderQuadrantRow(DECIDUOUS_LOWER.slice(5, 10), 'bottom')}
                    </div>
                  </div>
                </div>
              )}

              {showPermanent && (
                <div className="row g-2">
                  <div className="col-12 col-md-6">
                    {renderQuadrantRow(PERMANENT_LOWER.slice(0, 8), 'bottom', 'Q4 ล่างขวา (48–41)')}
                  </div>
                  <div className="col-12 col-md-6">
                    {renderQuadrantRow(PERMANENT_LOWER.slice(8, 16), 'bottom', 'Q3 ล่างซ้าย (31–38)')}
                  </div>
                </div>
              )}

              <div className="d-flex justify-content-between align-items-center mt-1">
                <span className="small fw-bold text-secondary">ขวา (R) — ฟันล่าง</span>
                <span className="small fw-bold text-secondary">ซ้าย (L)</span>
              </div>
            </div>

            {renderLinearGumBar(['6', '5', '4'])}
          </div>
        )}
      </div>

      <div className="small text-muted text-center mt-2">
        แตะซี่ฟันซ้ำเพื่อกลับเป็น &ldquo;ฟันดี&rdquo; • แตะ S1–S6 เพื่อเปลี่ยนสภาวะเหงือก • ลากเมาส์หรือเปิดโหมดลากนิ้วเพื่อระบายหลายซี่
        {mode === 'mixed' && ' • พื้นสีครีมอ่อน = ฟันน้ำนม'}
      </div>
    </div>
  );
}
