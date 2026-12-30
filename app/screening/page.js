'use client';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { getSavedCardSource, readCardWithSource } from '@/lib/eform-card.mjs';
import CardReaderSourceBar from '@/components/CardReaderSourceBar';
import { calculateAge, validateCID, VALID_MOOS } from '@/lib/utils';
import { createScreeningSaver, screeningToday } from '@/lib/screening-save';
import { ScreeningHistory, ScreeningOverview } from '@/components/ScreeningWorkflow';
import RegistrationStatus from '@/components/RegistrationStatus';
import RegisterScreeningPerson from '@/components/RegisterScreeningPerson';
import HosxpLookupModal from '@/components/HosxpLookupModal';
import TopBar from '@/components/TopBar';
import CloseRightsReview from '@/components/CloseRightsReview';
import AnnualHealthScreening2570Modal from '@/components/survey/AnnualHealthScreening2570Modal';
import ScreeningReferralModal from '@/components/ScreeningReferralModal';
import GuidedTour from '@/components/GuidedTour';
import { GUIDED_TOURS } from '@/lib/guided-tour-config.mjs';

import { searchScreeningPeople, maskedScreeningCid } from '@/lib/screening-search';
import { buildHepHosxpCodes, HEP_HOSXP_MAPPING } from '@/lib/hep-screening-hosxp.mjs';

const KPI_INFO = {
  HEP:  { name:'คัดกรอง HBV/HCV', icon:'fa-virus', color:'#0891b2', desc:'เกิดก่อน พ.ศ.2535' },
  FOBT: { name:'ตรวจ Fit test', icon:'fa-microscope', color:'#d97706', desc:'อายุ 50-70 ปี' },
  HPV:  { name:'คัดกรอง HPV DNA', icon:'fa-dna', color:'#db2777', desc:'สตรี 30-60 ปี' },
  CHILD:{ name:'ประเมินพัฒนาการ', icon:'fa-baby', color:'#059669', desc:'เด็ก 0-5 ปี' }
};

