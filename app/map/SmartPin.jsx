import { useState, useRef, useEffect } from 'react';
import {MapContainer,TileLayer,Marker} from 'react-leaflet';
import { acquireAccurateGpsPosition, formatGpsError, formatGpsProgress, queueHouseGps } from '@/lib/house-gps.mjs';
import {supabase} from '@/lib/supabase';
import {swal} from '@/lib/survey-feedback';
import {distanceMeters} from '@/lib/health-gis.mjs';

export default function SmartPin({house,icon,onSaved,onClose}) {
  const [fix,setFix]=useState(null), [point,setPoint]=useState(null);
  const [busy,setBusy]=useState(false), [message,setMessage]=useState('');
  const [locating,setLocating]=useState(false), [progress,setProgress]=useState(null);
  const abortRef=useRef(null);
  useEffect(()=>()=>abortRef.current?.abort(),[]);

  async function locate(){
    if(busy||locating)return;
    setLocating(true);
    setMessage('');
    setProgress(formatGpsProgress({best:null,remainingSec:15}));
    const controller=typeof AbortController!=='undefined'?new AbortController():null;
    abortRef.current=controller;
    try {
      const coords=await acquireAccurateGpsPosition({
        signal:controller?.signal,
        onProgress:(state)=>setProgress(formatGpsProgress(state)),
      });
      setFix(coords);
      setPoint(coords);
    } catch(error) {
      if(error?.code!=='GPS_ABORTED'){
        setMessage(formatGpsError(error).text);
      }
    } finally {
      if(abortRef.current===controller)abortRef.current=null;
      setLocating(false);
      setProgress(null);
    }
  }

  function cancelLocate(){
    abortRef.current?.abort();
  }

  async function save(){
    setBusy(true);setMessage('');
    try {
      if(await queueHouseGps({supabase,swal,moo:house.moo,house:house.house,coords:{...point,accuracy:fix.accuracy}})) onSaved();
    } catch(error) {setMessage(formatGpsError(error).text);}
    finally{setBusy(false);}
  }

  return <section className="border rounded-3 bg-white shadow-sm p-3 mt-2">
    <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
      <strong className="text-primary">ปักหมุดบ้าน {house.house} หมู่ {house.moo}</strong>
      <div className="d-flex gap-2 flex-wrap">
        <button type="button" className="btn btn-sm btn-primary rounded-pill" disabled={busy||locating} onClick={locate}>
          {locating?'กำลังหาพิกัด...':'ดึงพิกัดปัจจุบัน (GPS ความแม่นยำสูง)'}
        </button>
        {locating && (
          <button type="button" className="btn btn-sm btn-outline-warning rounded-pill" onClick={cancelLocate}>หยุดค้นหา</button>
        )}
        <button type="button" className="btn btn-sm btn-outline-secondary rounded-pill" disabled={busy} onClick={()=>{cancelLocate();onClose();}}>ปิด</button>
      </div>
    </div>
    {locating && progress && (
      <div role="status" className={`alert py-2 px-3 small mb-2 ${progress.tone==='success'?'alert-success':progress.tone==='warning'?'alert-warning':'alert-info'}`}>
        <div className="fw-bold">{progress.headline}</div>
        <div>{progress.detail}</div>
      </div>
    )}
    {fix && <>
      <p className="small text-muted mb-1">GPS ±{Math.round(fix.accuracy)} เมตร • ลากหมุดไปที่หลังคาบ้าน</p>
      <div className="rounded-3 overflow-hidden border my-2">
        <MapContainer key={fix.latitude+','+fix.longitude} center={[fix.latitude,fix.longitude]} zoom={19} style={{height:240}}>
          <TileLayer attribution="Imagery © Esri and contributors" url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"/>
          <Marker draggable={!busy&&!locating} icon={icon} position={[point.latitude,point.longitude]} eventHandlers={{dragend:e=>{const ll=e.target.getLatLng();setPoint({latitude:ll.lat,longitude:ll.lng});}}}/>
        </MapContainer>
      </div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mt-2">
        <small className="text-secondary">ปรับจากจุดที่เครื่องวัด {Math.round(distanceMeters(fix,point))} เมตร</small>
        <button type="button" className="btn btn-sm btn-success rounded-pill fw-bold" disabled={busy||locating} onClick={save}>ตรวจพิกัดและยืนยันเข้าคิว HOSxP</button>
      </div>
    </>}
    {message && <p role="alert" className="alert alert-warning py-1 px-2 small mt-2 mb-0">{message}</p>}
  </section>;
}
