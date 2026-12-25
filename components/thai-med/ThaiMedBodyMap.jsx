'use client';
import { THAI_MED_BODY_ZONES } from '@/lib/thai-med-service.mjs';

export default function ThaiMedBodyMap({ selectedKey = 'shoulder', onSelect }) {
  const activeZone =
    THAI_MED_BODY_ZONES.find((z) => z.key === selectedKey) || THAI_MED_BODY_ZONES[0];

  return (
    <div className="row g-2 align-items-center">
      {/* Compact SVG Body Silhouette */}
      <div className="col-12 col-sm-5 text-center">
        <div
          className="border rounded-4 p-2 mx-auto"
          style={{ background: '#f0fdfa', maxWidth: 210 }}
        >
          <svg
            viewBox="0 0 200 300"
            width="100%"
            style={{ maxWidth: 165, height: 'auto', display: 'block', margin: '0 auto' }}
            role="group"
            aria-label="ผังร่างกายเลือกตำแหน่งปวด"
          >
            {/* Simple friendly silhouette */}
            <circle cx="100" cy="30" r="18" fill="#ccfbf1" stroke="#0f766e" strokeWidth="2" />
            <rect x="92" y="48" width="16" height="10" rx="4" fill="#ccfbf1" stroke="#0f766e" strokeWidth="1.5" />
            {/* Torso */}
            <path
              d="M 68 62 Q 100 54 132 62 L 128 152 Q 100 160 72 152 Z"
              fill="#ccfbf1"
              stroke="#0f766e"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            {/* Arms */}
            <path
              d="M 68 64 L 46 138 Q 45 148 54 150 Q 62 150 66 138 L 74 96"
              fill="#ccfbf1"
              stroke="#0f766e"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <path
              d="M 132 64 L 154 138 Q 155 148 146 150 Q 138 150 134 138 L 126 96"
              fill="#ccfbf1"
              stroke="#0f766e"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            {/* Legs */}
            <path
              d="M 74 152 L 72 268 Q 72 280 84 280 Q 94 280 94 268 L 98 176 L 102 176 L 106 268 Q 106 280 116 280 Q 128 280 128 268 L 126 152 Z"
              fill="#ccfbf1"
              stroke="#0f766e"
              strokeWidth="2"
              strokeLinejoin="round"
            />

            {/* Interactive Hotspots */}
            {THAI_MED_BODY_ZONES.map((zone) => {
              const active = zone.key === activeZone.key;
              return (
                <g
                  key={zone.key}
                  role="button"
                  tabIndex={0}
                  aria-label={`ตำแหน่ง ${zone.label}`}
                  onClick={() => onSelect?.(zone)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelect?.(zone);
                    }
                  }}
                  style={{ cursor: 'pointer', touchAction: 'manipulation' }}
                >
                  {active && (
                    <circle
                      cx={zone.cx}
                      cy={zone.cy}
                      r="17"
                      fill="#dc2626"
                      opacity="0.22"
                    />
                  )}
                  <circle
                    cx={zone.cx}
                    cy={zone.cy}
                    r={active ? 10 : 7.5}
                    fill={active ? '#dc2626' : '#ffffff'}
                    stroke={active ? '#991b1b' : '#0f766e'}
                    strokeWidth={active ? 2.5 : 2}
                  />
                  {active && (
                    <circle cx={zone.cx} cy={zone.cy} r="3.5" fill="#ffffff" pointerEvents="none" />
                  )}
                </g>
              );
            })}
          </svg>
          <div className="small fw-bold text-success mt-1">
            ตำแหน่งที่เลือก: {activeZone.label}
          </div>
        </div>
      </div>

      {/* Quick-Tap Zone Buttons + Auto Code Preview */}
      <div className="col-12 col-sm-7">
        <div className="small fw-bold text-dark mb-1">
          แตะรูปคนหรือเลือกตำแหน่งปวดยอดนิยม:
        </div>
        <div
          className="d-grid gap-2 mb-2"
          style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
        >
          {THAI_MED_BODY_ZONES.map((zone) => {
            const active = zone.key === activeZone.key;
            return (
              <button
                key={zone.key}
                type="button"
                aria-pressed={active}
                onClick={() => onSelect?.(zone)}
                className={`btn btn-sm text-start fw-semibold ${
                  active ? 'btn-danger text-white shadow-sm' : 'btn-outline-secondary bg-white'
                }`}
                style={{ minHeight: 40, borderRadius: 10, fontSize: '.82rem' }}
              >
                <div>{active ? '📍 ' : ''}{zone.label}</div>
                <div className={active ? 'opacity-75' : 'text-muted'} style={{ fontSize: '.68rem' }}>
                  {zone.icd10Primary} / {zone.icd10ThaiMed}
                </div>
              </button>
            );
          })}
        </div>
        <div className="p-2 rounded-3 bg-light border small">
          <div className="d-flex flex-wrap gap-1 align-items-center">
            <span className="fw-bold text-secondary">จับคู่อัตโนมัติ:</span>
            <span className="badge bg-primary-subtle text-primary border border-primary-subtle">
              Type 1: {activeZone.icd10Primary}
            </span>
            <span className="badge bg-success-subtle text-success border border-success-subtle">
              Type 4: {activeZone.icd10ThaiMed}
            </span>
            <span className="badge bg-white text-dark border">
              อวัยวะ {activeZone.organId}: {activeZone.organName}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