export default function ScreeningPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [registerOpen,setRegisterOpen]=useState(false);
  const [hosxpLookupOpen, setHosxpLookupOpen] = useState(false);
  const [hosxpLookupCid, setHosxpLookupCid] = useState('');
  const [currentKPI, setCurrentKPI] = useState('ANNUAL2570');
  const [annualModalPerson, setAnnualModalPerson] = useState(null);
  const [referralModal, setReferralModal] = useState(null);
  const [annualQuery, setAnnualQuery] = useState('');
  const [annualMoo, setAnnualMoo] = useState('');
  const [annualFilter, setAnnualFilter] = useState('all');
  const [annualAgeGroup, setAnnualAgeGroup] = useState('all');
  const [showAnnualFilters, setShowAnnualFilters] = useState(false);
  const [annualCriteria, setAnnualCriteria] = useState({ q: '', moo: '', filter: 'all', ageGroup: 'all' });
  const [annualSearched, setAnnualSearched] = useState(false);
  const [annualPage, setAnnualPage] = useState(1);
  const [annualData, setAnnualData] = useState(null);
  const [annualLoading, setAnnualLoading] = useState(false);
  const [annualError, setAnnualError] = useState('');
  const [annualRefresh, setAnnualRefresh] = useState(0);
  const [readingCard,setReadingCard]=useState(false);
  const [cardMessage,setCardMessage]=useState('');
  const [cardSource,setCardSource]=useState(()=>getSavedCardSource()||{mode:'local',stationId:'',stationLabel:'',autoListen:false});
  const [verifiedCard, setVerifiedCard] = useState(null);
  const [childProof, setChildProof] = useState(null);
  const [closeRefreshKey, setCloseRefreshKey] = useState(0);
  const [autoCloseFobt, setAutoCloseFobt] = useState(false);
  const closeBoxRef = useRef(null);
  const cardRequest=useRef(0), cardBusy=useRef(false);
  useEffect(()=>()=>{cardRequest.current++;},[]);
  const [searchTerm, setSearchTerm] = useState('');
  const [candidates, setCandidates] = useState([]);
  const [searchMode, setSearchMode] = useState('auto');
  const [appliedTerm, setAppliedTerm] = useState('');
  const [page, setPage] = useState(1);
  const [loadError, setLoadError] = useState('');
  const requestId = useRef(0);
  const formRef=useRef(null);
  const [saveOk,setSaveOk]=useState(false);
  const [selected, setSelected] = useState(null);
  const [result, setResult] = useState('');
  const [screenDate, setScreenDate] = useState(screeningToday);
  const [hepHbv, setHepHbv] = useState('');
  const [hepHcv, setHepHcv] = useState('');
  const [hepPlace, setHepPlace] = useState(2);
  const [hepAllowAnnualRepeat, setHepAllowAnnualRepeat] = useState(false);
  const [hepDetailLoading, setHepDetailLoading] = useState(false);
  const [hepLoaded, setHepLoaded] = useState({ hbv: '', hcv: '', place: 2, allowAnnualRepeat: false, sourceLabel: '' });
  const [stats, setStats] = useState(null);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveMessage,setSaveMessage]=useState('');
  const saveRef=useRef(null); const saveLock=useRef(false);
  if(!saveRef.current) saveRef.current=createScreeningSaver(supabase);
  const search = useMemo(() => searchScreeningPeople([], appliedTerm, searchMode), [appliedTerm, searchMode]);
  const searching = searchTerm !== appliedTerm;
  const filtered = candidates;
  const worksheetName = useRef('');
  const annualVillageOptions = useMemo(() => {
    const allowed =
      user?.role === 'vhv'
        ? String(user.moo || '')
            .split(',')
            .map((m) => m.trim())
            .filter(Boolean)
        : VALID_MOOS;
    const merged = Array.from(new Set([...(allowed || []), ...(annualData?.villages || [])]));
    const collator = new Intl.Collator('th', { numeric: true });
    return (user?.role === 'vhv' ? allowed : merged).sort(collator.compare);
  }, [user, annualData?.villages]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const kpi = params.get('kpi');
    const name = (params.get('q') || '').trim();
    if (user?.role !== 'vhv' && Object.hasOwn(KPI_INFO, kpi)) {
      setCurrentKPI(kpi);
    } else {
      setCurrentKPI('ANNUAL2570');
      worksheetName.current = name;
    }
    if (name) {
      setSearchTerm(name);
      setAppliedTerm(name);
      setAnnualQuery(name);
      setAnnualCriteria({ q: name, moo: '', filter: 'all', ageGroup: 'all' });
      setAnnualSearched(true);
    }
  }, []);
  useEffect(() => {
    if (user?.role === 'vhv' && currentKPI !== 'ANNUAL2570') {
      setCurrentKPI('ANNUAL2570');
      setSelected(null);
      setCandidates([]);
      setStats(null);
      setLoadError('');
      setCardMessage('');
    }
  }, [user?.role, currentKPI]);
  const doSearch = () => { setAppliedTerm(searchTerm); setPage(1); setRetry(n=>n+1); };
  const handleAnnualSearch = (overrides = {}) => {
    const nextQ = overrides.q !== undefined ? overrides.q : annualQuery;
    const nextMoo = overrides.moo !== undefined ? overrides.moo : annualMoo;
    const nextFilter = overrides.filter !== undefined ? overrides.filter : annualFilter;
    const nextAgeGroup = overrides.ageGroup !== undefined ? overrides.ageGroup : annualAgeGroup;
    if (overrides.q !== undefined) setAnnualQuery(nextQ);
    if (overrides.moo !== undefined) setAnnualMoo(nextMoo);
    if (overrides.filter !== undefined) setAnnualFilter(nextFilter);
    if (overrides.ageGroup !== undefined) setAnnualAgeGroup(nextAgeGroup);
    setAnnualCriteria({
      q: String(nextQ || '').trim(),
      moo: nextMoo,
      filter: nextFilter,
      ageGroup: nextAgeGroup,
    });
    setAnnualPage(1);
    setAnnualSearched(true);
    setAnnualRefresh((n) => n + 1);
  };
  const resetAnnualSearch = () => {
    setAnnualQuery('');
    setAnnualMoo('');
    setAnnualFilter('all');
    setAnnualAgeGroup('all');
    setAnnualCriteria({ q: '', moo: '', filter: 'all', ageGroup: 'all' });
    setAnnualPage(1);
    setAnnualSearched(false);
    setAnnualData(null);
    setAnnualError('');
  };
  useEffect(() => { const timer=setTimeout(()=>setAppliedTerm(searchTerm),300);return ()=>clearTimeout(timer); },[searchTerm]);
  useEffect(() => {
    if (!user || currentKPI !== 'ANNUAL2570' || !annualSearched) return;
    let active = true;
    const controller = new AbortController();
    setAnnualLoading(true);
    setAnnualError('');
    const qs = new URLSearchParams({
      mode: 'search',
      q: annualCriteria.q,
      moo: annualCriteria.moo,
      filter: annualCriteria.filter,
      ageGroup: annualCriteria.ageGroup,
      page: String(annualPage),
    });
    fetch(`/api/health-screening-2570?${qs.toString()}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => res.json().then((j) => ({ ok: res.ok, j })))
      .then(({ ok, j }) => {
        if (!active) return;
        if (!ok || !j?.ok) throw new Error(j?.error || 'โหลดข้อมูลไม่สำเร็จ');
        setAnnualData(j);
      })
      .catch((err) => {
        if (active && err.name !== 'AbortError') {
          setAnnualError(err.message || 'โหลดรายชื่อคัดกรองปี 2570 ไม่สำเร็จ');
        }
      })
      .finally(() => {
        if (active) setAnnualLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [user, currentKPI, annualSearched, annualCriteria, annualPage, annualRefresh]);

  useEffect(() => { if (!loading && !user) router.push('/login'); }, [user, loading, router]);
  useEffect(() => {
    if (!user || user.role === 'vhv' || currentKPI !== 'HEP' || !selected?.personId) return;
    let active = true;
    const controller = new AbortController();
    setHepHbv('');
    setHepHcv('');
    setHepPlace(2);
    setHepAllowAnnualRepeat(false);
    setHepLoaded({ hbv: '', hcv: '', place: 2, allowAnnualRepeat: false, sourceLabel: '' });
    setHepDetailLoading(true);
    fetch(`/api/hep-screening?personId=${encodeURIComponent(selected.personId)}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => res.json().then((j) => ({ ok: res.ok, j })))
      .then(({ ok, j }) => {
        if (!active || !ok || !j?.ok || !j.item) return;
        const nextHbv = j.item.hbvResult || '';
        const nextHcv = j.item.hcvResult || '';
        const nextPlace = Number(j.item.servicePlaceTypeId) === 1 ? 1 : 2;
        const nextAnnual = Boolean(j.item.allowAnnualRepeat || j.item.isVhvPerson);
        setHepHbv(nextHbv);
        setHepHcv(nextHcv);
        setHepPlace(nextPlace);
        setHepAllowAnnualRepeat(nextAnnual);
        setHepLoaded({
          hbv: nextHbv,
          hcv: nextHcv,
          place: nextPlace,
          allowAnnualRepeat: nextAnnual,
          sourceLabel: j.item.sourceLabel || '',
        });
        if (j.item.screenDate && (!selected.screenDate || selected.screenDate === '-')) {
          setScreenDate(j.item.screenDate);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setHepDetailLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [user, currentKPI, selected?.personId]);

  const hepHosxpPreview = useMemo(
    () => buildHepHosxpCodes({ hbvResult: hepHbv, hcvResult: hepHcv }),
    [hepHbv, hepHcv]
  );

  const dirty =
    selected &&
    (currentKPI === 'HEP'
      ? hepHbv !== hepLoaded.hbv ||
        hepHcv !== hepLoaded.hcv ||
        hepPlace !== hepLoaded.place ||
        hepAllowAnnualRepeat !== hepLoaded.allowAnnualRepeat ||
        screenDate !==
          (selected.screenDate && selected.screenDate !== '-' ? selected.screenDate : screeningToday())
      : result !== (selected.hasResult ? selected.status : '') ||
        screenDate !==
          (selected.screenDate && selected.screenDate !== '-' ? selected.screenDate : screeningToday()));
  const canLeave=()=>!dirty||window.confirm('มีผลที่ยังไม่ได้บันทึก ต้องการออกจากรายการนี้หรือไม่?');
  useEffect(()=>{if(selected){formRef.current?.scrollIntoView({behavior:'smooth',block:'start'}); setAutoCloseFobt(false); setChildProof(null); setVerifiedCard((prev)=>{const pCid=String(selected?.cid||'').replace(/\D/g,''); return prev?.cid&&pCid&&prev.cid===pCid?prev:null;});}},[selected?.personId]);
  const applyReadCardResult = (card, sourceLabel = '', proofMeta = null) => {
    if (!validateCID(card?.cid).valid) {
      setCardMessage('เลขบัตรไม่ผ่านการตรวจสอบ กรุณาลองอ่านใหม่');
      return;
    }
    const cleanCid = String(card.cid || '').replace(/\D/g, '');
    setVerifiedCard({
      cid: cleanCid,
      viaText: sourceLabel || 'อ่านบัตรตอนค้นหา',
      proof: proofMeta || { method: 'smartcard_local', sawPhysicalCard: true },
    });
    setSelected(null);setSaveMessage('');setSaveOk(false);
    if (user?.role === 'vhv' || currentKPI === 'ANNUAL2570') {
      setAnnualQuery(cleanCid);
      setAnnualCriteria({
        q: cleanCid,
        moo: annualMoo,
        filter: annualFilter,
        ageGroup: annualAgeGroup,
      });
      setAnnualPage(1);
      setAnnualSearched(true);
      setAnnualRefresh(n=>n+1);
    } else {
      setSearchMode('cid');setSearchTerm(cleanCid);setAppliedTerm(cleanCid);setPage(1);setRetry(n=>n+1);
    }
    setCardMessage(`อ่านบัตรแล้ว${sourceLabel ? ` (${sourceLabel})` : ''} — ค้นหารายชื่อในฐานข้อมูล กรุณาตรวจรายชื่อก่อนบันทึกผล`);
  };
  const handleAutoCard = (card, meta) => {
    if (cardBusy.current || saving || !currentKPI || !canLeave()) return;
    applyReadCardResult(
      card,
      `จุดอ่านกลาง: ${meta?.stationLabel || cardSource.stationLabel || 'Auto-listen'}`,
      {
        method: 'smartcard_remote',
        stationId: meta?.stationId || cardSource.stationId || '',
        stationLabel: meta?.stationLabel || cardSource.stationLabel || '',
        sawPhysicalCard: true,
      }
    );
  };
  const handleReadCard=async()=>{
    if(cardBusy.current||saving||!currentKPI||!canLeave())return;
    const token=++cardRequest.current;
    const usingRemote = cardSource?.mode === 'remote' && Boolean(cardSource?.stationId);
    cardBusy.current=true;setReadingCard(true);
    setCardMessage(usingRemote ? `กำลังอ่านบัตรจากจุดกลาง "${cardSource.stationLabel || cardSource.stationId}"…` : 'กำลังอ่านบัตรประชาชน…');
    try{
      const card=await readCardWithSource(cardSource);
      if(token!==cardRequest.current)return;
      const stationLabel = cardSource.stationLabel || cardSource.stationId || '';
      applyReadCardResult(
        card,
        usingRemote ? `จุดอ่านกลาง: ${stationLabel}` : 'E-Form Agent เครื่องนี้',
        {
          method: usingRemote ? 'smartcard_remote' : 'smartcard_local',
          stationId: usingRemote ? cardSource.stationId : '',
          stationLabel: usingRemote ? stationLabel : '',
          sawPhysicalCard: true,
        }
      );
    }catch(error){if(token===cardRequest.current)setCardMessage(error instanceof SyntaxError?'ข้อมูลบัตรไม่สมบูรณ์ กรุณาลองใหม่':error.message);}
    finally{cardBusy.current=false;setReadingCard(false);}
  };
  const selectKPI = type => {
    if (user?.role === 'vhv' && type !== 'ANNUAL2570') return;
    if(!canLeave())return;
    cardRequest.current++; setCardMessage('');
    requestId.current += 1;
    const name = worksheetName.current;
    worksheetName.current = '';
    setCurrentKPI(type); setSelected(null); setSearchTerm(name); setAppliedTerm(name);
    setPage(1); setCandidates([]); setStats(null); setLoadError('');
  };
  useEffect(() => {
    const request=++requestId.current;
    const controller=new AbortController();
    setCandidates([]); setStats(null); setLoadError(''); setLoadingCandidates(false);
    if (!user || user.role === 'vhv' || !currentKPI || currentKPI === 'ANNUAL2570' || searching || !search.ready) return;
    setLoadingCandidates(true);
    (async()=>{
      try {
        const {data,error}=await supabase.rpc('screening_search', {
          p_kpi:currentKPI,p_query:appliedTerm,p_mode:searchMode,p_page:page
        }).abortSignal(controller.signal);
        if (request!==requestId.current || controller.signal.aborted) return;
        if(error) throw error;
        setCandidates((data.rows||[]).map(r=>({
          personId:r.person_id,cid:r.cid||'-',name:(r.title||'')+(r.fname||'')+' '+(r.lname||''),
          birthDate:r.birth_date||'',
          eligible:r.eligible,age:calculateAge(r.birth_date),house:r.house,moo:r.moo,status:r.screen_result||'-',
          screenDate:r.screen_date||'-',hasResult:!['','-','รอผล'].includes(r.screen_result||'')
        })));
        setStats({total:data.total,done:data.done,pending:data.total-data.done,nonTarget:data.non_target_count||0});
      } catch(e) {
        if(request===requestId.current && !controller.signal.aborted) {
          setLoadError('ค้นหาไม่สำเร็จ กรุณาลองใหม่');
        }
      } finally { if(request===requestId.current)setLoadingCandidates(false); }
    })();
    return ()=>{controller.abort();requestId.current+=1;};
  },[user,currentKPI,appliedTerm,searchMode,page,retry,searching,search.ready]);

  const handleSave = async () => {
    if (user?.role === 'vhv') return;
    if(saveLock.current) return; saveLock.current=true;
    setSaving(true); setSaveMessage('');setSaveOk(false);
    try {
      if (currentKPI === 'HEP') {
        const res = await fetch('/api/hep-screening', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'save_detail',
            personId: selected?.personId,
            hbvResult: hepHbv,
            hcvResult: hepHcv,
            screenDate,
            servicePlaceTypeId: hepPlace,
            allowAnnualRepeat: hepAllowAnnualRepeat,
          }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j?.ok) {
          throw new Error(j?.error || 'บันทึกผลคัดกรอง HBV/HCV ไม่สำเร็จ');
        }
        setResult(j.combinedResult);
        setHepLoaded({
          hbv: j.hbvResult,
          hcv: j.hcvResult,
          place: j.servicePlaceTypeId,
          allowAnnualRepeat: Boolean(j.allowAnnualRepeat),
          sourceLabel: 'หน้าคัดกรอง HBV/HCV',
        });
        setSelected((p) => ({
          ...p,
          status: j.combinedResult,
          screenDate: j.screenDate,
          hasResult: true,
        }));
        setRetry((n) => n + 1);
        setSaveOk(true);
        const hbvText = j.hbvResult === 'positive' ? 'บวก' : j.hbvResult === 'negative' ? 'ลบ' : 'ไม่ได้ตรวจ';
        const hcvText = j.hcvResult === 'positive' ? 'บวก' : j.hcvResult === 'negative' ? 'ลบ' : 'ไม่ได้ตรวจ';
        setSaveMessage(`บันทึกผลแยก HBV (${hbvText}) / HCV (${hcvText}) สำเร็จ และอัปเดตคิวส่ง HOSxP แล้ว`);
        return;
      }
      const row=await saveRef.current({personId:selected?.personId,type:currentKPI,result,date:screenDate});
      if(!row) return;
      setSelected(p=>({...p,status:result,screenDate,hasResult:true}));
      setRetry(n=>n+1);setSaveOk(true);
      setSaveMessage('บันทึกสำเร็จ และตรวจสอบผลกับวันที่จากฐานข้อมูลแล้ว');
    } catch(e) { setSaveMessage(e.message || 'บันทึกไม่สำเร็จ ข้อมูลที่กรอกยังอยู่ กรุณาลองใหม่'); }
    finally { saveLock.current=false; setSaving(false); }
  };
  const handleSaveApproveAndClose = async () => {
    if (user?.role === 'vhv' || !selected || !['HEP', 'FOBT'].includes(currentKPI)) return;
    if (saveLock.current) return;
    saveLock.current = true;
    setSaving(true);
    setSaveMessage('');
    setSaveOk(false);
    try {
      const targetCid = String(selected?.cid || '').replace(/\D/g, '');
      const activeProof =
        childProof ||
        (verifiedCard?.cid && targetCid && verifiedCard.cid === targetCid
          ? verifiedCard.proof
          : null);

      if (currentKPI === 'HEP') {
        const res = await fetch('/api/hep-screening', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'save_detail',
            personId: selected.personId,
            hbvResult: hepHbv,
            hcvResult: hepHcv,
            screenDate,
            servicePlaceTypeId: hepPlace,
            allowAnnualRepeat: hepAllowAnnualRepeat,
          }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j?.ok) throw new Error(j?.error || 'บันทึกผลคัดกรอง HBV/HCV ไม่สำเร็จ');
        setResult(j.combinedResult);
        setHepLoaded({
          hbv: j.hbvResult,
          hcv: j.hcvResult,
          place: j.servicePlaceTypeId,
          allowAnnualRepeat: Boolean(j.allowAnnualRepeat),
          sourceLabel: 'หน้าคัดกรอง HBV/HCV',
        });
        setSelected((p) => ({
          ...p,
          status: j.combinedResult,
          screenDate: j.screenDate,
          hasResult: true,
        }));
        setRetry((n) => n + 1);

        const appRes = await fetch('/api/hep-screening', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'approve_for_lan', personId: selected.personId }),
        });
        const appJson = await appRes.json().catch(() => ({}));
        if (!appRes.ok || !appJson?.ok) throw new Error(appJson?.error || 'อนุมัติส่ง LAN ไม่สำเร็จ');

        setSaveOk(true);
        if (!activeProof || !/^\d{13}$/.test(targetCid)) {
          setCloseRefreshKey((n) => n + 1);
          setSaveMessage('✅ บันทึกและอนุมัติ HBV/HCV ส่ง LAN แล้ว — กรุณายืนยันตัวตนด้านล่างเพื่อกดปิดสิทธิ์ล่วงหน้า');
          closeBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        const closeRes = await fetch('/api/close-rights/request', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kpi: 'HEP',
            personId: selected.personId,
            cardCid: targetCid,
            confirm: true,
            allowPendingVisit: true,
            verification: activeProof,
          }),
        });
        const closeJson = await closeRes.json().catch(() => ({}));
        setCloseRefreshKey((n) => n + 1);
        if (!closeRes.ok) {
          setSaveMessage(`✅ บันทึกและอนุมัติส่ง LAN แล้ว แต่ส่งคิวปิดสิทธิ์ไม่สำเร็จ: ${closeJson?.error || 'กรุณากดยืนยันด้านล่าง'}`);
          closeBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        setSaveMessage('✅ บันทึก + อนุมัติ + ส่งคิวปิดสิทธิ์ HBV/HCV ในครั้งเดียวแล้ว! ตัวเชื่อม LAN จะออก VN และปิดสิทธิ์อัตโนมัติ (~10–20 วินาที)');
        return;
      }

      // FOBT flow: save -> approve -> prepare -> arm autoCloseOnVn
      const row = await saveRef.current({ personId: selected.personId, type: currentKPI, result, date: screenDate });
      if (!row) return;
      setSelected((p) => ({ ...p, status: result, screenDate, hasResult: true }));
      setRetry((n) => n + 1);

      const readyRes = await fetch('/api/close-rights/readiness', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ personId: selected.personId, kpi: 'FOBT' }),
      });
      const readyJson = await readyRes.json().catch(() => ({}));
      const det = readyJson?.statusDetail;
      if (det?.historyId) {
        if (!det.isApproved) {
          const { error: appErr } = await supabase.rpc('screening_review_approve', { p_history: det.historyId });
          if (appErr) throw new Error(appErr.message || 'อนุมัติผลคัดกรองไม่สำเร็จ');
        }
        if (!det.isPrepared) {
          const labResult = det.labResult || (result === 'ปกติ' ? 'Negative' : 'Positive');
          const { error: prepErr } = await supabase.rpc('hosxp_fit_prepare', {
            p_history: det.historyId,
            p_confirmed_result: labResult,
          });
          if (prepErr) throw new Error(prepErr.message || 'เตรียมรายการส่ง HOSxP ไม่สำเร็จ');
        }
      }
      setSaveOk(true);
      setCloseRefreshKey((n) => n + 1);
      if (activeProof && /^\d{13}$/.test(targetCid)) {
        setAutoCloseFobt(true);
        setSaveMessage('✅ บันทึก + อนุมัติ + เตรียมส่ง HOSxP แล้ว! ระบบจะรอเลข VN (~12 วิ) และยิงปิดสิทธิ์ให้อัตโนมัติ');
      } else {
        setSaveMessage('✅ บันทึก + อนุมัติ + เตรียมส่ง HOSxP แล้ว — กรุณายืนยันตัวตนด้านล่างเพื่อปิดสิทธิ์');
        closeBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    } catch (e) {
      setSaveMessage(e.message || 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  };

  if (loading || !user) return <div className="text-center py-5"><span className="spinner-border text-primary"/></div>;
  const isVhv = user.role === 'vhv';

  return (
    <>
      {['staff','admin'].includes(user.role) && <RegistrationStatus key={String(registerOpen)} />}
      {registerOpen && ['staff','admin'].includes(user.role) && <RegisterScreeningPerson onClose={()=>setRegisterOpen(false)} onRegistered={cid=>{setRegisterOpen(false);setSearchMode('cid');setSearchTerm(cid);setAppliedTerm(cid);setPage(1);setRetry(n=>n+1);setCardMessage('เพิ่มทะเบียนเว็บแล้ว รอตรวจทะเบียน HOSxP ยังไม่มีการสร้าง HN/visit');}} />}
      {hosxpLookupOpen && ['staff','admin'].includes(user.role) && (
        <HosxpLookupModal
          initialCid={hosxpLookupCid}
          onClose={() => setHosxpLookupOpen(false)}
          onImported={(imported) => {
            setHosxpLookupOpen(false);
            if (currentKPI === 'ANNUAL2570') {
              setAnnualQuery(imported.cid);
              setAnnualCriteria({ q: imported.cid, moo: '', filter: 'all', ageGroup: 'all' });
              setAnnualPage(1);
              setAnnualSearched(true);
              setAnnualRefresh((n) => n + 1);
            } else {
              setSearchMode('cid');
              setSearchTerm(imported.cid);
              setAppliedTerm(imported.cid);
              setPage(1);
              setRetry((n) => n + 1);
            }
            setCardMessage(`✅ ดึงข้อมูล ${imported.name} จาก HOSxP เข้าสู่ระบบแล้ว${imported.linked ? ' (ผูก HN แล้ว)' : ''}`);
          }}
        />
      )}
      <TopBar />
      <div className="container survey-page screening-mobile py-3" style={{maxWidth:900}}>
        <h5 className="text-center mb-3 fw-bold" style={{color:'var(--primary)'}}>
          <i className="fa-solid fa-clipboard-check"/> {isVhv ? 'คัดกรองภาวะสุขภาพประจำปี 2570' : 'บันทึกผลการคัดกรอง'}
        </h5>

        {!isVhv && (
          <div className="d-flex gap-2 mb-3">
            <a href="/" className="btn btn-outline-primary btn-sm flex-fill rounded-pill"><i className="fa-solid fa-magnifying-glass"/> สำรวจ</a>
            <a href="/dashboard" className="btn btn-outline-primary btn-sm flex-fill rounded-pill"><i className="fa-solid fa-chart-line"/> Dashboard</a>
            <span className="btn btn-sm flex-fill rounded-pill text-white" style={{background:'var(--primary)'}}><i className="fa-solid fa-clipboard-check"/> คัดกรอง</span>
          </div>
        )}

        {/* Main Mode & KPI Buttons (สำหรับเจ้าหน้าที่ — อสม. ทำเฉพาะคัดกรองปี 2570) */}
        {!isVhv && (
          <div className="card border-0 shadow-sm mb-3 p-3" style={{borderRadius:14}}>
            <button
              type="button"
              disabled={saving}
              onClick={() => selectKPI('ANNUAL2570')}
              className={`btn w-100 fw-bold mb-2 ${
                currentKPI === 'ANNUAL2570'
                  ? 'btn-primary text-white shadow-sm'
                  : 'btn-outline-primary'
              }`}
              style={{ minHeight: 50, borderRadius: 12, fontSize: '.98rem' }}
            >
              🩺 คัดกรองภาวะสุขภาพประจำปี 2570 (แบบฟอร์มรวม 22 หมวด + รหัส PP Special)
            </button>
            <a
              href="/dental"
              className="btn btn-outline-success w-100 fw-bold mb-2"
              style={{ minHeight: 44, borderRadius: 12, fontSize: '.92rem' }}
            >
              🦷 คัดกรองตรวจฟันทุกกลุ่มวัย (Odontogram + เตรียมส่ง HOSxP)
            </a>
            <div className="row g-2">
              {Object.entries(KPI_INFO).map(([key, info]) => (
                <div className="col-6 col-md-3" key={key}>
                  <button disabled={saving} onClick={() => selectKPI(key)} className={`btn btn-sm w-100 kpi-btn ${currentKPI === key ? `btn-${key==='HEP'?'info':key==='FOBT'?'warning':key==='HPV'?'danger':'success'} active` : `btn-outline-${key==='HEP'?'info':key==='FOBT'?'warning':key==='HPV'?'danger':'success'}`}`}>
                    <i className={`fa-solid ${info.icon} fa-lg mb-1 d-block`}/><small className="fw-bold">{info.name}</small>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {(isVhv || currentKPI === 'ANNUAL2570') && (
          <div className="fade-in">
            {annualSearched && annualData?.stats && (
              <div className="row text-center g-2 mb-3">
                {[
                  { label: 'กลุ่มเป้าหมายทั้งหมด', val: annualData.stats.total, color: '#2563eb' },
                  { label: 'คัดกรองปี 70 แล้ว', val: annualData.stats.screened, color: '#059669' },
                  { label: 'รอคัดกรองปี 70', val: annualData.stats.pending, color: '#d97706' },
                  { label: 'พบความเสี่ยง', val: annualData.stats.withRisk, color: '#dc2626' },
                ].map(({ label, val, color }) => (
                  <div className="col-6 col-md-3" key={label}>
                    <div className="card border-0 shadow-sm p-2" style={{ borderLeft: `4px solid ${color}`, borderRadius: 12 }}>
                      <h5 className="mb-0 fw-bold" style={{ color }}>{Number(val || 0).toLocaleString('th-TH')}</h5>
                      <small className="text-muted">{label}</small>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="card shadow-sm border" style={{ borderRadius: 16, borderColor: '#e2e8f0' }}>
              <div className="card-header text-white py-2 px-3 d-flex align-items-center justify-content-between gap-2" style={{ background: 'var(--primary)', borderRadius: '15px 15px 0 0' }}>
                <div style={{ minWidth: 0 }}>
                  <h6 className="mb-0 fw-bold text-truncate">
                    🩺 คัดกรองภาวะสุขภาพประจำปี 2570
                  </h6>
                  <small className="opacity-75 d-none d-md-block">
                    ค้นหาผู้รับบริการ กดเปิดแบบฟอร์ม 22 หมวด บันทึกผล คำนวณรหัส PP Special และพิมพ์ใบคัดกรอง A4
                  </small>
                </div>
                <div className="d-flex align-items-center gap-1 flex-shrink-0">
                  <GuidedTour
                    tourId="screening"
                    steps={GUIDED_TOURS['screening']}
                    enabled={isVhv}
                  />
                  <span className="badge bg-white text-primary fw-bold flex-shrink-0" style={{ fontSize: '.74rem' }}>
                    22 หมวด
                  </span>
                </div>
              </div>
              <div className="card-body p-3">
                {!isVhv && (
                  <div className="mb-3">
                    <CardReaderSourceBar
                      value={cardSource}
                      onChange={setCardSource}
                      onAutoCard={handleAutoCard}
                      disabled={readingCard || saving}
                      compact
                    />
                    <button
                      type="button"
                      className="btn btn-outline-primary w-100"
                      onClick={handleReadCard}
                      disabled={readingCard || saving}
                    >
                      <i className="fa-solid fa-id-card me-2" aria-hidden="true" />
                      {readingCard
                        ? 'กำลังอ่านบัตร…'
                        : cardSource?.mode === 'remote' && cardSource?.stationId
                        ? `อ่านบัตรจากจุดกลาง (${cardSource.stationLabel || cardSource.stationId}) — คัดกรองปี 2570`
                        : 'อ่านบัตรประชาชนเพื่อค้นหา (คัดกรองปี 2570)'}
                    </button>
                    {['staff', 'admin'].includes(user.role) && (
                      <div className="d-flex flex-wrap gap-2 mt-2">
                        <button
                          type="button"
                          className="btn btn-outline-primary btn-sm flex-fill fw-semibold"
                          style={{ minHeight: 38 }}
                          disabled={readingCard || saving}
                          onClick={() => {
                            setHosxpLookupCid(String(annualQuery || '').replace(/\D/g, '').slice(0, 13));
                            setHosxpLookupOpen(true);
                          }}
                        >
                          <i className="fa-solid fa-cloud-arrow-down me-1" aria-hidden="true" />
                          ดึงรายชื่อจาก HOSxP
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline-success btn-sm flex-fill fw-semibold"
                          style={{ minHeight: 38 }}
                          disabled={readingCard || saving}
                          onClick={() => setRegisterOpen(true)}
                        >
                          <i className="fa-solid fa-user-plus me-1" aria-hidden="true" />
                          เพิ่มบุคคลใหม่
                        </button>
                      </div>
                    )}
                    {cardMessage && <p className="small mt-2 mb-0 text-primary">{cardMessage}</p>}
                  </div>
                )}

                <form
                  data-tour="screening-search"
                  onSubmit={(e) => {
                    e.preventDefault();
                    document.activeElement?.blur();
                    handleAnnualSearch();
                  }}
                  className="mb-3"
                >
                  {/* แถวค้นหาหลัก 1 แถว กระชับบนมือถือ */}
                  <div className="d-flex gap-2">
                    <input
                      type="search"
                      className="form-control"
                      style={{ minHeight: 46, borderRadius: 12 }}
                      placeholder="ค้นหาชื่อ บ้านเลขที่ หรือเลขบัตร..."
                      aria-label="ค้นหาชื่อ บ้านเลขที่ หรือเลขบัตร"
                      value={annualQuery}
                      onChange={(e) => setAnnualQuery(e.target.value)}
                    />
                    <button
                      type="submit"
                      className="btn btn-primary fw-bold px-3 flex-shrink-0"
                      style={{ minHeight: 46, borderRadius: 12, whiteSpace: 'nowrap' }}
                      disabled={annualLoading}
                    >
                      {annualLoading ? (
                        <span className="spinner-border spinner-border-sm" />
                      ) : (
                        '🔍 ค้นหา'
                      )}
                    </button>
                  </div>

                  {/* ชิปกรองด่วน 1 แตะ + ปุ่มเปิด/ปิดตัวกรองละเอียด */}
                  <div className="d-flex align-items-center gap-1 overflow-auto pt-2 pb-1">
                    {[
                      { key: 'pending', label: 'รอคัดกรอง', active: annualFilter === 'pending' && annualAgeGroup === 'all', patch: { filter: 'pending', ageGroup: 'all' } },
                      { key: 'elderly60', label: 'ผู้สูงอายุ 60+', active: annualAgeGroup === 'elderly60', patch: { ageGroup: 'elderly60' } },
                      { key: 'screened', label: 'คัดกรองแล้ว', active: annualFilter === 'screened' && annualAgeGroup === 'all', patch: { filter: 'screened', ageGroup: 'all' } },
                      { key: 'all', label: 'ทั้งหมด', active: annualFilter === 'all' && annualAgeGroup === 'all' && !annualMoo, patch: { filter: 'all', ageGroup: 'all', moo: '' } },
                    ].map((chip) => (
                      <button
                        key={chip.key}
                        type="button"
                        onClick={() => handleAnnualSearch(chip.patch)}
                        className={`btn btn-sm fw-semibold rounded-pill text-nowrap px-3 ${
                          chip.active ? 'btn-primary text-white' : 'btn-light border text-dark'
                        }`}
                        style={{ minHeight: 34, fontSize: '.82rem' }}
                      >
                        {chip.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setShowAnnualFilters((v) => !v)}
                      aria-expanded={showAnnualFilters}
                      className={`btn btn-sm fw-semibold rounded-pill text-nowrap px-3 ms-auto ${
                        showAnnualFilters || annualMoo || annualAgeGroup !== 'all' || annualFilter !== 'all'
                          ? 'btn-outline-primary bg-white'
                          : 'btn-light border text-secondary'
                      }`}
                      style={{ minHeight: 34, fontSize: '.82rem' }}
                    >
                      ตัวกรอง {showAnnualFilters ? '▴' : '▾'}
                    </button>
                  </div>

                  {/* แผงตัวกรองละเอียด (พับเก็บบนมือถือ เพื่อประหยัดพื้นที่หน้าจอ) */}
                  {showAnnualFilters && (
                    <div className="row g-2 mt-1 p-2 rounded-3 bg-light border fade-in">
                      {annualVillageOptions.length > 1 && (
                        <div className="col-6 col-md-4">
                          <label className="small fw-semibold text-muted mb-1">หมู่บ้าน</label>
                          <select
                            className="form-select form-select-sm"
                            style={{ minHeight: 40 }}
                            value={annualMoo}
                            onChange={(e) => setAnnualMoo(e.target.value)}
                          >
                            <option value="">ทุกหมู่</option>
                            {annualVillageOptions.map((m) => (
                              <option key={m} value={m}>หมู่ {m}</option>
                            ))}
                          </select>
                        </div>
                      )}
                      <div className={annualVillageOptions.length > 1 ? 'col-6 col-md-4' : 'col-6'}>
                        <label className="small fw-semibold text-muted mb-1">ช่วงอายุ</label>
                        <select
                          className="form-select form-select-sm"
                          style={{ minHeight: 40 }}
                          value={annualAgeGroup}
                          onChange={(e) => setAnnualAgeGroup(e.target.value)}
                        >
                          <option value="all">ทุกช่วงอายุ</option>
                          <option value="elderly60">ผู้สูงอายุ 60+ (22 หมวด)</option>
                          <option value="35plus">อายุ 35 ปีขึ้นไป</option>
                          <option value="working15_59">วัยทำงาน 15–59 ปี</option>
                          <option value="child0_14">เด็ก 0–14 ปี</option>
                        </select>
                      </div>
                      <div className={annualVillageOptions.length > 1 ? 'col-12 col-md-4' : 'col-6'}>
                        <label className="small fw-semibold text-muted mb-1">สถานะคัดกรอง</label>
                        <select
                          className="form-select form-select-sm"
                          style={{ minHeight: 40 }}
                          value={annualFilter}
                          onChange={(e) => setAnnualFilter(e.target.value)}
                        >
                          <option value="all">ทั้งหมด</option>
                          <option value="pending">ยังไม่คัดกรองปี 70</option>
                          <option value="screened">คัดกรองปี 70 แล้ว</option>
                          <option value="risk">พบความเสี่ยง</option>
                        </select>
                      </div>
                      <div className="col-12 d-flex gap-2 pt-1">
                        <button
                          type="submit"
                          className="btn btn-sm btn-primary fw-bold flex-grow-1"
                          style={{ minHeight: 38, borderRadius: 10 }}
                          disabled={annualLoading}
                        >
                          ใช้ตัวกรองนี้
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-secondary px-3"
                          style={{ minHeight: 38, borderRadius: 10 }}
                          disabled={!annualSearched && !annualQuery && !annualMoo && annualFilter === 'all' && annualAgeGroup === 'all'}
                          onClick={resetAnnualSearch}
                        >
                          ล้างทั้งหมด
                        </button>
                      </div>
                    </div>
                  )}
                </form>

                {!annualSearched && !annualLoading && !annualError && (
                  <div className="text-center py-3 px-3 bg-light rounded-3 border">
                    <div className="fw-bold text-primary" style={{ fontSize: '.95rem' }}>
                      🔍 พิมพ์ชื่อ / บ้านเลขที่ หรือแตะชิปด้านบนเพื่อดูรายชื่อ
                    </div>
                    <div className="small text-muted mt-1">
                      กดเปิดแบบฟอร์มตามเกณฑ์อายุได้ทันที
                    </div>
                  </div>
                )}

                {annualSearched && annualLoading && (
                  <div className="text-center py-4">
                    <span className="spinner-border text-primary me-2" /> กำลังโหลดรายชื่อคัดกรองปี 2570...
                  </div>
                )}
                {annualError && <div className="alert alert-danger">{annualError}</div>}

                {annualSearched && !annualLoading && !annualError && (
                  <>
                    <div className="small text-muted mb-2">
                      แสดง {(annualData?.rows || []).length} จาก {(annualData?.totalFiltered || 0).toLocaleString('th-TH')} คน • หน้า {annualPage}
                    </div>
                    {(annualData?.rows || []).length === 0 ? (
                      <div className="alert alert-warning mb-0 d-flex flex-wrap align-items-center justify-content-between gap-2">
                        <span>ไม่พบรายชื่อตามคำค้นหรือเงื่อนไขที่เลือก กรุณาลองปรับคำค้นแล้วกดค้นหาอีกครั้ง</span>
                        {['staff', 'admin'].includes(user.role) && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary fw-semibold"
                            onClick={() => {
                              setHosxpLookupCid(String(annualQuery || '').replace(/\D/g, '').slice(0, 13));
                              setHosxpLookupOpen(true);
                            }}
                          >
                            🔎 ดึงรายชื่อจาก HOSxP
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="row g-2">
                      {(annualData?.rows || []).map((p, idx) => {
                        const age = Number(p.profile?.age ?? p.age ?? 0);
                        const groupLabel =
                          age >= 60
                            ? '60+ (22 หมวด)'
                            : age >= 35
                            ? `35–59 ปี (${p.targetCount} หมวด)`
                            : age >= 15
                            ? `15–34 ปี (${p.targetCount} หมวด)`
                            : `0–14 ปี (${p.targetCount} หมวด)`;
                        const sc = p.screening?.screened
                          ? p.screening.riskCount > 0
                            ? 'danger'
                            : 'success'
                          : 'warning';
                        const leftColor = sc === 'danger' ? '#dc2626' : sc === 'success' ? '#16a34a' : '#f59e0b';
                        return (
                          <div className="col-md-6" key={p.personId}>
                            <div
                              className="card h-100 bg-white shadow-sm"
                              style={{
                                borderRadius: 14,
                                border: '1px solid #e2e8f0',
                                borderLeft: `4px solid ${leftColor}`,
                              }}
                            >
                              <div className="card-body p-3 d-flex align-items-center justify-content-between gap-2">
                                <div style={{ minWidth: 0, flex: '1 1 auto' }}>
                                  <div className="d-flex align-items-center gap-2 flex-wrap">
                                    <span className="fw-bold text-dark" style={{ overflowWrap: 'anywhere' }}>
                                      {p.fullname}
                                    </span>
                                    <span className={`badge bg-${sc === 'warning' ? 'warning-subtle text-warning-emphasis border border-warning-subtle' : sc === 'danger' ? 'danger' : 'success'}`} style={{ fontSize: '.72rem' }}>
                                      {p.screening?.screened
                                        ? p.screening.overallStatus
                                        : 'รอคัดกรอง'}
                                    </span>
                                  </div>
                                  <div className="small text-muted mt-1">
                                    อายุ {p.age} ปี • บ้าน {p.house} ม.{p.moo}
                                  </div>
                                  <div className="mt-1 d-flex flex-wrap gap-1">
                                    <span className="badge bg-light text-dark border" style={{ fontSize: '.72rem' }}>{groupLabel}</span>
                                    {p.screening?.screenDate && (
                                      <span className="badge bg-info-subtle text-info-emphasis border border-info-subtle" style={{ fontSize: '.72rem' }}>
                                        ตรวจ {p.screening.screenDate}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  data-tour={idx === 0 ? 'screening-open-2570' : undefined}
                                  className={`btn btn-sm fw-bold flex-shrink-0 px-3 ${
                                    p.screening?.screened ? 'btn-outline-primary' : 'btn-primary text-white'
                                  }`}
                                  style={{ minHeight: 40, borderRadius: 10, whiteSpace: 'nowrap' }}
                                  onClick={() => setAnnualModalPerson(p)}
                                >
                                  {p.screening?.screened ? 'ดูผล ›' : 'คัดกรอง ›'}
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      </div>
                    )}

                    {(annualData?.totalFiltered || 0) > (annualData?.pageSize || 24) && (
                      <div className="d-flex justify-content-between mt-3">
                        <button
                          type="button"
                          className="btn btn-outline-primary"
                          disabled={annualPage === 1}
                          onClick={() => setAnnualPage((n) => n - 1)}
                        >
                          ก่อนหน้า
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline-primary"
                          disabled={annualPage * (annualData?.pageSize || 24) >= (annualData?.totalFiltered || 0)}
                          onClick={() => setAnnualPage((n) => n + 1)}
                        >
                          ถัดไป
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {!isVhv && currentKPI && currentKPI !== 'ANNUAL2570' && <ScreeningOverview key={currentKPI} kpi={currentKPI} refresh={retry}/>}
        {/* Search & Results */}
        {!isVhv && currentKPI && currentKPI !== 'ANNUAL2570' && (
          <div className="card shadow-sm border-0 fade-in" style={{borderRadius:14}}>
            <div className="card-header text-white py-3" style={{background:'var(--primary)'}}>
              <h6 className="mb-0 fw-bold"><i className={`fa-solid ${KPI_INFO[currentKPI].icon} me-2`}/>{KPI_INFO[currentKPI].name} <small className="d-block opacity-75" style={{fontSize:'.75rem'}}>{KPI_INFO[currentKPI].desc}</small></h6>
            </div>
            <div className="card-body p-3 p-md-4">
              {!selected ? (
                <>
                  <div className="mb-3">
                    <CardReaderSourceBar
                      value={cardSource}
                      onChange={setCardSource}
                      onAutoCard={handleAutoCard}
                      disabled={readingCard || saving}
                      compact
                    />
                    <button type="button" className="btn btn-outline-primary w-100" onClick={handleReadCard} disabled={readingCard||saving}>
                      <i className="fa-solid fa-id-card me-2" aria-hidden="true" />
                      {readingCard
                        ? 'กำลังอ่านบัตร…'
                        : cardSource?.mode === 'remote' && cardSource?.stationId
                        ? `อ่านบัตรจากจุดกลาง (${cardSource.stationLabel || cardSource.stationId})`
                        : 'อ่านบัตรประชาชนเพื่อค้นหา'}
                    </button>
                    <p className="small text-muted mt-2 mb-0">
                      {cardSource?.mode === 'remote'
                        ? 'เชื่อมต่อผ่านจุดอ่านบัตรกลางบนระบบเว็บ (HTTPS) • รองรับมือถือ / แท็บเล็ต / iPad'
                        : 'ใช้ E-Form Agent บนเครื่องที่เสียบเครื่องอ่านบัตร • ค้นตามสิทธิ์และเกณฑ์ของประเภทคัดกรองที่เลือก'}
                    </p>
                    <p className="small mt-2 mb-0" role="status" aria-live="polite">{cardMessage}</p>
                  </div>
                  {['staff','admin'].includes(user.role) && (
                    <div className="d-flex flex-wrap gap-2 mb-3">
                      <button
                        type="button"
                        className="btn btn-outline-primary"
                        disabled={readingCard||saving}
                        onClick={()=>{
                          setHosxpLookupCid(String(searchTerm||'').replace(/\D/g,'').slice(0,13));
                          setHosxpLookupOpen(true);
                        }}
                      >
                        <i className="fa-solid fa-cloud-arrow-down me-2"/>ดึงรายชื่อจาก HOSxP
                      </button>
                      <button type="button" className="btn btn-outline-success" disabled={readingCard||saving} onClick={()=>setRegisterOpen(true)}><i className="fa-solid fa-user-plus me-2"/>เพิ่มบุคคลใหม่</button>
                    </div>
                  )}
                  <form onSubmit={e=>{e.preventDefault();document.activeElement?.blur();doSearch();}} className="mb-3">
                    <div className="row g-2">
                      <div className="col-12 col-md-4"><label htmlFor="screening-search-mode" className="form-label">ค้นหาด้วย</label><select id="screening-search-mode" className="form-select" value={searchMode} onChange={e=>{setSearchMode(e.target.value);setPage(1);}}><option value="auto">ชื่อ / เลขบัตร / บ้านเลขที่</option><option value="name">ชื่อ–นามสกุล</option><option value="cid">เลขบัตรประชาชน</option><option value="house">บ้านเลขที่</option></select></div>
                      <div className="col-12 col-md-8"><label htmlFor="screening-search" className="form-label">คำค้น</label><input id="screening-search" type="search" enterKeyHint="search" autoCapitalize="none" spellCheck={false} inputMode={searchMode==='cid'?'numeric':'text'} autoComplete="off" className="form-control" placeholder={searchMode==='cid'?'เลขบัตร 4–13 หลัก':'ชื่อ นามสกุล เลขบัตร หรือบ้านเลขที่'} value={searchTerm} onChange={e=>{setSearchTerm(e.target.value);setPage(1);}} aria-describedby="screening-search-help" /></div>
                    </div>
                    <div className="d-flex gap-2 mt-2"><button className="btn btn-primary" type="submit" disabled={loadingCandidates}>ค้นหา</button><button className="btn btn-outline-secondary" type="button" disabled={!searchTerm} onClick={()=>{setSearchTerm('');setAppliedTerm('');setPage(1);}}>ล้างคำค้น</button></div>
                    <p id="screening-search-help" className="small text-muted mt-2 mb-0">ชื่อค้นบางส่วนได้ รองรับเลขไทยและเลขบัตรที่มีขีดหรือช่องว่าง เลขบัตรครบ 13 หลักจะค้นตรงทั้งเลข • ค้นทุกคนที่บัญชีนี้มีสิทธิ์เข้าถึง พร้อมแจ้งผู้ที่ไม่ใช่กลุ่มเป้าหมาย {KPI_INFO[currentKPI].name}</p>
                  </form>
                  {loadingCandidates && <div className="text-center py-3" role="status"><span className="spinner-border text-primary"/> กำลังโหลดรายชื่อ...</div>}
                  {loadError && <div className="alert alert-danger" role="alert">{loadError} <button className="btn btn-outline-danger ms-2" onClick={()=>setRetry(n=>n+1)}>ลองใหม่</button></div>}
                  {!loadingCandidates && !loadError && <p role="status" aria-live="polite" className="small text-muted">{searching?'กำลังค้นหา...':!search.ready?search.message:stats?.total?`พบ ${stats.total.toLocaleString('th-TH')} คน • หน้า ${page} / ${Math.ceil(stats.total/20)}`:stats?.nonTarget?`พบรายชื่อในฐาน ${stats.nonTarget.toLocaleString('th-TH')} คน แต่ไม่ใช่กลุ่มเป้าหมายของ${KPI_INFO[currentKPI].name} ตามเกณฑ์อายุ เพศ และสถานะทะเบียนที่ระบบกำหนด`:'ไม่พบรายชื่อในข้อมูลที่บัญชีนี้เข้าถึง กรุณาตรวจคำค้นหรือให้เจ้าหน้าที่ตรวจทะเบียน'}</p>}
                  {!loadingCandidates && !loadError && !searching && search.ready && !stats?.total && !stats?.nonTarget && ['staff','admin'].includes(user.role) && (
                    <div className="alert alert-warning py-2 px-3 small d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                      <span>หากผู้รับบริการมีชื่อในฐาน HOSxP แต่ยังไม่มีในเว็บ สามารถดึงเข้ามาได้ทันที</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary fw-semibold"
                        onClick={() => {
                          setHosxpLookupCid(String(searchTerm || '').replace(/\D/g, '').slice(0, 13));
                          setHosxpLookupOpen(true);
                        }}
                      >
                        🔎 ค้นหาและดึงจาก HOSxP ทันที
                      </button>
                    </div>
                  )}
                  {!loadingCandidates && !loadError && !searching && filtered.length > 0 && (
                    <div className="row g-2">
                      {filtered.map((p) => {
                        const sc = p.hasResult ? (['ปกติ','ผ่าน','สมวัย'].includes(p.status) ? 'success' : 'danger') : 'warning';
                        return (
                          <div className="col-md-6" key={p.personId}>
                            <button type="button" className={`card border-${sc} search-result-card w-100 text-start p-0`} aria-label={`เลือก ${p.name} บ้าน ${p.house} หมู่ ${p.moo} เลขบัตรลงท้าย ${String(p.cid).slice(-4)}`} onClick={() => { setSelected(p); setResult(p.hasResult ? p.status : ''); setScreenDate(p.screenDate && p.screenDate!=='-' ? p.screenDate : screeningToday()); setSaveMessage('');setSaveOk(false); }}>
                              <div className="card-body p-3">
                                <div className="d-flex justify-content-between">
                                  <div>
                                    <div className="fw-bold mb-1">{p.name}</div>{p.eligible === false && <div className="text-warning-emphasis fw-bold small" role="status">ไม่ใช่กลุ่มเป้าหมายในการคัดกรอง</div>}
                                    <small className="text-muted">อายุ {p.age} | บ้าน {p.house} ม.{p.moo}</small>
                                    <div className="small text-muted mt-1">เลขบัตร {maskedScreeningCid(p.cid)}</div>
                                  </div>
                                  <div className="text-center ms-2">
                                    <i className={`fa-solid fa-${sc==='warning'?'clock':'check-circle'} fa-2x text-${sc}`}/>
                                    <div className="small mt-1">{p.hasResult ? p.status : 'รอผล'}</div>
                                  </div>
                                </div>
                              </div>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {!loadingCandidates && !loadError && !searching && stats?.total>20 && <nav aria-label="หน้าผลค้นหา" className="d-flex justify-content-between mt-3"><button className="btn btn-outline-primary" disabled={page===1} onClick={()=>setPage(p=>p-1)}>ก่อนหน้า</button><button className="btn btn-outline-primary" disabled={page*20>=stats.total} onClick={()=>setPage(p=>p+1)}>ถัดไป</button></nav>}
                </>
              ) : (
                <div ref={formRef} className="card border-primary screening-entry" style={{borderRadius:12}}>
                  <div className="card-header text-white" style={{background:'var(--primary)'}}><h6 className="mb-0 fw-bold"><i className="fa-solid fa-user-check me-1"/> ข้อมูลผู้รับการคัดกรอง</h6></div>
                  <div className="card-body">
                    <div className="row mb-3">
                      <div className="col-md-4"><label className="text-muted small">ชื่อ-นามสกุล</label><div className="fw-bold">{selected.name}</div></div>
                      <div className="col-md-4"><label className="text-muted small">อายุ</label><div className="fw-bold">{selected.age} ปี</div></div>
                      <div className="col-md-4"><label className="text-muted small">ที่อยู่</label><div className="fw-bold">บ้าน {selected.house} ม.{selected.moo}</div></div>
                    </div>
                    {selected.eligible === false && <div className="alert alert-warning" role="status">{selected.name} ไม่ใช่กลุ่มเป้าหมายในการคัดกรอง {KPI_INFO[currentKPI].name} ตามเกณฑ์อายุ เพศ หรือสถานะทะเบียน สามารถบันทึกผลการคัดกรองจริงได้</div>}<p className="small mb-3">เลขบัตรประชาชน <strong>{selected.cid}</strong> • ตรวจสอบชื่อและเลขบัตรก่อนบันทึกผล</p>
                    <div className="row g-3">
                      {currentKPI === 'HEP' ? (
                        <div className="col-12 col-md-7">
                          <div className="d-flex justify-content-between align-items-center mb-2">
                            <span className="form-label fw-bold fs-6 mb-0">
                              ผลการตรวจแยก HBV / HCV *
                            </span>
                            {hepDetailLoading ? (
                              <span className="small text-muted">
                                <span className="spinner-border spinner-border-sm me-1" />
                                กำลังโหลดผลเดิม...
                              </span>
                            ) : hepLoaded.sourceLabel ? (
                              <span className="badge bg-info-subtle text-info-emphasis border border-info-subtle">
                                แหล่งเดิม: {hepLoaded.sourceLabel}
                              </span>
                            ) : null}
                          </div>

                          <div className="border rounded-3 p-2 mb-2 bg-light">
                            <div className="small fw-bold text-dark mb-1">
                              ไวรัสตับอักเสบ B (HBsAg • Lab {HEP_HOSXP_MAPPING.hbv.labCode} •{' '}
                              {HEP_HOSXP_MAPPING.hbv.price} บ.)
                            </div>
                            <div className="btn-group btn-group-sm w-100" role="group" aria-label="ผลตรวจ HBV">
                              {[
                                { val: '', label: 'ไม่ได้ตรวจ', activeCls: 'btn-secondary' },
                                { val: 'negative', label: '✓ ผลลบ (1B0101)', activeCls: 'btn-success' },
                                { val: 'positive', label: '! ผลบวก (1B0100)', activeCls: 'btn-danger' },
                              ].map((opt) => (
                                <button
                                  key={opt.label}
                                  type="button"
                                  disabled={saving}
                                  onClick={() => {
                                    setHepHbv(opt.val);
                                    setSaveMessage('');
                                    setSaveOk(false);
                                  }}
                                  className={`btn fw-semibold ${
                                    hepHbv === opt.val ? opt.activeCls : 'btn-outline-secondary bg-white'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="border rounded-3 p-2 mb-2 bg-light">
                            <div className="small fw-bold text-dark mb-1">
                              ไวรัสตับอักเสบ C (Anti-HCV • Lab {HEP_HOSXP_MAPPING.hcv.labCode} •{' '}
                              {HEP_HOSXP_MAPPING.hcv.price} บ.)
                            </div>
                            <div className="btn-group btn-group-sm w-100" role="group" aria-label="ผลตรวจ HCV">
                              {[
                                { val: '', label: 'ไม่ได้ตรวจ', activeCls: 'btn-secondary' },
                                { val: 'negative', label: '✓ ผลลบ (1B0111)', activeCls: 'btn-success' },
                                { val: 'positive', label: '! ผลบวก (1B0110)', activeCls: 'btn-danger' },
                              ].map((opt) => (
                                <button
                                  key={opt.label}
                                  type="button"
                                  disabled={saving}
                                  onClick={() => {
                                    setHepHcv(opt.val);
                                    setSaveMessage('');
                                    setSaveOk(false);
                                  }}
                                  className={`btn fw-semibold ${
                                    hepHcv === opt.val ? opt.activeCls : 'btn-outline-secondary bg-white'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          {(hepHbv || hepHcv) && (
                            <div className="border rounded-3 p-2 bg-white small">
                              <div className="d-flex flex-wrap gap-1 align-items-center">
                                <span className="fw-bold text-primary">ชุดรหัส HOSxP:</span>
                                <span className="badge bg-light text-dark border">
                                  Dx {hepHosxpPreview.diagnosis} ({hepHosxpPreview.pttype})
                                </span>
                                <span className="badge bg-light text-dark border">
                                  Lab {hepHosxpPreview.labCodes.join(', ')}
                                </span>
                                <span className="badge bg-info-subtle text-info-emphasis border border-info-subtle">
                                  1B: {hepHosxpPreview.ppCodes.join(', ')}
                                </span>
                                <span className="badge bg-success-subtle text-success border border-success-subtle">
                                  ค่าบริการ {hepHosxpPreview.estimatedPrice} บาท
                                </span>
                              </div>
                            </div>
                          )}

                          {(hepHbv === 'positive' || hepHcv === 'positive') && (
                            <div className="alert alert-danger py-2 px-3 small mt-2 mb-0 d-flex flex-wrap align-items-center justify-content-between gap-2" role="alert">
                              <span>⚠️ พบผลบวก — ต้องส่งต่อ / นัดเจาะตรวจยืนยัน Viral Load ตามแนวทางรักษา</span>
                              {['staff', 'admin'].includes(user.role) && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-danger fw-bold rounded-pill px-3"
                                  onClick={() =>
                                    setReferralModal({
                                      type: 'HEP',
                                      person: {
                                        ...selected,
                                        fullname: selected.name,
                                        screenDate,
                                        hbvResult: hepHbv,
                                        hcvResult: hepHcv,
                                      },
                                    })
                                  }
                                >
                                  📄 ออกใบนัดคลินิกไวรัสตับ (A4)
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="col-md-6">
                          <fieldset disabled={saving}><legend className="form-label fw-bold fs-6">ผลการคัดกรอง *</legend><div className="screening-result-options">{(currentKPI==='CHILD'?['สมวัย','ไม่สมวัย']:['ปกติ','ผิดปกติ']).map((value,index)=><label key={value} className={result===value?'screening-result-option is-selected':'screening-result-option'}><input type="radio" name="screening-result" value={value} checked={result===value} onChange={()=>{setResult(value);setSaveMessage('');setSaveOk(false);}}/><span>{index===0?'✓':'!'} {value}</span></label>)}</div></fieldset>
                          {currentKPI === 'FOBT' && result === 'ผิดปกติ' && (
                            <div className="alert alert-danger py-2 px-3 small mt-2 mb-0 d-flex flex-wrap align-items-center justify-content-between gap-2" role="alert">
                              <span>⚠️ FIT Test Positive — ตามนัดประเมินส่องกล้องลำไส้ใหญ่</span>
                              {['staff', 'admin'].includes(user.role) && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-danger fw-bold rounded-pill px-3"
                                  onClick={() =>
                                    setReferralModal({
                                      type: 'FIT',
                                      person: {
                                        ...selected,
                                        fullname: selected.name,
                                        screenDate,
                                      },
                                    })
                                  }
                                >
                                  📄 ออกบัตรนัดส่องกล้องลำไส้ (A4)
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                      <div className={currentKPI === 'HEP' ? 'col-12 col-md-5' : 'col-md-6'}>
                        <label htmlFor="screening-date" className="form-label fw-bold"><i className="fa-solid fa-calendar"/> วันที่คัดกรองจริง</label>
                        <input id="screening-date" type="date" max={screeningToday()} disabled={saving} className="form-control form-control-lg" value={screenDate} onChange={e => {setScreenDate(e.target.value);setSaveMessage('');setSaveOk(false);}} />
                        {currentKPI === 'HEP' && (
                          <div className="mt-3">
                            <label htmlFor="hep-place" className="form-label fw-bold small">
                              สถานที่คัดกรอง (PP Special)
                            </label>
                            <select
                              id="hep-place"
                              className="form-select form-select-sm"
                              disabled={saving}
                              value={hepPlace}
                              onChange={(e) => {
                                setHepPlace(Number(e.target.value) === 1 ? 1 : 2);
                                setSaveMessage('');
                                setSaveOk(false);
                              }}
                            >
                              <option value={2}>2 — นอกสถานบริการ (เชิงรุกชุมชน)</option>
                              <option value={1}>1 — ในสถานบริการ (รพ.สต.)</option>
                            </select>
                            <div className="form-check mt-2">
                              <input
                                id="hep-annual-vhv"
                                type="checkbox"
                                className="form-check-input"
                                disabled={saving}
                                checked={hepAllowAnnualRepeat}
                                onChange={(e) => {
                                  setHepAllowAnnualRepeat(e.target.checked);
                                  setSaveMessage('');
                                  setSaveOk(false);
                                }}
                              />
                              <label htmlFor="hep-annual-vhv" className="form-check-label small fw-semibold">
                                👩‍⚕️ อสม. / กลุ่มเสี่ยง (ตรวจซ้ำได้ปีงบฯ ละ 1 ครั้ง)
                              </label>
                            </div>
                            <div className="small text-muted mt-2">
                              ตรวจสอบคิวส่งเข้า HOSxP ได้ที่หน้า{' '}
                              <a href="/hosxp-review#hep-queue" className="fw-semibold">
                                ตรวจสอบก่อนส่ง HOSxP
                              </a>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                    {saveMessage && <div className={saveOk?"alert alert-success mt-3":"alert alert-danger mt-3"} role={saveOk?"status":"alert"}>{saveMessage}</div>}
                    <div className="d-flex flex-wrap gap-2 mt-4 justify-content-between screening-save-actions">
                      <button type="button" className="btn btn-outline-primary fw-bold rounded-pill" disabled={saving} onClick={() => setAnnualModalPerson(selected)}>
                        🩺 เปิดแบบฟอร์มคัดกรองสุขภาพประจำปี 2570 (22 หมวด) ของคนนี้
                      </button>
                      <div className="d-flex flex-wrap gap-2 ms-auto">
                        <button className="btn btn-secondary rounded-pill" disabled={saving} onClick={() => {if(canLeave())setSelected(null);}}><i className="fa-solid fa-arrow-left me-1"/> {saveOk?'ค้นหาคนถัดไป':'กลับรายชื่อ'}</button>
                        <button className="btn btn-outline-success btn-lg rounded-pill px-3" onClick={handleSave} disabled={saving||(currentKPI==='HEP'?((!hepHbv && !hepHcv)||!screenDate||(saveOk&&!dirty)):(!result||!screenDate||(saveOk&&!dirty)))}>
                          {saving ? <><span className="spinner-border spinner-border-sm me-1"/>บันทึก...</> : <><i className="fa-solid fa-save me-1"/> บันทึกผล</>}
                        </button>
                        {['FOBT', 'HEP'].includes(currentKPI) && ['staff','admin'].includes(user.role) && screenDate === screeningToday() && (
                          <button
                            type="button"
                            className="btn btn-success btn-lg rounded-pill px-4 fw-bold"
                            onClick={handleSaveApproveAndClose}
                            disabled={saving||(currentKPI==='HEP'?((!hepHbv && !hepHcv)||!screenDate):(!result||!screenDate))}
                          >
                            {saving ? 'กำลังดำเนินการ…' : '⚡ บันทึก+อนุมัติ+ปิดสิทธิ์'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {selected && ['staff','admin'].includes(user.role) && (
                <div ref={closeBoxRef}>
                  <CloseRightsReview
                    key={[selected.personId,currentKPI,screenDate,result,dirty,saving].join('|')}
                    person={selected}
                    kpi={currentKPI}
                    serviceName={KPI_INFO[currentKPI].name}
                    date={screenDate}
                    result={result}
                    saved={selected.hasResult && !dirty}
                    busy={saving}
                    preVerifiedCard={verifiedCard}
                    refreshTrigger={closeRefreshKey}
                    autoCloseOnVn={currentKPI === 'FOBT' && autoCloseFobt}
                    onVerifiedProofChange={setChildProof}
                    onNextPerson={() => { if (canLeave()) setSelected(null); }}
                  />
                </div>
              )}
              {selected && <ScreeningHistory key={selected.personId+currentKPI} personId={selected.personId} kpi={currentKPI} refresh={retry}/>}
              {/* Stats */}
              {stats && (
                <div className="row text-center g-2 mt-4">
                  {[{label:'พบตามคำค้น',val:stats.total,color:KPI_INFO[currentKPI]?.color},{label:'ตรวจแล้วในผลค้นหา',val:stats.done,color:'#059669'},{label:'รอผลในผลค้นหา',val:stats.pending,color:'#dc3545'},{label:'ความสำเร็จ',val:pct(stats.done,stats.total)+'%',color:'#1a237e'}].map(({label,val,color}) => (
                    <div className="col-6 col-md-3" key={label}>
                      <div className="card border-0 shadow-sm p-2" style={{borderLeft:`3px solid ${color}`}}><h5 className="mb-0 fw-bold" style={{color}}>{val}</h5><small className="text-muted">{label}</small></div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      {annualModalPerson && (
        <AnnualHealthScreening2570Modal
          person={annualModalPerson}
          user={user}
          onClose={() => setAnnualModalPerson(null)}
          onSaved={() => {
            setAnnualRefresh((n) => n + 1);
          }}
        />
      )}
      {referralModal && (
        <ScreeningReferralModal
          type={referralModal.type}
          person={referralModal.person}
          onClose={() => setReferralModal(null)}
        />
      )}
    </>
  );
}

function pct(n,d) { return d > 0 ? (n/d*100).toFixed(1) : '0.0'; }
