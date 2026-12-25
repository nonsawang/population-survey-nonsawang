'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import TopBar from '@/components/TopBar';
import CardReaderSourceBar from '@/components/CardReaderSourceBar';
import HosxpLookupModal from '@/components/HosxpLookupModal';
import DentalOdontogram from '@/components/dental/DentalOdontogram';
import { useAuth } from '@/lib/auth';
import { VALID_MOOS, validateCID } from '@/lib/utils';
import { getSavedCardSource, readCardWithSource } from '@/lib/eform-card.mjs';
import {
  applyDentalPreset,
  buildDentalPrintHtml,
  computeDentalSummary,
  createDefaultAdviceFlags,
  createDefaultGumSextants,
  createDefaultTeethMap,
  defaultDentitionMode,
  defaultDtmainCodes,
  DENTAL_CARE_TEXT_PRESETS,
  DENTAL_CARE_TYPES,
  DENTAL_GUM_MAP,
  DENTAL_NPROSTHESIS_TYPES,
  DENTAL_SCHOOL_CLASSES,
  DENTAL_SCHOOL_TYPES,
  DENTAL_SERVICE_PLACES,
  DENTURE_TYPES,
  HOSXP_ADVICE_OPTIONS,
  HOSXP_DTTM_PRESETS,
  inferDentalCareTypeId,
  normalizeAdviceFlags,
  normalizeGumSextants,
  normalizeTeethMap,
  PP_SPECIAL_ORAL_OPTIONS,
} from '@/lib/dental-screening.mjs';

function bangkokToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

const SYNC_BADGE = {
  draft: { cls: 'bg-secondary-subtle text-secondary-emphasis', label: 'ฉบับร่าง' },
  approved: { cls: 'bg-info-subtle text-info-emphasis', label: 'อนุมัติรอส่ง HOSxP' },
  synced: { cls: 'bg-success-subtle text-success', label: 'ส่งเข้า HOSxP แล้ว' },
  failed: { cls: 'bg-danger-subtle text-danger', label: 'ส่งไม่สำเร็จ' },
};

const AGE_GROUPS = [
  { key: 'all', label: 'ทุกวัย' },
  { key: '0-5', label: '0–5 ปี' },
  { key: '6-12', label: '6–12 ปี' },
  { key: '13-59', label: '13–59 ปี' },
  { key: '60+', label: '60+ ปี' },
];

