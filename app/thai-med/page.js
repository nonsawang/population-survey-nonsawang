'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import TopBar from '@/components/TopBar';
import CardReaderSourceBar from '@/components/CardReaderSourceBar';
import CloseRightsReview from '@/components/CloseRightsReview';
import HosxpLookupModal from '@/components/HosxpLookupModal';
import ThaiMedBodyMap from '@/components/thai-med/ThaiMedBodyMap';
import { useAuth } from '@/lib/auth';
import { VALID_MOOS, validateCID } from '@/lib/utils';
import { getSavedCardSource, readCardWithSource } from '@/lib/eform-card.mjs';
import {
  buildThaiMedAppointmentSlipHtml,
  buildThaiMedPrintHtml,
  computeThaiMedSummary,
  createDefaultThaiMedDraft,
  normalizeThaiMedServiceKind,
  resolveThaiMedOperation,
  suggestNextThaiMedAppointmentDate,
  THAI_MED_HERBAL_DRUGS,
  THAI_MED_HERBAL_PRESETS,
  THAI_MED_NED_REASONS,
  THAI_MED_OPERATIONS,
  THAI_MED_PLACES,
  THAI_MED_PROVIDERS,
  THAI_MED_SERVICE_KINDS,
  THAI_MED_SERVICE_RESULTS,
} from '@/lib/thai-med-service.mjs';

const PROVIDER_STORAGE_KEY = 'thai_med_last_provider_v1';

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
  approved: { cls: 'bg-info-subtle text-info-emphasis', label: 'รอส่ง HOSxP' },
  synced: { cls: 'bg-success-subtle text-success', label: 'ส่งเข้า HOSxP แล้ว' },
  failed: { cls: 'bg-danger-subtle text-danger', label: 'ส่งไม่สำเร็จ' },
};