export default function DentalScreeningPage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  const [tableReady, setTableReady] = useState(true);
  const [query, setQuery] = useState('');
  const [moo, setMoo] = useState('');
  const [ageGroup, setAgeGroup] = useState('all');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState({ screenedToday: 0, cariesToday: 0, approvedPending: 0 });
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

  // Remote Card Station support
  const [cardSource, setCardSource] = useState(
    () => getSavedCardSource() || { mode: 'local', stationId: '', stationLabel: '', autoListen: false }
  );
  const [readingCard, setReadingCard] = useState(false);
  const [cardMessage, setCardMessage] = useState('');
  const [hosxpLookupOpen, setHosxpLookupOpen] = useState(false);
  const [hosxpLookupCid, setHosxpLookupCid] = useState('');
  const cardBusy = useRef(false);

  // Selected person & exam form
  const [selected, setSelected] = useState(null);
  const [history, setHistory] = useState([]);
  const [screenDate, setScreenDate] = useState(bangkokToday);
  const [dentalCareTypeId, setDentalCareTypeId] = useState(5);
  const [servicePlaceTypeId, setServicePlaceTypeId] = useState(1);
  const [schoolTypeId, setSchoolTypeId] = useState('');
  const [schoolClassTypeId, setSchoolClassTypeId] = useState('');
  const [dentitionMode, setDentitionMode] = useState('permanent');
  const [teethMap, setTeethMap] = useState(() => createDefaultTeethMap('permanent'));
  const [gumSextants, setGumSextants] = useState(() => createDefaultGumSextants());
  const [undoStack, setUndoStack] = useState([]);
  const [dtmainCodes, setDtmainCodes] = useState(['000167', '000051']);
  const [overrides, setOverrides] = useState(() => ({
    needFluoride: '',
    needScaling: '',
    nprosthesisId: '',
    dentureTypeId: 0,
    permanentProst: 0,
    prosthesisProst: 0,
    ppSpecialCodes: null,
    adviceFlags: createDefaultAdviceFlags(),
  }));
  const [careText, setCareText] = useState('');
  const [treatmentPlan, setTreatmentPlan] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [lastSavedRecord, setLastSavedRecord] = useState(null);

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    } else if (!loading && user && !['staff', 'admin'].includes(user.role)) {
      router.replace('/screening');
    }
  }, [loading, user, router]);

  const runSearch = useCallback(
    async (opts = {}) => {
      const q = opts.q !== undefined ? opts.q : query;
      const m = opts.moo !== undefined ? opts.moo : moo;
      const ag = opts.ageGroup !== undefined ? opts.ageGroup : ageGroup;
      const p = opts.page !== undefined ? opts.page : page;
      setSearching(true);
      setSearchError('');
      try {
        const params = new URLSearchParams({
          action: 'search',
          q,
          moo: m,
          ageGroup: ag,
          page: String(p),
        });
        const res = await fetch(`/api/dental-screening?${params.toString()}`, {
          cache: 'no-store',
          credentials: 'same-origin',
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || 'ค้นหารายชื่อไม่สำเร็จ');
        }
        setTableReady(data.tableReady !== false);
        setStats(data.stats || { screenedToday: 0, cariesToday: 0, approvedPending: 0 });
        setRows(Array.isArray(data.rows) ? data.rows : []);
        setTotal(Number(data.total || 0));
        return Array.isArray(data.rows) ? data.rows : [];
      } catch (err) {
        setSearchError(err?.message || 'ค้นหาไม่สำเร็จ');
        return [];
      } finally {
        setSearching(false);
      }
    },
    [query, moo, ageGroup, page]
  );

  useEffect(() => {
    if (user && ['staff', 'admin'].includes(user.role)) {
      runSearch({ page: 1 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const applyRecordToForm = (rec, personAge) => {
    const mode = rec?.dentition_mode || defaultDentitionMode(personAge);
    const careType = Number(rec?.dental_care_type_id) || inferDentalCareTypeId(personAge, false);
    const placeType = Number(rec?.service_place_type_id) || 1;
    setScreenDate(rec?.screen_date || bangkokToday());
    setDentalCareTypeId(careType);
    setServicePlaceTypeId(placeType);
    setSchoolTypeId(rec?.school_type_id ? String(rec.school_type_id) : '');
    setSchoolClassTypeId(rec?.school_class_type_id ? String(rec.school_class_type_id) : '');
    setDentitionMode(mode);
    setTeethMap(normalizeTeethMap(rec?.teeth_map, mode));
    setGumSextants(normalizeGumSextants(rec?.gum_sextants));
    setUndoStack([]);
    setDtmainCodes(
      Array.isArray(rec?.dtmain_codes) && rec.dtmain_codes.length > 0
        ? rec.dtmain_codes
        : defaultDtmainCodes(careType, placeType)
    );
    const s = rec?.summary || {};
    setOverrides({
      needFluoride: s.needFluoride || '',
      needScaling: s.needScaling || '',
      nprosthesisId: s.nprosthesisId ? String(s.nprosthesisId) : '',
      dentureTypeId: Number(s.dentureTypeId || 0),
      permanentProst: Number(s.permanentProst || 0),
      prosthesisProst: Number(s.prosthesisProst || 0),
      ppSpecialCodes: Array.isArray(rec?.pp_special_codes) ? rec.pp_special_codes : null,
      adviceFlags: normalizeAdviceFlags(s.adviceFlags),
    });
    setCareText(rec?.care_text || '');
    setTreatmentPlan(rec?.treatment_plan || '');
    setLastSavedRecord(rec || null);
  };

  const openPerson = useCallback(async (personRow) => {
    setSaveMessage('');
    setSaveError('');
    setSelected(personRow);
    setHistory([]);
    const mode = defaultDentitionMode(personRow.age);
    const careType = inferDentalCareTypeId(personRow.age, false);
    setDentitionMode(mode);
    setDentalCareTypeId(careType);
    setServicePlaceTypeId(1);
    setSchoolTypeId('');
    setSchoolClassTypeId('');
    setScreenDate(bangkokToday());
    setTeethMap(createDefaultTeethMap(mode));
    setGumSextants(createDefaultGumSextants());
    setUndoStack([]);
    setDtmainCodes(defaultDtmainCodes(careType, 1));
    setOverrides({
      needFluoride: '',
      needScaling: '',
      nprosthesisId: '',
      dentureTypeId: 0,
      permanentProst: 0,
      prosthesisProst: 0,
      ppSpecialCodes: null,
      adviceFlags: createDefaultAdviceFlags(),
    });
    setCareText('');
    setTreatmentPlan('');
    setLastSavedRecord(null);

    try {
      const res = await fetch(
        `/api/dental-screening?action=detail&personId=${encodeURIComponent(personRow.personId)}`,
        { cache: 'no-store', credentials: 'same-origin' }
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        setTableReady(data.tableReady !== false);
        const hist = Array.isArray(data.history) ? data.history : [];
        setHistory(hist);
        const todayRec = hist.find((h) => h.screen_date === (data.today || bangkokToday()));
        if (todayRec) {
          applyRecordToForm(todayRec, data.person?.age ?? personRow.age);
        }
      }
    } catch {
      // keep blank draft form
    }
  }, []);

  const handleCardFound = useCallback(
    async (card, viaLabel) => {
      if (!validateCID(card?.cid).valid) {
        setCardMessage('เลขบัตรไม่ผ่านการตรวจสอบ กรุณาลองอ่านใหม่');
        return;
      }
      setQuery(card.cid);
      setPage(1);
      const found = await runSearch({ q: card.cid, page: 1 });
      if (found.length === 1) {
        setCardMessage(`อ่านบัตรสำเร็จ (${viaLabel}) — เปิดผังฟันของ ${found[0].name} แล้ว`);
        await openPerson(found[0]);
      } else if (found.length > 1) {
        setCardMessage(`อ่านบัตรสำเร็จ (${viaLabel}) — พบ ${found.length} รายการ กรุณาเลือกด้านล่าง`);
      } else {
        setCardMessage(`อ่านบัตรสำเร็จ (${viaLabel}) แต่ไม่พบรายชื่อในระบบ`);
      }
    },
    [runSearch, openPerson]
  );

  const handleReadCard = async () => {
    if (cardBusy.current || readingCard) return;
    cardBusy.current = true;
    const usingRemote = cardSource?.mode === 'remote' && Boolean(cardSource?.stationId);
    setReadingCard(true);
    setCardMessage(
      usingRemote
        ? `กำลังอ่านบัตรจากจุดกลาง "${cardSource.stationLabel || cardSource.stationId}"…`
        : 'กำลังอ่านบัตรประชาชน…'
    );
    try {
      const card = await readCardWithSource(cardSource);
      const via = usingRemote
        ? `จุดอ่านกลาง: ${cardSource.stationLabel || cardSource.stationId}`
        : 'E-Form Agent';
      await handleCardFound(card, via);
    } catch (err) {
      setCardMessage(err?.message || 'อ่านบัตรไม่สำเร็จ');
    } finally {
      cardBusy.current = false;
      setReadingCard(false);
    }
  };

  const pushUndo = () => {
    setUndoStack((prev) => [...prev.slice(-24), { teethMap, gumSextants, dentitionMode }]);
  };

  const handleTeethChange = (nextTeeth) => {
    pushUndo();
    setTeethMap(nextTeeth);
  };

  const handleGumChange = (nextGums) => {
    pushUndo();
    setGumSextants(nextGums);
  };

  const handleUndo = () => {
    setUndoStack((prev) => {
      if (!prev.length) return prev;
      const last = prev[prev.length - 1];
      setTeethMap(last.teethMap);
      setGumSextants(last.gumSextants);
      if (last.dentitionMode) setDentitionMode(last.dentitionMode);
      return prev.slice(0, -1);
    });
  };

  const handleApplyPreset = (presetKey) => {
    pushUndo();
    const next = applyDentalPreset(presetKey, {
      teethMap,
      gumSextants,
      mode: dentitionMode,
    });
    setDentitionMode(next.mode);
    setTeethMap(next.teethMap);
    setGumSextants(next.gumSextants);
  };

  const handleReset = () => {
    pushUndo();
    setTeethMap(createDefaultTeethMap(dentitionMode));
    setGumSextants(createDefaultGumSextants());
  };

  const handleModeChange = (nextMode) => {
    pushUndo();
    setDentitionMode(nextMode);
    setTeethMap((prev) => normalizeTeethMap(prev, nextMode));
  };

  const liveSummary = useMemo(
    () =>
      computeDentalSummary({
        teethMap,
        gumSextants,
        dentitionMode,
        age: selected?.age ?? 0,
        dentalCareTypeId,
        overrides: {
          needFluoride: overrides.needFluoride || undefined,
          needScaling: overrides.needScaling || undefined,
          nprosthesisId: overrides.nprosthesisId ? Number(overrides.nprosthesisId) : undefined,
          dentureTypeId: Number(overrides.dentureTypeId || 0),
          permanentProst: Number(overrides.permanentProst || 0),
          prosthesisProst: Number(overrides.prosthesisProst || 0),
          ppSpecialCodes: Array.isArray(overrides.ppSpecialCodes) ? overrides.ppSpecialCodes : undefined,
          adviceFlags: normalizeAdviceFlags(overrides.adviceFlags),
        },
      }),
    [teethMap, gumSextants, dentitionMode, selected?.age, dentalCareTypeId, overrides]
  );

  const toggleDtmainCode = (code) => {
    setDtmainCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const togglePpSpecial = (code) => {
    setOverrides((prev) => {
      const current = Array.isArray(prev.ppSpecialCodes)
        ? prev.ppSpecialCodes
        : liveSummary.ppSpecialCodes;
      const next = current.includes(code)
        ? current.filter((c) => c !== code)
        : [...current, code];
      return { ...prev, ppSpecialCodes: next };
    });
  };

  const toggleAdviceFlag = (key) => {
    setOverrides((prev) => {
      const current = normalizeAdviceFlags(prev.adviceFlags);
      return {
        ...prev,
        adviceFlags: {
          ...current,
          [key]: current[key] === 'Y' ? 'N' : 'Y',
        },
      };
    });
  };

  const appendCarePreset = (text) => {
    setCareText((prev) => {
      const current = String(prev || '').trim();
      if (!current) return text;
      if (current.includes(text)) return current;
      return `${current}, ${text}`;
    });
  };

  const saveDental = async (approveNow = false) => {
    if (!selected || saving) return;
    setSaving(true);
    setSaveMessage('');
    setSaveError('');
    try {
      const res = await fetch('/api/dental-screening', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save',
          personId: selected.personId,
          screenDate,
          dentalCareTypeId,
          servicePlaceTypeId,
          schoolTypeId: schoolTypeId ? Number(schoolTypeId) : null,
          schoolClassTypeId: schoolClassTypeId ? Number(schoolClassTypeId) : null,
          dentitionMode,
          teethMap,
          gumSextants,
          dtmainCodes,
          overrides: {
            needFluoride: overrides.needFluoride || undefined,
            needScaling: overrides.needScaling || undefined,
            nprosthesisId: overrides.nprosthesisId ? Number(overrides.nprosthesisId) : undefined,
            dentureTypeId: Number(overrides.dentureTypeId || 0),
            permanentProst: Number(overrides.permanentProst || 0),
            prosthesisProst: Number(overrides.prosthesisProst || 0),
            ppSpecialCodes: Array.isArray(overrides.ppSpecialCodes)
              ? overrides.ppSpecialCodes
              : liveSummary.ppSpecialCodes,
            adviceFlags: normalizeAdviceFlags(overrides.adviceFlags),
          },
          careText,
          treatmentPlan,
          approveNow,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || 'บันทึกไม่สำเร็จ');
      }
      setLastSavedRecord(data.record);
      setHistory((prev) => {
        const rest = prev.filter((h) => h.screen_date !== data.record.screen_date);
        return [data.record, ...rest];
      });
      setSaveMessage(
        approveNow
          ? '✅ บันทึกและอนุมัติรอส่ง HOSxP เรียบร้อยแล้ว (เตรียมข้อมูลครบทั้ง dental_care + dtmain + pp_special)'
          : '✅ บันทึกผลตรวจฟันเรียบร้อยแล้ว'
      );
      runSearch();
    } catch (err) {
      setSaveError(err?.message || 'บันทึกไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const handlePrint = () => {
    if (!selected) return;
    const html = buildDentalPrintHtml({
      person: selected,
      record: {
        screen_date: screenDate,
        dental_care_type_id: dentalCareTypeId,
        service_place_type_id: servicePlaceTypeId,
        dentition_mode: dentitionMode,
        teeth_map: teethMap,
        gum_sextants: gumSextants,
        care_text: careText,
        treatment_plan: treatmentPlan,
        recorded_by: lastSavedRecord?.recorded_by || user?.displayName || user?.username,
      },
      summary: liveSummary,
    });
    const win = window.open('', '_blank', 'width=820,height=900');
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  };

  const previousExam = useMemo(
    () => history.find((h) => h.screen_date !== screenDate && h.teeth_map) || null,
    [history, screenDate]
  );

  const handleCopyPreviousExam = (prevRec) => {
    if (!prevRec) return;
    pushUndo();
    const prevMode = prevRec.dentition_mode || dentitionMode;
    setDentitionMode(prevMode);
    setTeethMap(normalizeTeethMap(prevRec.teeth_map, prevMode));
    setGumSextants(normalizeGumSextants(prevRec.gum_sextants));
    setSaveMessage(
      `📋 ดึงผังฟันเดิมจากวันที่ ${prevRec.screen_date} มาอัปเดตต่อแล้ว (ยังคงวันที่ตรวจ ${screenDate})`
    );
  };

  const nextPerson = useMemo(() => {
    if (!selected || !rows.length) return null;
    const idx = rows.findIndex((r) => r.personId === selected.personId);
    if (idx >= 0 && idx < rows.length - 1) return rows[idx + 1];
    return null;
  }, [selected, rows]);

  if (loading || !user || !['staff', 'admin'].includes(user.role)) {
    return (
      <div className="text-center py-5">
        <span className="spinner-border text-primary" />
      </div>
    );
  }

  return (
    <>
      <TopBar />
      <main className="container py-3" style={{ maxWidth: 960, paddingBottom: selected ? 140 : 48 }}>
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div>
            <h1 className="h4 fw-bold mb-0" style={{ color: '#0f766e' }}>
              <i className="fa-solid fa-tooth me-2" aria-hidden="true" />
              คัดกรองตรวจสุขภาพช่องปากทุกกลุ่มวัย
            </h1>
            <small className="text-muted">
              ผังฟัน Odontogram (32+20 ซี่) • เหงือก S1–S6 • เตรียมข้อมูลตรงตาราง dental_care / dtmain / pp_special
            </small>
          </div>
          <a href="/screening" className="btn btn-sm btn-outline-secondary rounded-pill px-3">
            ← กลับหน้าคัดกรองรวม
          </a>
        </div>

        {!tableReady && (
          <div className="alert alert-warning small" role="alert">
            ⚠️ ยังไม่ได้ติดตั้งตาราง <code>dental_screenings</code> — กรุณารันไฟล์{' '}
            <code>migrations/20261221_dental_screenings.sql</code> ใน Supabase SQL Editor ก่อนบันทึกข้อมูลจริง
          </div>
        )}

        {/* Today summary stats */}
        <div className="row g-2 mb-3 text-center">
          <div className="col-4">
            <div className="card border-0 shadow-sm p-2" style={{ borderRadius: 12, borderLeft: '4px solid #0d9488' }}>
              <div className="h5 fw-bold mb-0 text-success">{stats.screenedToday}</div>
              <small className="text-muted">ตรวจวันนี้</small>
            </div>
          </div>
          <div className="col-4">
            <div className="card border-0 shadow-sm p-2" style={{ borderRadius: 12, borderLeft: '4px solid #dc2626' }}>
              <div className="h5 fw-bold mb-0 text-danger">{stats.cariesToday}</div>
              <small className="text-muted">พบปัญหาวันนี้</small>
            </div>
          </div>
          <div className="col-4">
            <div className="card border-0 shadow-sm p-2" style={{ borderRadius: 12, borderLeft: '4px solid #2563eb' }}>
              <div className="h5 fw-bold mb-0 text-primary">{stats.approvedPending}</div>
              <small className="text-muted">อนุมัติรอส่ง HOSxP</small>
            </div>
          </div>
        </div>

        {!selected ? (
          <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
            <div className="card-body p-3">
              {/* Remote Card Station Bar */}
              <div className="mb-3">
                <CardReaderSourceBar
                  value={cardSource}
                  onChange={setCardSource}
                  onAutoCard={(card, meta) =>
                    handleCardFound(card, `จุดอ่านกลาง: ${meta?.stationLabel || 'Auto-listen'}`)
                  }
                  disabled={readingCard}
                  compact
                />
                <button
                  type="button"
                  className="btn btn-outline-primary w-100 fw-semibold"
                  style={{ minHeight: 42, borderRadius: 12 }}
                  disabled={readingCard}
                  onClick={handleReadCard}
                >
                  <i className="fa-solid fa-id-card me-2" aria-hidden="true" />
                  {readingCard
                    ? 'กำลังอ่านบัตร…'
                    : cardSource?.mode === 'remote' && cardSource?.stationId
                    ? `อ่านบัตรจากจุดกลาง (${cardSource.stationLabel || cardSource.stationId})`
                    : 'อ่านบัตรประชาชนเพื่อเปิดผังฟัน'}
                </button>
                <button
                  type="button"
                  className="btn btn-outline-secondary btn-sm w-100 mt-2 fw-semibold"
                  style={{ minHeight: 38, borderRadius: 10 }}
                  disabled={readingCard}
                  onClick={() => {
                    setHosxpLookupCid(String(query || '').replace(/\D/g, '').slice(0, 13));
                    setHosxpLookupOpen(true);
                  }}
                >
                  🔎 ดึงรายชื่อจาก HOSxP
                </button>
                {cardMessage && (
                  <p className="small text-primary mb-0 mt-1 fw-semibold" role="status">
                    {cardMessage}
                  </p>
                )}
              </div>

              {/* Search & Age-Group Filters */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setPage(1);
                  runSearch({ page: 1 });
                }}
                className="mb-2"
              >
                <div className="row g-2">
                  <div className="col-12 col-sm-7">
                    <input
                      type="search"
                      className="form-control"
                      style={{ minHeight: 44, borderRadius: 12 }}
                      placeholder="ค้นหาชื่อ-สกุล เลขบัตร 13 หลัก หรือบ้านเลขที่..."
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                  <div className="col-7 col-sm-3">
                    <select
                      className="form-select"
                      style={{ minHeight: 44, borderRadius: 12 }}
                      value={moo}
                      onChange={(e) => {
                        setMoo(e.target.value);
                        setPage(1);
                        runSearch({ moo: e.target.value, page: 1 });
                      }}
                    >
                      <option value="">ทุกหมู่บ้าน</option>
                      {VALID_MOOS.map((m) => (
                        <option key={m} value={m}>
                          หมู่ {m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-5 col-sm-2">
                    <button
                      type="submit"
                      className="btn btn-primary w-100 fw-bold"
                      style={{ minHeight: 44, borderRadius: 12 }}
                      disabled={searching}
                    >
                      {searching ? '…' : 'ค้นหา'}
                    </button>
                  </div>
                </div>
              </form>

              <div className="d-flex flex-wrap gap-1 mb-3">
                {AGE_GROUPS.map((g) => (
                  <button
                    key={g.key}
                    type="button"
                    onClick={() => {
                      setAgeGroup(g.key);
                      setPage(1);
                      runSearch({ ageGroup: g.key, page: 1 });
                    }}
                    className={`btn btn-sm fw-semibold ${
                      ageGroup === g.key ? 'btn-success text-white' : 'btn-outline-secondary'
                    }`}
                    style={{ borderRadius: 999, minHeight: 32 }}
                  >
                    {g.label}
                  </button>
                ))}
              </div>

              {searchError && <div className="alert alert-danger small">{searchError}</div>}

              {searching ? (
                <div className="text-center py-4 text-muted">
                  <span className="spinner-border spinner-border-sm me-2" /> กำลังค้นหารายชื่อ…
                </div>
              ) : rows.length === 0 ? (
                <div className="text-center py-4 text-muted">
                  <div className="mb-2">ไม่พบรายชื่อตามเงื่อนไขที่ค้นหา</div>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary fw-semibold px-3"
                    onClick={() => {
                      setHosxpLookupCid(String(query || '').replace(/\D/g, '').slice(0, 13));
                      setHosxpLookupOpen(true);
                    }}
                  >
                    🔎 ค้นหาและดึงจาก HOSxP ทันที
                  </button>
                </div>
              ) : (
                <>
                  <div className="small text-muted mb-2">
                    พบ {total.toLocaleString('th-TH')} คน • หน้า {page} / {Math.max(1, Math.ceil(total / 20))}
                  </div>
                  <div className="row g-2">
                    {rows.map((p) => {
                      const badge = p.hosxpSyncStatus ? SYNC_BADGE[p.hosxpSyncStatus] : null;
                      return (
                        <div key={p.personId} className="col-12 col-md-6">
                          <button
                            type="button"
                            onClick={() => openPerson(p)}
                            className="card w-100 text-start p-3 border shadow-sm"
                            style={{ borderRadius: 14, background: p.screenedToday ? '#f0fdf4' : '#fff' }}
                          >
                            <div className="d-flex justify-content-between align-items-start gap-2">
                              <div style={{ minWidth: 0 }}>
                                <div className="fw-bold text-dark text-truncate">{p.name}</div>
                                <div className="small text-muted">
                                  อายุ {p.age} ปี • บ้าน {p.house} ม.{p.moo}
                                </div>
                                {p.lastScreenDate && (
                                  <div className="small mt-1 d-flex flex-wrap gap-1 align-items-center">
                                    <span className="text-muted">ตรวจล่าสุด: {p.lastScreenDate}</span>
                                    {p.dmftTotal !== null && (
                                      <span className="badge bg-light text-dark border">
                                        DMFT {p.dmftTotal}
                                      </span>
                                    )}
                                    {p.age <= 12 && p.dmftDeciduousTotal !== null && (
                                      <span className="badge bg-light text-dark border">
                                        dmft {p.dmftDeciduousTotal}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                              <div className="text-end flex-shrink-0">
                                {p.screenedToday ? (
                                  <span className="badge bg-success">ตรวจวันนี้ ✓</span>
                                ) : (
                                  <span className="badge bg-primary-subtle text-primary border border-primary-subtle">
                                    เปิดผังฟัน ›
                                  </span>
                                )}
                                {badge && (
                                  <div className="mt-1">
                                    <span className={`badge ${badge.cls}`} style={{ fontSize: '.7rem' }}>
                                      {badge.label}
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  {total > 20 && (
                    <div className="d-flex justify-content-between align-items-center mt-3">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-primary"
                        disabled={page <= 1}
                        onClick={() => {
                          setPage(page - 1);
                          runSearch({ page: page - 1 });
                        }}
                      >
                        ‹ ก่อนหน้า
                      </button>
                      <span className="small fw-semibold">
                        หน้า {page} / {Math.ceil(total / 20)}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-primary"
                        disabled={page >= Math.ceil(total / 20)}
                        onClick={() => {
                          setPage(page + 1);
                          runSearch({ page: page + 1 });
                        }}
                      >
                        ถัดไป ›
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="d-flex flex-column gap-3">
            {/* Selected Person Header */}
            <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
              <div className="card-body p-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
                <div>
                  <button
                    type="button"
                    className="btn btn-sm btn-light border rounded-pill px-2 mb-1"
                    onClick={() => setSelected(null)}
                  >
                    ← เลือกคนอื่น
                  </button>
                  <div className="h5 fw-bold mb-0">{selected.name}</div>
                  <div className="small text-muted">
                    อายุ {selected.age} ปี • บ้าน {selected.house} ม.{selected.moo}
                  </div>
                </div>
                <div className="d-flex gap-2 flex-wrap">
                  {lastSavedRecord && (
                    <span className={`badge align-self-center px-3 py-2 ${SYNC_BADGE[lastSavedRecord.hosxp_sync_status]?.cls || 'bg-light text-dark'}`}>
                      {SYNC_BADGE[lastSavedRecord.hosxp_sync_status]?.label || lastSavedRecord.hosxp_sync_status}
                    </span>
                  )}
                  {nextPerson && (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary fw-bold rounded-pill px-3"
                      onClick={() => openPerson(nextPerson)}
                    >
                      คนถัดไป ({nextPerson.name.split(' ')[0]}) →
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Metadata Bar */}
            <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
              <div className="card-body p-3 row g-2">
                <div className="col-6 col-md-3">
                  <label className="form-label small fw-bold mb-1">วันที่ตรวจ</label>
                  <input
                    type="date"
                    className="form-control form-control-sm"
                    value={screenDate}
                    max={bangkokToday()}
                    onChange={(e) => setScreenDate(e.target.value)}
                  />
                </div>
                <div className="col-6 col-md-5">
                  <label className="form-label small fw-bold mb-1">กลุ่มเป้าหมาย (43 แฟ้ม)</label>
                  <select
                    className="form-select form-select-sm"
                    value={dentalCareTypeId}
                    onChange={(e) => {
                      const nextId = Number(e.target.value);
                      setDentalCareTypeId(nextId);
                      setDtmainCodes(defaultDtmainCodes(nextId, servicePlaceTypeId));
                    }}
                  >
                    {DENTAL_CARE_TYPES.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-12 col-md-4">
                  <label className="form-label small fw-bold mb-1">สถานที่ตรวจ</label>
                  <select
                    className="form-select form-select-sm"
                    value={servicePlaceTypeId}
                    onChange={(e) => {
                      const nextPlace = Number(e.target.value);
                      setServicePlaceTypeId(nextPlace);
                      setDtmainCodes(defaultDtmainCodes(dentalCareTypeId, nextPlace));
                    }}
                  >
                    {DENTAL_SERVICE_PLACES.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                {Number(selected.age) <= 15 && (
                  <>
                    <div className="col-6">
                      <label className="form-label small fw-bold mb-1">ประเภทสถานศึกษา (ถ้ามี)</label>
                      <select
                        className="form-select form-select-sm"
                        value={schoolTypeId}
                        onChange={(e) => setSchoolTypeId(e.target.value)}
                      >
                        <option value="">ไม่ระบุ</option>
                        {DENTAL_SCHOOL_TYPES.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-bold mb-1">ระดับชั้น</label>
                      <select
                        className="form-select form-select-sm"
                        value={schoolClassTypeId}
                        onChange={(e) => setSchoolClassTypeId(e.target.value)}
                      >
                        <option value="">ไม่ระบุ</option>
                        {DENTAL_SCHOOL_CLASSES.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Interactive SVG Odontogram */}
            <DentalOdontogram
              mode={dentitionMode}
              onModeChange={handleModeChange}
              teethMap={teethMap}
              gumSextants={gumSextants}
              onTeethChange={handleTeethChange}
              onGumChange={handleGumChange}
              onUndo={handleUndo}
              canUndo={undoStack.length > 0}
              onReset={handleReset}
              onApplyPreset={handleApplyPreset}
              age={selected?.age}
              previousExamDate={previousExam?.screen_date || ''}
              onCopyPreviousExam={previousExam ? () => handleCopyPreviousExam(previousExam) : undefined}
            />

            {/* Live Auto-Calculated Summary Strip */}
            <div className="row g-2 text-center">
              <div className="col-6 col-md-3">
                <div className="card border-0 shadow-sm p-2" style={{ borderRadius: 12 }}>
                  <div className="small text-muted">ฟันแท้คงเหลือ</div>
                  <div className={`h5 fw-bold mb-0 ${selected.age >= 60 && liveSummary.pteeth < 20 ? 'text-danger' : 'text-dark'}`}>
                    {liveSummary.pteeth} ซี่
                  </div>
                  {selected.age >= 60 && (
                    <small className={liveSummary.elderlyHas20Teeth ? 'text-success' : 'text-danger'}>
                      {liveSummary.elderlyHas20Teeth ? 'ผ่านเกณฑ์ ≥20 ซี่' : 'ต่ำกว่าเกณฑ์ 20 ซี่'}
                    </small>
                  )}
                </div>
              </div>
              <div className="col-6 col-md-3">
                <div className="card border-0 shadow-sm p-2" style={{ borderRadius: 12 }}>
                  <div className="small text-muted">DMFT (ฟันแท้)</div>
                  <div className="h5 fw-bold mb-0 text-primary">{liveSummary.dmftTotal}</div>
                  <small className="text-muted">
                    D:{liveSummary.pcaries} M:{liveSummary.pextract} F:{liveSummary.pfilling}
                  </small>
                </div>
              </div>
              <div className="col-6 col-md-3">
                <div className="card border-0 shadow-sm p-2" style={{ borderRadius: 12 }}>
                  <div className="small text-muted">dmft (ฟันน้ำนม)</div>
                  <div className="h5 fw-bold mb-0 text-info">{liveSummary.dmftDeciduousTotal}</div>
                  <small className="text-muted">
                    d:{liveSummary.dcaries} m:{liveSummary.dextract} f:{liveSummary.dfilling}
                  </small>
                </div>
              </div>
              <div className="col-6 col-md-3">
                <div className="card border-0 shadow-sm p-2" style={{ borderRadius: 12 }}>
                  <div className="small text-muted">คู่สบฟันหลัง / เหงือก</div>
                  <div className="h5 fw-bold mb-0">{liveSummary.totalOcclusion} คู่</div>
                  <small className="text-muted">
                    {DENTAL_GUM_MAP[liveSummary.gumResult]?.short || 'ปกติ'}
                  </small>
                </div>
              </div>
            </div>

            {/* Treatment Needs & Prosthesis */}
            <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
              <div className="card-body p-3">
                <h2 className="h6 fw-bold mb-2">ความจำเป็นในการรักษา & ฟันเทียม (คำนวณให้อัตโนมัติ แก้ได้)</h2>
                <div className="row g-2 small">
                  <div className="col-6 col-md-3">
                    <label className="form-label fw-bold mb-1">จำเป็นเคลือบฟลูออไรด์</label>
                    <select
                      className="form-select form-select-sm"
                      value={overrides.needFluoride || liveSummary.needFluoride}
                      onChange={(e) => setOverrides((p) => ({ ...p, needFluoride: e.target.value }))}
                    >
                      <option value="N">ไม่ต้อง (N)</option>
                      <option value="Y">จำเป็น (Y)</option>
                    </select>
                  </div>
                  <div className="col-6 col-md-3">
                    <label className="form-label fw-bold mb-1">จำเป็นขูดหินน้ำลาย</label>
                    <select
                      className="form-select form-select-sm"
                      value={overrides.needScaling || liveSummary.needScaling}
                      onChange={(e) => setOverrides((p) => ({ ...p, needScaling: e.target.value }))}
                    >
                      <option value="N">ไม่ต้อง (N)</option>
                      <option value="Y">จำเป็น (Y)</option>
                    </select>
                  </div>
                  <div className="col-6 col-md-3">
                    <label className="form-label fw-bold mb-1">การใส่ฟันเทียม</label>
                    <select
                      className="form-select form-select-sm"
                      value={overrides.nprosthesisId || String(liveSummary.nprosthesisId)}
                      onChange={(e) => setOverrides((p) => ({ ...p, nprosthesisId: e.target.value }))}
                    >
                      {DENTAL_NPROSTHESIS_TYPES.map((t) => (
                        <option key={t.id} value={String(t.id)}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-6 col-md-3">
                    <label className="form-label fw-bold mb-1">ชนิดฟันเทียมที่ใช้อยู่</label>
                    <select
                      className="form-select form-select-sm"
                      value={overrides.dentureTypeId}
                      onChange={(e) => setOverrides((p) => ({ ...p, dentureTypeId: Number(e.target.value) }))}
                    >
                      {DENTURE_TYPES.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-12 mt-2 d-flex flex-wrap gap-2">
                    <span className="badge bg-light text-dark border">
                      อุดฟันแท้: {liveSummary.needPfilling} ซี่ {liveSummary.needPfillingTc && `(${liveSummary.needPfillingTc})`}
                    </span>
                    <span className="badge bg-light text-dark border">
                      ถอนฟันแท้/ราก: {liveSummary.needPextract} ซี่ {liveSummary.needPextractTc && `(${liveSummary.needPextractTc})`}
                    </span>
                    <span className="badge bg-light text-dark border">
                      อุดฟันน้ำนม: {liveSummary.needDfilling} ซี่ {liveSummary.needDfillingTc && `(${liveSummary.needDfillingTc})`}
                    </span>
                    <span className="badge bg-light text-dark border">
                      เคลือบหลุมร่องฟัน: {liveSummary.needSealant} ซี่ {liveSummary.needSealantTc && `(${liveSummary.needSealantTc})`}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* HOSxP Mapping Preview */}
            <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
              <div className="card-body p-3">
                <h2 className="h6 fw-bold mb-2">เตรียมรหัสสำหรับส่งเข้า HOSxP (dtmain / ICD-10 / PP Special)</h2>
                <div className="mb-2">
                  <div className="small fw-bold mb-1">หัตถการทันตกรรม (รหัส dttm จริงของ รพ.สต.):</div>
                  <div className="d-flex flex-wrap gap-1">
                    {HOSXP_DTTM_PRESETS.map((item) => {
                      const checked = dtmainCodes.includes(item.code);
                      return (
                        <button
                          key={item.code}
                          type="button"
                          onClick={() => toggleDtmainCode(item.code)}
                          className={`btn btn-sm ${
                            checked ? 'btn-primary text-white' : 'btn-outline-secondary'
                          }`}
                          style={{ borderRadius: 999, fontSize: '.76rem' }}
                        >
                          {checked ? '✓ ' : ''}
                          {item.name} ({item.code})
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="mb-2">
                  <div className="small fw-bold mb-1">ICD-10 อัตโนมัติ:</div>
                  <div className="d-flex flex-wrap gap-1">
                    {liveSummary.icd10Codes.map((c) => (
                      <span key={c} className="badge bg-dark-subtle text-dark border">
                        {c}
                      </span>
                    ))}
                  </div>
                </div>
                {(dentalCareTypeId === 4 || selected.age >= 60) && (
                  <div className="mb-2">
                    <div className="small fw-bold mb-1">PP Special (ผู้สูงอายุ 60+ ปี):</div>
                    <div className="d-flex flex-wrap gap-1">
                      {PP_SPECIAL_ORAL_OPTIONS.map((opt) => {
                        const active = liveSummary.ppSpecialCodes.includes(opt.code);
                        return (
                          <button
                            key={opt.code}
                            type="button"
                            onClick={() => togglePpSpecial(opt.code)}
                            className={`btn btn-sm ${
                              active ? 'btn-success text-white' : 'btn-outline-secondary'
                            }`}
                            style={{ borderRadius: 10, fontSize: '.75rem' }}
                          >
                            {active ? '✓ ' : ''}
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <div className="row g-2 mt-1">
                  <div className="col-12">
                    <div className="small fw-bold mb-1">การให้คำแนะนำ (ตาม HOSxP):</div>
                    <div className="d-flex flex-wrap gap-1 mb-2">
                      {HOSXP_ADVICE_OPTIONS.map((opt) => {
                        const checked = normalizeAdviceFlags(overrides.adviceFlags)[opt.key] === 'Y';
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => toggleAdviceFlag(opt.key)}
                            aria-pressed={checked}
                            className={`btn btn-sm ${
                              checked ? 'btn-primary text-white' : 'btn-outline-secondary'
                            }`}
                            style={{ borderRadius: 999, fontSize: '.76rem', minHeight: 34 }}
                          >
                            {checked ? '✓ ' : ''}
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="col-12 col-md-6">
                    <label className="form-label small fw-bold mb-1">
                      คำแนะนำ/หมายเหตุ <span className="text-muted fw-normal">(care_text &amp; advice7_note)</span>
                    </label>
                    <div className="d-flex flex-wrap gap-1 mb-1">
                      {DENTAL_CARE_TEXT_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => appendCarePreset(preset)}
                          className="btn btn-sm btn-light border text-dark py-0 px-2"
                          style={{ borderRadius: 999, fontSize: '.72rem', minHeight: 28 }}
                        >
                          + {preset}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      placeholder="เช่น แนะนำแปรงฟันวันละ 2 ครั้งด้วยยาสีฟันฟลูออไรด์"
                      value={careText}
                      onChange={(e) => setCareText(e.target.value)}
                    />
                  </div>
                  <div className="col-12 col-md-6">
                    <label className="form-label small fw-bold mb-1">แผนการรักษา / ส่งต่อ</label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      placeholder="เช่น นัดอุดฟันซี่ 36 ที่ รพ.สต."
                      value={treatmentPlan}
                      onChange={(e) => setTreatmentPlan(e.target.value)}
                    />
                  </div>
                </div>
              </div>
            </div>

            {saveMessage && (
              <div className="alert alert-success fw-semibold mb-0" role="status">
                {saveMessage}
              </div>
            )}
            {saveError && (
              <div className="alert alert-danger fw-semibold mb-0" role="alert">
                {saveError}
              </div>
            )}

            {/* Past History */}
            {history.length > 0 && (
              <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
                <div className="card-body p-3">
                  <h2 className="h6 fw-bold mb-2">ประวัติตรวจฟันที่ผ่านมา ({history.length} ครั้ง)</h2>
                  <div className="d-flex flex-column gap-2">
                    {history.map((h) => (
                      <div
                        key={h.id || h.screen_date}
                        className="d-flex flex-wrap justify-content-between align-items-center gap-2 border rounded-3 p-2 small"
                      >
                        <div>
                          <strong>{h.screen_date}</strong> • {h.overall_status} • DMFT:{' '}
                          {h.summary?.dmftTotal ?? 0} / dmft: {h.summary?.dmftDeciduousTotal ?? 0}
                        </div>
                        <div className="d-flex flex-wrap gap-1">
                          {h.teeth_map && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-primary"
                              onClick={() => handleCopyPreviousExam(h)}
                            >
                              📋 คัดลอกผังฟันมาวันนี้
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary"
                            onClick={() => applyRecordToForm(h, selected.age)}
                          >
                            เปิดดูข้อมูลวันนั้น
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Sticky Bottom Action Bar (1 row compact on mobile + safe-area clearance) */}
            <div
              className="position-fixed bottom-0 start-0 end-0 bg-white border-top shadow-lg pt-2 px-2"
              style={{ zIndex: 1030, paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 8px)' }}
            >
              <div
                className="container d-flex flex-nowrap gap-2 align-items-center justify-content-center px-0"
                style={{ maxWidth: 960 }}
              >
                <button
                  type="button"
                  className="btn btn-primary fw-bold flex-fill px-2"
                  style={{ minHeight: 44, borderRadius: 12, fontSize: '.86rem', whiteSpace: 'nowrap' }}
                  disabled={saving}
                  onClick={() => saveDental(false)}
                >
                  {saving ? 'กำลังบันทึก…' : '💾 บันทึก'}
                </button>
                <button
                  type="button"
                  className="btn btn-success fw-bold flex-fill px-2"
                  style={{ minHeight: 44, borderRadius: 12, fontSize: '.86rem', whiteSpace: 'nowrap' }}
                  disabled={saving}
                  onClick={() => saveDental(true)}
                >
                  🚀 บันทึก & ส่ง HOSxP
                </button>
                <button
                  type="button"
                  className="btn btn-outline-dark fw-bold px-2 flex-shrink-0"
                  style={{ minHeight: 44, borderRadius: 12, fontSize: '.86rem', whiteSpace: 'nowrap' }}
                  onClick={handlePrint}
                  aria-label="พิมพ์ใบแจ้งผล"
                >
                  🖨️ พิมพ์
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
      {hosxpLookupOpen && (
        <HosxpLookupModal
          initialCid={hosxpLookupCid}
          onClose={() => setHosxpLookupOpen(false)}
          onImported={(imported) => {
            setHosxpLookupOpen(false);
            setQuery(imported.cid);
            setPage(1);
            setCardMessage(`✅ ดึงข้อมูล ${imported.name} จาก HOSxP เข้าสู่ระบบแล้ว`);
            runSearch({ q: imported.cid, page: 1 });
          }}
        />
      )}
    </>
  );
}