export default function ThaiMedPage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  const [query, setQuery] = useState('');
  const [moo, setMoo] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState({ screenedToday: 0, outreachToday: 0, approvedPending: 0 });
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

  // Remote Card Station
  const [cardSource, setCardSource] = useState(
    () => getSavedCardSource() || { mode: 'local', stationId: '', stationLabel: '', autoListen: false }
  );
  const [readingCard, setReadingCard] = useState(false);
  const [cardMessage, setCardMessage] = useState('');
  const [hosxpLookupOpen, setHosxpLookupOpen] = useState(false);
  const [hosxpLookupCid, setHosxpLookupCid] = useState('');
  const cardBusy = useRef(false);

  // Selected person & form
  const [selected, setSelected] = useState(null);
  const [history, setHistory] = useState([]);
  const [todayVitals, setTodayVitals] = useState(null);
  const [screenDate, setScreenDate] = useState(bangkokToday);
  const [preferredProviderId, setPreferredProviderId] = useState(9);
  const [draft, setDraft] = useState(() => createDefaultThaiMedDraft({ providerId: 9 }));
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [lastSavedRecord, setLastSavedRecord] = useState(null);
  const [verifiedCard, setVerifiedCard] = useState(null);
  const [childProof, setChildProof] = useState(null);
  const [closeRefreshKey, setCloseRefreshKey] = useState(0);
  const closeBoxRef = useRef(null);

  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem(PROVIDER_STORAGE_KEY));
      if (THAI_MED_PROVIDERS.some((p) => p.id === saved)) {
        setPreferredProviderId(saved);
        setDraft((prev) => ({ ...prev, providerId: saved }));
      }
    } catch {
      // ignore storage errors
    }
  }, []);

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
      const p = opts.page !== undefined ? opts.page : page;
      setSearching(true);
      setSearchError('');
      try {
        const params = new URLSearchParams({
          action: 'search',
          q,
          moo: m,
          page: String(p),
        });
        const res = await fetch(`/api/thai-med?${params.toString()}`, {
          cache: 'no-store',
          credentials: 'same-origin',
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) throw new Error(data?.error || 'ค้นหารายชื่อไม่สำเร็จ');
        setStats(data.stats || { screenedToday: 0, outreachToday: 0, approvedPending: 0 });
        setRows(Array.isArray(data.rows) ? data.rows : []);
        setTotal(Number(data.total || 0));
        return Array.isArray(data.rows) ? data.rows : [];
      } catch (err) {
        setSearchError(err?.message || 'ค้นหารายชื่อไม่สำเร็จ');
        return [];
      } finally {
        setSearching(false);
      }
    },
    [query, moo, page]
  );

  useEffect(() => {
    if (user && ['staff', 'admin'].includes(user.role)) {
      runSearch({ page: 1 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const openPerson = useCallback(
    async (personRow) => {
      setSaveMessage('');
      setSaveError('');
      setSelected(personRow);
      setHistory([]);
      setTodayVitals(null);
      setScreenDate(bangkokToday());
      setDraft(createDefaultThaiMedDraft({ providerId: preferredProviderId }));
      setLastSavedRecord(null);
      setChildProof(null);
      setVerifiedCard((prev) => {
        const pCid = String(personRow?.cid || '').replace(/\D/g, '');
        return prev?.cid && pCid && prev.cid === pCid ? prev : null;
      });

      try {
        const res = await fetch(
          `/api/thai-med?action=detail&personId=${encodeURIComponent(personRow.personId)}`,
          { cache: 'no-store', credentials: 'same-origin' }
        );
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.ok) {
          if (data.person) {
            setSelected((prev) =>
              prev && prev.personId === personRow.personId
                ? {
                    ...prev,
                    cid: data.person.cid || prev.cid || '',
                    birthDate: data.person.birthDate || prev.birthDate || '',
                    maskedCid: data.person.maskedCid || prev.maskedCid || '',
                  }
                : prev
            );
          }
          const hist = Array.isArray(data.history) ? data.history : [];
          setHistory(hist);
          setTodayVitals(data.todayVitals || null);
          const today = data.today || bangkokToday();
          const todayRec =
            hist.find(
              (h) => h.screenDate === today && normalizeThaiMedServiceKind(h.serviceKind, h) === 'massage'
            ) || null;
          if (todayRec) {
            setDraft((prev) => ({
              ...prev,
              serviceKind: 'massage',
              inHospcodeService: todayRec.inHospcodeService === 'Y' ? 'Y' : 'N',
              bodyZoneKey: todayRec.bodyZoneKey || prev.bodyZoneKey,
              cc: todayRec.cc || prev.cc,
              icd10Primary: todayRec.icd10Primary || prev.icd10Primary,
              icd10ThaiMed: todayRec.icd10ThaiMed || prev.icd10ThaiMed,
              organId: Number(todayRec.organId || prev.organId),
              providerId: Number(todayRec.providerId || prev.providerId),
              resultId: Number(todayRec.resultId || prev.resultId),
              includeOpdFee: false,
              operations: Array.isArray(todayRec.operations)
                ? todayRec.operations
                    .map((o) => {
                      const m = resolveThaiMedOperation(o);
                      return m ? { key: m.key, itemId: m.itemId, icode: m.icode, minutes: o.minutes } : null;
                    })
                    .filter(Boolean)
                : prev.operations,
              herbalDrugs: [],
              vitals: { ...prev.vitals, ...(todayRec.vitals || {}) },
              redFlags: { ...prev.redFlags, ...(todayRec.redFlags || {}) },
              note: todayRec.note || '',
              nextAppointmentDate: todayRec.nextAppointmentDate || '',
            }));
            setLastSavedRecord(todayRec);
          } else if (data.todayVitals) {
            setDraft((prev) => ({
              ...prev,
              vitals: {
                ...prev.vitals,
                ...data.todayVitals,
              },
            }));
          }
        }
      } catch {
        // keep default draft
      }
    },
    [preferredProviderId]
  );

  const handleCardFound = useCallback(
    async (card, viaLabel, proofMeta = null) => {
      if (!validateCID(card?.cid).valid) {
        setCardMessage('เลขบัตรไม่ผ่านการตรวจสอบ กรุณาลองอ่านใหม่');
        return;
      }
      const cleanCid = String(card.cid || '').replace(/\D/g, '');
      setVerifiedCard({
        cid: cleanCid,
        viaText: viaLabel,
        proof: proofMeta || {
          method: 'smartcard_local',
          sawPhysicalCard: true,
        },
      });
      setQuery(cleanCid);
      setPage(1);
      const found = await runSearch({ q: cleanCid, page: 1 });
      if (found.length === 1) {
        setCardMessage(`อ่านบัตรสำเร็จ (${viaLabel}) — เปิดแบบฟอร์มของ ${found[0].name} แล้ว`);
        await openPerson(found[0]);
      } else if (found.length > 1) {
        setCardMessage(`อ่านบัตรสำเร็จ (${viaLabel}) — พบ ${found.length} รายการ`);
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
      const stationLabel = cardSource.stationLabel || cardSource.stationId || '';
      const via = usingRemote ? `จุดอ่านกลาง: ${stationLabel}` : 'E-Form Agent';
      await handleCardFound(card, via, {
        method: usingRemote ? 'smartcard_remote' : 'smartcard_local',
        stationId: usingRemote ? cardSource.stationId : '',
        stationLabel: usingRemote ? stationLabel : '',
        sawPhysicalCard: true,
      });
    } catch (err) {
      setCardMessage(err?.message || 'อ่านบัตรไม่สำเร็จ');
    } finally {
      cardBusy.current = false;
      setReadingCard(false);
    }
  };

  const summary = useMemo(() => computeThaiMedSummary(draft), [draft]);

  const setVitalsField = (key, value) => {
    setDraft((prev) => ({ ...prev, vitals: { ...prev.vitals, [key]: value } }));
  };

  const handleSelectZone = (zone) => {
    setDraft((prev) => ({
      ...prev,
      bodyZoneKey: zone.key,
      cc: zone.cc,
      icd10Primary: zone.icd10Primary,
      icd10ThaiMed: zone.icd10ThaiMed,
      organId: zone.organId,
    }));
  };

  const handleSelectProvider = (providerId) => {
    setPreferredProviderId(providerId);
    setDraft((prev) => ({ ...prev, providerId }));
    try {
      window.localStorage.setItem(PROVIDER_STORAGE_KEY, String(providerId));
    } catch {
      // ignore storage errors
    }
  };

  const toggleOperation = (op) => {
    setDraft((prev) => {
      const exists = prev.operations.some((o) => resolveThaiMedOperation(o)?.key === op.key);
      if (exists) {
        return {
          ...prev,
          operations: prev.operations.filter((o) => resolveThaiMedOperation(o)?.key !== op.key),
        };
      }
      const nextOps = op.exclusiveGroup
        ? prev.operations.filter((o) => resolveThaiMedOperation(o)?.exclusiveGroup !== op.exclusiveGroup)
        : prev.operations;
      return {
        ...prev,
        operations: [
          ...nextOps,
          { key: op.key, itemId: op.itemId, icode: op.icode, minutes: op.defaultMinutes },
        ],
      };
    });
  };

  const updateOperationMinutes = (opKey, minutes) => {
    setDraft((prev) => ({
      ...prev,
      operations: prev.operations.map((o) =>
        resolveThaiMedOperation(o)?.key === opKey ? { ...o, minutes } : o
      ),
    }));
  };

  const toggleHerbalDrug = (drug) => {
    setDraft((prev) => {
      const exists = prev.herbalDrugs.some((d) => d.icode === drug.icode);
      const herbalDrugs = exists
        ? prev.herbalDrugs.filter((d) => d.icode !== drug.icode)
        : [...prev.herbalDrugs, { icode: drug.icode, qty: drug.defaultQty }];
      return { ...prev, herbalDrugs };
    });
  };

  const adjustHerbalQty = (icode, delta) => {
    setDraft((prev) => ({
      ...prev,
      herbalDrugs: prev.herbalDrugs.map((d) =>
        d.icode === icode ? { ...d, qty: Math.max(1, Math.min(200, Number(d.qty || 1) + delta)) } : d
      ),
    }));
  };

  const updateHerbalNedReason = (icode, nedReason) => {
    setDraft((prev) => ({
      ...prev,
      herbalDrugs: prev.herbalDrugs.map((d) =>
        d.icode === icode ? { ...d, nedReason } : d
      ),
    }));
  };

  const switchServiceKind = (nextKind) => {
    const kind = normalizeThaiMedServiceKind(nextKind);
    if (draft.serviceKind === kind) return;
    setSaveMessage('');
    setSaveError('');
    const existing = history.find(
      (h) => h.screenDate === screenDate && normalizeThaiMedServiceKind(h.serviceKind, h) === kind
    );
    if (existing) {
      setDraft((prev) => ({
        ...createDefaultThaiMedDraft({ providerId: prev.providerId, serviceKind: kind }),
        inHospcodeService: existing.inHospcodeService === 'Y' ? 'Y' : 'N',
        bodyZoneKey: existing.bodyZoneKey || prev.bodyZoneKey,
        cc: existing.cc || prev.cc,
        icd10Primary: existing.icd10Primary || prev.icd10Primary,
        icd10ThaiMed: existing.icd10ThaiMed || prev.icd10ThaiMed,
        organId: Number(existing.organId || prev.organId),
        providerId: Number(existing.providerId || prev.providerId),
        resultId: Number(existing.resultId || 3),
        operations:
          kind === 'massage' && Array.isArray(existing.operations)
            ? existing.operations
                .map((o) => {
                  const m = resolveThaiMedOperation(o);
                  return m ? { key: m.key, itemId: m.itemId, icode: m.icode, minutes: o.minutes } : null;
                })
                .filter(Boolean)
            : [],
        herbalDrugs:
          kind === 'herbal' && Array.isArray(existing.herbalDrugs)
            ? existing.herbalDrugs.map((d) => ({ icode: d.icode, qty: d.qty, nedReason: d.nedReason || '' }))
            : [],
        vitals: { ...prev.vitals, ...(existing.vitals || {}) },
        redFlags: { ...prev.redFlags, ...(existing.redFlags || {}) },
        note: existing.note || '',
        nextAppointmentDate: existing.nextAppointmentDate || '',
      }));
      setLastSavedRecord(existing);
    } else {
      setDraft((prev) => ({
        ...createDefaultThaiMedDraft({ providerId: prev.providerId, serviceKind: kind }),
        inHospcodeService: prev.inHospcodeService,
        vitals: { ...prev.vitals },
        redFlags: { ...prev.redFlags },
      }));
      setLastSavedRecord(null);
    }
    setCloseRefreshKey((n) => n + 1);
  };

  const applyHerbalPreset = (preset) => {
    setDraft((prev) => ({
      ...prev,
      cc: preset.cc,
      icd10Primary: preset.icd10Primary,
      icd10ThaiMed: preset.icd10ThaiMed,
      organId: preset.organId,
    }));
  };

  const saveService = async (approveNow = false) => {
    if (!selected || saving) return;
    setSaving(true);
    setSaveMessage('');
    setSaveError('');
    try {
      const res = await fetch('/api/thai-med', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save',
          personId: selected.personId,
          screenDate,
          draft,
          approveNow,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) throw new Error(data?.error || 'บันทึกไม่สำเร็จ');
      setLastSavedRecord(data.record);
      const savedKind = normalizeThaiMedServiceKind(data.record?.serviceKind, data.record);
      setHistory((prev) => [
        data.record,
        ...prev.filter(
          (h) => !(h.screenDate === screenDate && normalizeThaiMedServiceKind(h.serviceKind, h) === savedKind)
        ),
      ]);
      setSaveMessage(
        approveNow
          ? `✅ บันทึก${savedKind === 'herbal' ? 'จ่ายยาสมุนไพร' : 'หัตถการนวด'}และตั้งสถานะรอส่งเข้า HOSxP เรียบร้อยแล้ว`
          : `✅ บันทึกข้อมูล${savedKind === 'herbal' ? 'จ่ายยาสมุนไพร' : 'หัตถการนวด'}เรียบร้อยแล้ว`
      );
      runSearch();
    } catch (err) {
      setSaveError(err?.message || 'บันทึกไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const saveApproveAndClose = async () => {
    if (!selected || saving) return;
    setSaving(true);
    setSaveMessage('');
    setSaveError('');
    try {
      const saveRes = await fetch('/api/thai-med', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save',
          personId: selected.personId,
          screenDate,
          draft,
          approveNow: true,
        }),
      });
      const saveData = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok || !saveData?.ok) throw new Error(saveData?.error || 'บันทึกไม่สำเร็จ');
      setLastSavedRecord(saveData.record);
      const savedKind = normalizeThaiMedServiceKind(saveData.record?.serviceKind, saveData.record);
      setHistory((prev) => [
        saveData.record,
        ...prev.filter(
          (h) => !(h.screenDate === screenDate && normalizeThaiMedServiceKind(h.serviceKind, h) === savedKind)
        ),
      ]);
      runSearch();

      const targetCid = String(selected.cid || '').replace(/\D/g, '');
      const activeProof =
        childProof ||
        (verifiedCard?.cid && targetCid && verifiedCard.cid === targetCid
          ? verifiedCard.proof
          : null);

      if (!activeProof || !/^\d{13}$/.test(targetCid)) {
        setCloseRefreshKey((n) => n + 1);
        setSaveMessage(
          '✅ บันทึกและอนุมัติส่ง LAN แล้ว — กรุณายืนยันตัวตนด้านล่างเพื่อกดปิดสิทธิ์ล่วงหน้า (ไม่ต้องรอเลข VN)'
        );
        closeBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      const closeRes = await fetch('/api/close-rights/request', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kpi: 'THAI_MED',
          serviceKind: savedKind,
          personId: selected.personId,
          cardCid: targetCid,
          confirm: true,
          allowPendingVisit: true,
          verification: activeProof,
        }),
      });
      const closeData = await closeRes.json().catch(() => ({}));
      setCloseRefreshKey((n) => n + 1);
      if (!closeRes.ok) {
        setSaveMessage(
          `✅ บันทึกและอนุมัติส่ง LAN แล้ว แต่ส่งคิวปิดสิทธิ์ไม่สำเร็จ: ${closeData?.error || 'กรุณากดยืนยันด้านล่าง'}`
        );
        closeBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      setSaveMessage(
        '✅ บันทึก + อนุมัติ + ส่งคิวปิดสิทธิ์ในครั้งเดียวแล้ว! ตัวเชื่อม LAN จะออก VN และปิดสิทธิ์ สปสช. ให้อัตโนมัติภายใน ~10–20 วินาที (รับคนถัดไปได้เลย)'
      );
    } catch (err) {
      setSaveError(err?.message || 'ดำเนินการไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const handlePrint = () => {
    if (!selected) return;
    const html = buildThaiMedPrintHtml({
      person: selected,
      record: { ...draft, screenDate },
      summary,
    });
    const win = window.open('', '_blank', 'width=820,height=900');
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  };

  const handlePrintAppointmentSlip = (overrideRecord = null) => {
    if (!selected) return;
    const targetRec = overrideRecord || { ...draft, screenDate };
    const targetSummary = overrideRecord ? computeThaiMedSummary(overrideRecord) : summary;
    const html = buildThaiMedAppointmentSlipHtml({
      person: selected,
      record: targetRec,
      summary: targetSummary,
    });
    const win = window.open('', '_blank', 'width=820,height=900');
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  };

  if (loading || !user || !['staff', 'admin'].includes(user.role)) {
    return (
      <div className="text-center py-5">
        <span className="spinner-border text-primary" />
      </div>
    );
  }

  const therapyOps = THAI_MED_OPERATIONS.filter((o) => o.group === 'therapy');
  const promoteOps = THAI_MED_OPERATIONS.filter((o) => o.group === 'promote');
  const postpartumOps = THAI_MED_OPERATIONS.filter((o) => o.group === 'postpartum');

  return (
    <>
      <TopBar />
      <main className="container py-3" style={{ maxWidth: 960, paddingBottom: selected ? 140 : 48 }}>
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div>
            <h1 className="h4 fw-bold mb-0" style={{ color: '#0f766e' }}>
              <i className="fa-solid fa-leaf me-2" aria-hidden="true" />
              บริการแพทย์แผนไทยนอกพื้นที่
            </h1>
            <small className="text-muted">
              แตะตำแหน่งปวดเลือก ICD-10 / Uxx • จ่ายยาสมุนไพร • ค่าเริ่มต้น: นอกสถานบริการ
            </small>
          </div>
          <a href="/screening" className="btn btn-sm btn-outline-secondary rounded-pill px-3">
            ← กลับหน้าคัดกรองรวม
          </a>
        </div>

        {/* Today KPI Strip */}
        <div className="row g-2 mb-3 text-center">
          <div className="col-4">
            <div className="card border-0 shadow-sm p-2" style={{ borderRadius: 12, borderLeft: '4px solid #0d9488' }}>
              <div className="h5 fw-bold mb-0 text-success">{stats.screenedToday}</div>
              <small className="text-muted">ให้บริการวันนี้</small>
            </div>
          </div>
          <div className="col-4">
            <div className="card border-0 shadow-sm p-2" style={{ borderRadius: 12, borderLeft: '4px solid #d97706' }}>
              <div className="h5 fw-bold mb-0 text-warning-emphasis">{stats.outreachToday}</div>
              <small className="text-muted">ออกหน่วยนอกพื้นที่</small>
            </div>
          </div>
          <div className="col-4">
            <div className="card border-0 shadow-sm p-2" style={{ borderRadius: 12, borderLeft: '4px solid #2563eb' }}>
              <div className="h5 fw-bold mb-0 text-primary">{stats.approvedPending}</div>
              <small className="text-muted">รอส่ง HOSxP</small>
            </div>
          </div>
        </div>

        {!selected ? (
          <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
            <div className="card-body p-3">
              <div className="mb-3">
                <CardReaderSourceBar
                  value={cardSource}
                  onChange={setCardSource}
                  onAutoCard={(card, meta) =>
                    handleCardFound(card, `จุดอ่านกลาง: ${meta?.stationLabel || 'Auto-listen'}`, {
                      method: 'smartcard_remote',
                      stationId: meta?.stationId || cardSource.stationId || '',
                      stationLabel: meta?.stationLabel || cardSource.stationLabel || '',
                      sawPhysicalCard: true,
                    })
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
                  {readingCard ? 'กำลังอ่านบัตร…' : 'อ่านบัตรประชาชนเพื่อเปิดฟอร์มแพทย์แผนไทย'}
                </button>
                <button
                  type="button"
                  className="btn btn-outline-secondary btn-sm w-100 mt-2 fw-semibold"
                  style={{ minHeight: 38, borderRadius: 10 }}
                  onClick={() => {
                    setHosxpLookupCid(String(query || '').replace(/\D/g, '').slice(0, 13));
                    setHosxpLookupOpen(true);
                  }}
                >
                  🔎 ดึงรายชื่อจาก HOSxP
                </button>
                {cardMessage && (
                  <p className="small text-primary mb-0 mt-1 fw-semibold" role="status">{cardMessage}</p>
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setPage(1);
                  runSearch({ page: 1 });
                }}
                className="mb-3"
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
                        <option key={m} value={m}>หมู่ {m}</option>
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

              {searchError && <div className="alert alert-danger small">{searchError}</div>}

              {searching ? (
                <div className="text-center py-4 text-muted">
                  <span className="spinner-border spinner-border-sm me-2" /> กำลังค้นหารายชื่อ…
                </div>
              ) : rows.length === 0 ? (
                <div className="text-center py-4 text-muted">
                  ไม่พบรายชื่อตามเงื่อนไขที่ค้นหา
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
                                  อายุ {p.age ?? '-'} ปี • บ้าน {p.house} ม.{p.moo}
                                </div>
                                {p.lastScreenDate && (
                                  <div className="small text-muted mt-1">
                                    ล่าสุด: {p.lastScreenDate} • {p.lastServiceText}
                                  </div>
                                )}
                              </div>
                              <div className="text-end flex-shrink-0">
                                {p.screenedToday ? (
                                  <span className="badge bg-success">ตรวจวันนี้ ✓</span>
                                ) : (
                                  <span className="badge bg-primary-subtle text-primary border border-primary-subtle">
                                    เปิดฟอร์ม ›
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
            {/* Selected Header */}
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
                    อายุ {selected.age ?? '-'} ปี • บ้าน {selected.house} ม.{selected.moo} • {selected.maskedCid}
                  </div>
                </div>
                {lastSavedRecord && (
                  <span className={`badge px-3 py-2 ${SYNC_BADGE[lastSavedRecord.hosxpSyncStatus]?.cls || 'bg-light text-dark'}`}>
                    {SYNC_BADGE[lastSavedRecord.hosxpSyncStatus]?.label || lastSavedRecord.hosxpSyncStatus}
                  </span>
                )}
              </div>
            </div>

            {/* Strict 2-Mode Switcher: Massage vs Herbal Dispensing (separate VNs) */}
            <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
              <div className="card-body p-2 p-md-3">
                <div className="small fw-bold text-muted mb-2">
                  เลือกประเภทบริการ (แยกคีย์คนละใบ / ออกแยกคนละ VN ในวันเดียวกันได้)
                </div>
                <div
                  className="d-grid gap-2"
                  style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
                >
                  {THAI_MED_SERVICE_KINDS.map((k) => {
                    const active = draft.serviceKind === k.key;
                    const doneToday = history.some(
                      (h) => h.screenDate === screenDate && normalizeThaiMedServiceKind(h.serviceKind, h) === k.key
                    );
                    return (
                      <button
                        key={k.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => switchServiceKind(k.key)}
                        className={`btn fw-bold text-start p-2 px-3 ${
                          active
                            ? k.key === 'herbal'
                              ? 'btn-success text-white shadow-sm'
                              : 'btn-primary text-white shadow-sm'
                            : 'btn-outline-secondary bg-white'
                        }`}
                        style={{ borderRadius: 12, minHeight: 54 }}
                      >
                        <div className="d-flex justify-content-between align-items-center gap-1">
                          <span style={{ fontSize: '.9rem' }}>{k.icon} {k.short}</span>
                          {doneToday && (
                            <span
                              className={`badge ${active ? 'bg-white text-dark' : 'bg-success-subtle text-success'}`}
                              style={{ fontSize: '.68rem' }}
                            >
                              บันทึกแล้ว ✓
                            </span>
                          )}
                        </div>
                        <div className="small fw-normal opacity-75" style={{ fontSize: '.72rem' }}>
                          {k.key === 'massage'
                            ? 'นวด/ประคบ/อบสมุนไพร (ไม่รวมยา)'
                            : 'จ่ายยาสมุนไพรอย่างเดียว (ไม่รวมนวด)'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Service Meta: Location Toggle (Default: นอกสถานบริการ) + Date + Provider */}
            <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
              <div className="card-body p-2 p-md-3 row g-2">
                <div className="col-12">
                  <label className="form-label small fw-bold mb-1">สถานที่ให้บริการ</label>
                  <div
                    className="d-grid gap-2"
                    style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
                  >
                    {THAI_MED_PLACES.map((pl) => {
                      const active = draft.inHospcodeService === pl.code;
                      return (
                        <button
                          key={pl.code}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setDraft((prev) => ({ ...prev, inHospcodeService: pl.code }))}
                          className={`btn btn-sm fw-bold ${
                            active
                              ? pl.code === 'N'
                                ? 'btn-warning text-dark shadow-sm'
                                : 'btn-primary text-white shadow-sm'
                              : 'btn-outline-secondary bg-white'
                          }`}
                          style={{ minHeight: 40, borderRadius: 10 }}
                        >
                          {pl.code === 'N' ? '🚐 ' : '🏥 '}
                          {pl.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="col-6">
                  <label className="form-label small fw-bold mb-1">วันที่ให้บริการ</label>
                  <input
                    type="date"
                    className="form-control form-control-sm"
                    style={{ minHeight: 38, fontSize: 16 }}
                    value={screenDate}
                    max={bangkokToday()}
                    onChange={(e) => setScreenDate(e.target.value)}
                  />
                </div>
                <div className="col-6">
                  <label className="form-label small fw-bold mb-1">ผู้ให้บริการหัตถการ</label>
                  <select
                    className="form-select form-select-sm"
                    style={{ minHeight: 38, fontSize: 15 }}
                    value={draft.providerId}
                    onChange={(e) => handleSelectProvider(Number(e.target.value))}
                  >
                    {THAI_MED_PROVIDERS.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Vitals & Safety Card */}
            <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
              <div className="card-body p-2 p-md-3">
                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                  <h2 className="h6 fw-bold mb-0">1. สัญญาณชีพ &amp; คัดกรองความปลอดภัยก่อนนวด</h2>
                  {todayVitals && (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary rounded-pill fw-semibold"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          vitals: { ...prev.vitals, ...todayVitals },
                        }))
                      }
                    >
                      📋 ดึงสัญญาณชีพคัดกรองวันนี้
                    </button>
                  )}
                </div>

                <div className="row g-2 mb-2">
                  <div className="col-4 col-md-2">
                    <label className="form-label text-muted fw-semibold mb-1 d-block text-center" style={{ fontSize: '.74rem' }}>BP บน</label>
                    <input type="number" inputMode="numeric" enterKeyHint="next" className="form-control s2570-num-input" placeholder="120" value={draft.vitals.bps} onChange={(e) => setVitalsField('bps', e.target.value)} />
                  </div>
                  <div className="col-4 col-md-2">
                    <label className="form-label text-muted fw-semibold mb-1 d-block text-center" style={{ fontSize: '.74rem' }}>BP ล่าง</label>
                    <input type="number" inputMode="numeric" enterKeyHint="next" className="form-control s2570-num-input" placeholder="80" value={draft.vitals.bpd} onChange={(e) => setVitalsField('bpd', e.target.value)} />
                  </div>
                  <div className="col-4 col-md-2">
                    <label className="form-label text-muted fw-semibold mb-1 d-block text-center" style={{ fontSize: '.74rem' }}>ชีพจร</label>
                    <input type="number" inputMode="numeric" enterKeyHint="next" className="form-control s2570-num-input" placeholder="80" value={draft.vitals.pulse} onChange={(e) => setVitalsField('pulse', e.target.value)} />
                  </div>
                  <div className="col-3 col-md-2">
                    <label className="form-label text-muted fw-semibold mb-1 d-block text-center" style={{ fontSize: '.74rem' }}>อุณหภูมิ</label>
                    <input type="number" inputMode="decimal" step="0.1" enterKeyHint="next" className="form-control s2570-num-input" placeholder="37" value={draft.vitals.temperature} onChange={(e) => setVitalsField('temperature', e.target.value)} />
                  </div>
                  <div className="col-3 col-md-1">
                    <label className="form-label text-muted fw-semibold mb-1 d-block text-center" style={{ fontSize: '.74rem' }}>น้ำหนัก</label>
                    <input type="number" inputMode="decimal" step="0.1" enterKeyHint="next" className="form-control s2570-num-input" placeholder="55" value={draft.vitals.bw} onChange={(e) => setVitalsField('bw', e.target.value)} />
                  </div>
                  <div className="col-3 col-md-1">
                    <label className="form-label text-muted fw-semibold mb-1 d-block text-center" style={{ fontSize: '.74rem' }}>ส่วนสูง</label>
                    <input type="number" inputMode="decimal" step="0.1" enterKeyHint="next" className="form-control s2570-num-input" placeholder="160" value={draft.vitals.height} onChange={(e) => setVitalsField('height', e.target.value)} />
                  </div>
                  <div className="col-3 col-md-2">
                    <label className="form-label text-muted fw-semibold mb-1 d-block text-center" style={{ fontSize: '.74rem' }}>รอบเอว</label>
                    <input type="number" inputMode="decimal" step="0.1" enterKeyHint="next" className="form-control s2570-num-input" placeholder="75" value={draft.vitals.waist} onChange={(e) => setVitalsField('waist', e.target.value)} />
                  </div>
                </div>

                <div className="d-flex flex-wrap gap-3 small mb-1">
                  <label className="d-flex align-items-center gap-1" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      className="form-check-input mt-0"
                      checked={Boolean(draft.redFlags?.hasOpenWound)}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          redFlags: { ...prev.redFlags, hasOpenWound: e.target.checked },
                        }))
                      }
                    />
                    <span>มีแผลเปิด/อักเสบเฉียบพลัน</span>
                  </label>
                  <label className="d-flex align-items-center gap-1" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      className="form-check-input mt-0"
                      checked={Boolean(draft.redFlags?.hasFracture)}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          redFlags: { ...prev.redFlags, hasFracture: e.target.checked },
                        }))
                      }
                    />
                    <span>สงสัยกระดูกหัก/เคลื่อน</span>
                  </label>
                  {summary.bmi !== null && (
                    <span className="text-muted ms-auto">BMI: <strong>{summary.bmi}</strong></span>
                  )}
                </div>

                {summary.safety.hasRedFlag && (
                  <div className="alert alert-danger py-2 px-3 small mb-0 mt-2" role="alert">
                    <strong>⚠️ แจ้งเตือนความปลอดภัยก่อนนวด:</strong>
                    <ul className="mb-0 ps-3 mt-1">
                      {summary.safety.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>

            {draft.serviceKind === 'massage' ? (
              <>
                {/* Body Map & Diagnosis (Massage mode only) */}
                <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
                  <div className="card-body p-2 p-md-3">
                    <h2 className="h6 fw-bold mb-2">2. ตำแหน่งปวด &amp; รหัสวินิจฉัย</h2>
                    <ThaiMedBodyMap selectedKey={draft.bodyZoneKey} onSelect={handleSelectZone} />
                    <div className="row g-2 mt-2">
                      <div className="col-12 col-md-6">
                        <label className="form-label small fw-bold mb-1">อาการสำคัญ (CC)</label>
                        <input
                          className="form-control form-control-sm"
                          style={{ fontSize: 15, minHeight: 38 }}
                          value={draft.cc}
                          onChange={(e) => setDraft((prev) => ({ ...prev, cc: e.target.value }))}
                        />
                      </div>
                      <div className="col-6 col-md-3">
                        <label className="form-label small fw-bold mb-1">ICD-10 (Type 1)</label>
                        <input
                          className="form-control form-control-sm text-uppercase"
                          style={{ fontSize: 15, minHeight: 38 }}
                          value={draft.icd10Primary}
                          onChange={(e) => setDraft((prev) => ({ ...prev, icd10Primary: e.target.value }))}
                        />
                      </div>
                      <div className="col-6 col-md-3">
                        <label className="form-label small fw-bold mb-1">รหัสแผนไทย (Type 4)</label>
                        <input
                          className="form-control form-control-sm text-uppercase"
                          style={{ fontSize: 15, minHeight: 38 }}
                          value={draft.icd10ThaiMed}
                          onChange={(e) => setDraft((prev) => ({ ...prev, icd10ThaiMed: e.target.value }))}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Operations Card (Massage mode only) */}
                <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
                  <div className="card-body p-2 p-md-3">
                    <h2 className="h6 fw-bold mb-2">3. หัตถการแพทย์แผนไทย (เลือกได้หลายรายการ)</h2>

                <div className="small fw-bold text-muted mb-1">การบำบัดรักษา:</div>
                <div className="d-flex flex-wrap gap-2 mb-2">
                  {therapyOps.map((op) => {
                    const active = draft.operations.some((o) => resolveThaiMedOperation(o)?.key === op.key);
                    return (
                      <button
                        key={op.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleOperation(op)}
                        className={`btn btn-sm fw-semibold ${
                          active ? 'btn-success text-white shadow-sm' : 'btn-outline-secondary bg-white'
                        }`}
                        style={{ borderRadius: 999, minHeight: 36 }}
                      >
                        {active ? '✓ ' : ''}{op.name} ({op.price} บ.{op.icode ? ` • ${op.icode}` : ''})
                      </button>
                    );
                  })}
                </div>

                <div className="small fw-bold text-muted mb-1">การส่งเสริมสุขภาพ (U778):</div>
                <div className="d-flex flex-wrap gap-2 mb-2">
                  {promoteOps.map((op) => {
                    const active = draft.operations.some((o) => resolveThaiMedOperation(o)?.key === op.key);
                    return (
                      <button
                        key={op.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleOperation(op)}
                        className={`btn btn-sm fw-semibold ${
                          active ? 'btn-primary text-white shadow-sm' : 'btn-outline-secondary bg-white'
                        }`}
                        style={{ borderRadius: 999, minHeight: 34 }}
                      >
                        {active ? '✓ ' : ''}{op.short}
                      </button>
                    );
                  })}
                </div>

                <div className="small fw-bold text-muted mb-1">การบริบาลหญิงหลังคลอด:</div>
                <div className="d-flex flex-wrap gap-2 mb-2">
                  {postpartumOps.map((op) => {
                    const active = draft.operations.some((o) => resolveThaiMedOperation(o)?.key === op.key);
                    return (
                      <button
                        key={op.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleOperation(op)}
                        className={`btn btn-sm fw-semibold ${
                          active ? 'btn-info text-white shadow-sm' : 'btn-outline-secondary bg-white'
                        }`}
                        style={{ borderRadius: 999, minHeight: 34 }}
                      >
                        {active ? '✓ ' : ''}{op.short}
                      </button>
                    );
                  })}
                </div>

                {summary.operations.length > 0 && (
                  <div className="border rounded-3 p-2 bg-light mt-2">
                    {summary.operations.map((op) => (
                      <div key={op.key} className="d-flex justify-content-between align-items-center gap-2 py-1 small">
                        <span className="fw-semibold">
                          {op.name}
                          {op.icode && (
                            <span className="badge bg-white text-secondary border ms-1" style={{ fontSize: '.7rem' }}>
                              รหัส {op.icode}
                            </span>
                          )}
                        </span>
                        <div className="d-flex align-items-center gap-2">
                          <input
                            type="number"
                            className="form-control form-control-sm text-center"
                            style={{ width: 64 }}
                            min={5}
                            max={240}
                            value={op.minutes}
                            onChange={(e) => updateOperationMinutes(op.key, e.target.value)}
                            aria-label={`เวลา ${op.name} นาที`}
                          />
                          <span className="text-muted">นาที</span>
                          <span className="fw-bold" style={{ minWidth: 54, textAlign: 'right' }}>
                            {op.price} บ.
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
              </>
            ) : (
              <>
                {/* Quick Symptom Presets & Diagnosis (Herbal mode only) */}
                <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
                  <div className="card-body p-2 p-md-3">
                    <h2 className="h6 fw-bold mb-2">2. อาการสำหรับจ่ายยาสมุนไพร &amp; รหัสวินิจฉัย</h2>
                    <div className="d-flex flex-wrap gap-1 mb-2">
                      {THAI_MED_HERBAL_PRESETS.map((preset) => {
                        const active = draft.icd10Primary === preset.icd10Primary && draft.cc === preset.cc;
                        return (
                          <button
                            key={preset.key}
                            type="button"
                            onClick={() => applyHerbalPreset(preset)}
                            className={`btn btn-sm fw-semibold ${active ? 'btn-success text-white' : 'btn-outline-secondary bg-white'}`}
                            style={{ borderRadius: 999, fontSize: '.78rem', minHeight: 34 }}
                          >
                            {preset.label} ({preset.icd10Primary})
                          </button>
                        );
                      })}
                    </div>
                    <div className="row g-2">
                      <div className="col-12 col-md-6">
                        <label className="form-label small fw-bold mb-1">อาการสำคัญ (CC)</label>
                        <input
                          className="form-control form-control-sm"
                          style={{ fontSize: 15, minHeight: 38 }}
                          value={draft.cc}
                          onChange={(e) => setDraft((prev) => ({ ...prev, cc: e.target.value }))}
                        />
                      </div>
                      <div className="col-6 col-md-3">
                        <label className="form-label small fw-bold mb-1">ICD-10 (Type 1)</label>
                        <input
                          className="form-control form-control-sm text-uppercase"
                          style={{ fontSize: 15, minHeight: 38 }}
                          value={draft.icd10Primary}
                          onChange={(e) => setDraft((prev) => ({ ...prev, icd10Primary: e.target.value }))}
                        />
                      </div>
                      <div className="col-6 col-md-3">
                        <label className="form-label small fw-bold mb-1">รหัสแผนไทย (Type 4)</label>
                        <input
                          className="form-control form-control-sm text-uppercase"
                          style={{ fontSize: 15, minHeight: 38 }}
                          value={draft.icd10ThaiMed}
                          onChange={(e) => setDraft((prev) => ({ ...prev, icd10ThaiMed: e.target.value }))}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Herbal Medicine Dispensing Card (Herbal mode only) */}
                <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
                  <div className="card-body p-2 p-md-3">
                    <h2 className="h6 fw-bold mb-2">
                      3. จ่ายยาสมุนไพร (แยก VN จากงานนวด • รายการที่มีจริงในคลัง HOSxP)
                    </h2>
                <div className="d-flex flex-wrap gap-1 mb-2">
                  {THAI_MED_HERBAL_DRUGS.map((drug) => {
                    const active = draft.herbalDrugs.some((d) => d.icode === drug.icode);
                    return (
                      <button
                        key={drug.icode}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleHerbalDrug(drug)}
                        className={`btn btn-sm fw-semibold ${
                          active ? 'btn-dark text-white shadow-sm' : 'btn-light border text-dark'
                        }`}
                        style={{ borderRadius: 999, fontSize: '.78rem', minHeight: 34 }}
                      >
                        {active ? '✓ ' : '+ '}{drug.short} ({drug.unitPrice} บ./{drug.unit})
                      </button>
                    );
                  })}
                </div>

                {summary.herbalDrugs.length > 0 && (
                  <div className="border rounded-3 p-2 bg-light d-flex flex-column gap-2">
                    {summary.herbalDrugs.map((drug) => {
                      const showNedHint = drug.nedClaimControl && !drug.nedReason;
                      return (
                        <div key={drug.icode} className="border-bottom pb-2 last-child-no-border">
                          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 small">
                            <div>
                              <div className="fw-bold text-dark">{drug.name}</div>
                              <div className="text-muted" style={{ fontSize: '.72rem' }}>
                                รหัส {drug.icode} • {drug.usageText}
                              </div>
                            </div>
                            <div className="d-flex align-items-center gap-1">
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary px-2 py-0"
                                onClick={() => adjustHerbalQty(drug.icode, -1)}
                              >
                                −
                              </button>
                              <span className="fw-bold px-2">{drug.qty} {drug.unit}</span>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary px-2 py-0"
                                onClick={() => adjustHerbalQty(drug.icode, 1)}
                              >
                                +
                              </button>
                              <span className="fw-bold text-success ms-2" style={{ minWidth: 58, textAlign: 'right' }}>
                                {drug.subtotal.toFixed(2)} บ.
                              </span>
                            </div>
                          </div>
                          <div className="d-flex flex-wrap align-items-center gap-2 mt-1">
                            <select
                              aria-label={`เหตุผลการใช้ยา DRUGREMARK สำหรับ ${drug.short}`}
                              className={`form-select form-select-sm ${showNedHint ? 'border-warning' : ''}`}
                              style={{ maxWidth: 340, fontSize: '.76rem' }}
                              value={drug.nedReason || ''}
                              onChange={(e) => updateHerbalNedReason(drug.icode, e.target.value)}
                            >
                              <option value="">DRUGREMARK: ไม่ระบุ (สิทธิ UC / ยาในบัญชี)</option>
                              {THAI_MED_NED_REASONS.map((r) => (
                                <option key={r.code} value={r.code}>{r.label}</option>
                              ))}
                            </select>
                            {showNedHint && (
                              <span className="small text-warning-emphasis fw-semibold" style={{ fontSize: '.72rem' }}>
                                ⚠️ สิทธิเบิกตรง/อปท. แนะนำระบุ DRUGREMARK (เช่น EC/ED) เพื่อกัน Error E114 ตอนส่งเบิก
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
              </>
            )}

            {/* Result & Summary */}
            <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
              <div className="card-body p-2 p-md-3">
                <h2 className="h6 fw-bold mb-2">5. ผลการรักษา &amp; สรุปค่าบริการ</h2>
                <div className="row g-2">
                  <div className="col-6">
                    <label className="form-label small fw-bold mb-1">ผลการรักษา</label>
                    <select
                      className="form-select form-select-sm"
                      style={{ minHeight: 38, fontSize: 15 }}
                      value={draft.resultId}
                      onChange={(e) => {
                        const nextResultId = Number(e.target.value);
                        setDraft((prev) => ({
                          ...prev,
                          resultId: nextResultId,
                          nextAppointmentDate:
                            nextResultId === 1 && !prev.nextAppointmentDate
                              ? suggestNextThaiMedAppointmentDate(screenDate, 7)
                              : prev.nextAppointmentDate,
                        }));
                      }}
                    >
                      {THAI_MED_SERVICE_RESULTS.map((r) => (
                        <option key={r.id} value={r.id}>{r.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="col-6">
                    <label className="form-label small fw-bold mb-1">
                      วันนัดต่อเนื่อง {draft.resultId === 1 && <span className="text-danger">*</span>}
                    </label>
                    <input
                      type="date"
                      className="form-control form-control-sm"
                      style={{ minHeight: 38, fontSize: 15 }}
                      value={draft.nextAppointmentDate}
                      onChange={(e) => setDraft((prev) => ({ ...prev, nextAppointmentDate: e.target.value }))}
                    />
                  </div>
                  <div className="col-12">
                    <label className="form-label small fw-bold mb-1">หมายเหตุ / คำแนะนำ</label>
                    <textarea
                      rows={2}
                      className="form-control form-control-sm"
                      placeholder="เช่น ประคบอุ่นเช้า-เย็น งดยกของหนัก"
                      value={draft.note}
                      onChange={(e) => setDraft((prev) => ({ ...prev, note: e.target.value }))}
                    />
                  </div>
                </div>

                {/* Live HOSxP Code & Total Preview */}
                <div className="p-2 px-3 rounded-3 mt-3 d-flex flex-wrap justify-content-between align-items-center gap-2" style={{ background: '#f0fdfa', border: '1px solid #99f6e4' }}>
                  <div className="d-flex flex-wrap gap-1 align-items-center small">
                    <span className="fw-bold text-success">สรุปรหัส:</span>
                    {summary.icd10Codes.map((c) => (
                      <span key={c} className="badge bg-white text-dark border">{c}</span>
                    ))}
                    <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle">
                      {draft.inHospcodeService === 'Y' ? 'ใน รพ.สต.' : 'นอกสถานที่'}
                    </span>
                    <span className="badge bg-light text-dark border">
                      {summary.totalMinutes} นาที
                    </span>
                  </div>
                  <div className="h5 fw-bold mb-0 text-success">
                    รวม {summary.grandTotal.toFixed(2)} บาท
                  </div>
                </div>

                {(draft.resultId === 1 || draft.nextAppointmentDate) && (
                  <div
                    className="mt-3 p-3 rounded-3 d-flex flex-wrap justify-content-between align-items-center gap-2"
                    style={{ background: '#ecfdf5', border: '1.5px dashed #0f766e' }}
                  >
                    <div className="small">
                      <div className="fw-bold text-success">
                        📅 เคสนัดต่อเนื่อง {draft.nextAppointmentDate ? `(นัดวันที่ ${draft.nextAppointmentDate})` : '(กรุณาระบุวันนัดด้านบน)'}
                      </div>
                      <div className="text-muted">
                        พิมพ์ใบนัดนวดต่อเนื่องขนาด A4 พร้อมคำแนะนำการเตรียมตัวให้ผู้รับบริการนำกลับมาในครั้งถัดไป
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-success fw-bold rounded-pill px-3"
                      onClick={() => handlePrintAppointmentSlip()}
                    >
                      📅 พิมพ์ใบนัดนวดต่อเนื่อง (A4)
                    </button>
                  </div>
                )}
              </div>
            </div>

            {saveMessage && <div className="alert alert-success fw-semibold mb-0" role="status">{saveMessage}</div>}
            {saveError && <div className="alert alert-danger fw-semibold mb-0" role="alert">{saveError}</div>}

            {screenDate === bangkokToday() && (
              <div ref={closeBoxRef}>
                <CloseRightsReview
                  key={`${selected.personId}:${draft.serviceKind}`}
                  person={selected}
                  kpi="THAI_MED"
                  serviceKind={draft.serviceKind}
                  serviceName={
                    draft.serviceKind === 'herbal'
                      ? 'จ่ายยาสมุนไพรแพทย์แผนไทย'
                      : 'หัตถการนวด/ประคบ/อบสมุนไพร'
                  }
                  date={screenDate}
                  result={summary.serviceText}
                  saved={Boolean(
                    lastSavedRecord &&
                      lastSavedRecord.screenDate === screenDate &&
                      normalizeThaiMedServiceKind(lastSavedRecord.serviceKind, lastSavedRecord) === draft.serviceKind
                  )}
                  busy={saving}
                  preVerifiedCard={verifiedCard}
                  refreshTrigger={closeRefreshKey}
                  onVerifiedProofChange={setChildProof}
                  onNextPerson={() => setSelected(null)}
                />
              </div>
            )}

            {history.length > 0 && (
              <div className="card border-0 shadow-sm" style={{ borderRadius: 16 }}>
                <div className="card-body p-3">
                  <h2 className="h6 fw-bold mb-2">ประวัติรับบริการแพทย์แผนไทย ({history.length} ครั้ง)</h2>
                  <div className="d-flex flex-column gap-2 small">
                    {history.slice(0, 6).map((h) => {
                      const hKind = normalizeThaiMedServiceKind(h.serviceKind, h);
                      return (
                      <div key={h.id || `${h.screenDate}:${hKind}`} className="d-flex flex-wrap justify-content-between align-items-center gap-2 border rounded-3 p-2">
                        <div>
                          <span className={`badge me-1 ${hKind === 'herbal' ? 'bg-success-subtle text-success border border-success-subtle' : 'bg-primary-subtle text-primary border border-primary-subtle'}`}>
                            {hKind === 'herbal' ? '🌿 ยาสมุนไพร' : '💆 นวด/หัตถการ'}
                          </span>
                          <strong>{h.screenDate}</strong> • {h.cc} • {h.serviceText} ({Number(h.grandTotal || 0).toFixed(2)} บ.)
                          {h.hosxpVn && (
                            <span className="badge bg-light text-dark border ms-1">VN: {h.hosxpVn}</span>
                          )}
                          {h.closeInfo?.authenCode && (
                            <span className="badge bg-success-subtle text-success border border-success-subtle ms-1">
                              🔐 {h.closeInfo.authenCode}
                            </span>
                          )}
                        </div>
                        <div className="d-flex align-items-center gap-1 flex-wrap">
                          {(Number(h.resultId) === 1 || h.nextAppointmentDate) && (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-success py-0 px-2 rounded-pill"
                              onClick={() => handlePrintAppointmentSlip(h)}
                            >
                              📅 ใบนัด
                            </button>
                          )}
                          <span className={`badge ${h.inHospcodeService === 'Y' ? 'bg-primary-subtle text-primary' : 'bg-warning-subtle text-warning-emphasis'}`}>
                            {h.inHospcodeService === 'Y' ? 'ใน รพ.สต.' : 'นอกสถานที่'}
                          </span>
                        </div>
                      </div>
                    );})}
                  </div>
                </div>
              </div>
            )}

            {/* Sticky 1-Row Mobile Action Bar */}
            <div
              className="position-fixed bottom-0 start-0 end-0 bg-white border-top shadow-lg pt-2 px-2"
              style={{ zIndex: 1030, paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 8px)' }}
            >
              <div className="container d-flex flex-nowrap gap-2 align-items-center justify-content-center px-0" style={{ maxWidth: 960 }}>
                <button
                  type="button"
                  className="btn btn-primary fw-bold flex-fill px-2"
                  style={{ minHeight: 44, borderRadius: 12, fontSize: '.86rem', whiteSpace: 'nowrap' }}
                  disabled={saving}
                  onClick={() => saveService(false)}
                >
                  {saving ? 'กำลังบันทึก…' : '💾 บันทึก'}
                </button>
                <button
                  type="button"
                  className="btn btn-success fw-bold flex-fill px-2"
                  style={{ minHeight: 44, borderRadius: 12, fontSize: '.84rem', whiteSpace: 'nowrap' }}
                  disabled={saving}
                  onClick={() => (screenDate === bangkokToday() ? saveApproveAndClose() : saveService(true))}
                >
                  {saving
                    ? 'กำลังดำเนินการ…'
                    : screenDate === bangkokToday()
                    ? '⚡ บันทึก+อนุมัติ+ปิดสิทธิ์'
                    : '🚀 บันทึก & รอส่ง HOSxP'}
                </button>
                <button
                  type="button"
                  className="btn btn-outline-dark fw-bold px-2 flex-shrink-0"
                  style={{ minHeight: 44, borderRadius: 12, fontSize: '.86rem', whiteSpace: 'nowrap' }}
                  onClick={handlePrint}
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
          onImported={(person) => {
            setHosxpLookupOpen(false);
            if (person?.cid) {
              setQuery(person.cid);
              runSearch({ q: person.cid, page: 1 });
            }
          }}
        />
      )}
    </>
  );
}
