const fs=require('node:fs'),path=require('node:path');
const optionsFile=path.resolve(__dirname,'../lan-runtime/auto.json');
const WORK_KEYS=['imported','failed','close_sent','close_written','hep_imported','hep_close_sent','hep_close_written','thai_med_imported','thai_med_close_sent','thai_med_close_written','s2570_imported','dental_imported','new_person_imported','referout_imported'];
function readOptions(){
 return JSON.parse(fs.readFileSync(optionsFile,'utf8').replace(/^\uFEFF/,''));
}
function hasActivityOrError(result){
 if(!result||typeof result!=='object')return false;
 for(const k of WORK_KEYS){if(Number(result[k]||0)>0)return true;}
 for(const [k,v] of Object.entries(result)){if(v&&(k.endsWith('_error')||k.endsWith('_blocked')||k==='error'))return true;}
 return false;
}
function resolveIntervalMs(options){
 const raw=Number(options?.fastLoopSeconds);
 if(!Number.isFinite(raw))return 60000;
 return Math.min(60,Math.max(5,Math.round(raw)))*1000;
}
async function cycle({housekeeping=true,alwaysLog=true}={}){
 const options=readOptions();if(!options.enabled)return {skipped:'DISABLED'};
 process.env.NODE_PATH=options.nodePath;require('node:module').Module._initPaths();
 const log=path.join(path.dirname(optionsFile),'auto.log');
 function append(value){if(fs.existsSync(log)&&fs.statSync(log).size>1048576)fs.renameSync(log,log+'.previous');fs.appendFileSync(log,JSON.stringify({at:new Date().toISOString(),...value})+'\n');}
 try{
  const {readConfig,retentionVersion}=require('./refresh-hosxp-review.cjs');
  const {run}=require('./hosxp-fit-auto.cjs');
  const config=readConfig(path.resolve(__dirname,'../.env.sync'));
  const result=await run(config,optionsFile,{housekeeping});
  if(alwaysLog||hasActivityOrError(result)){
   append({...result,refresh_version:retentionVersion||'legacy',retention_enabled:config.HOSXP_REVIEW_RETENTION_V2==='true'});
  }
  return result;
 }catch(e){
  const code=/^[A-Z][A-Z0-9_]+$/.test(e.message)?e.message:'AUTO_CYCLE_FAILED';
  append({error:code});
  process.exitCode=1;
  return {error:code};
 }
}
(async()=>{
 const watchMode=process.argv.includes('--watch');
 const startedAt=Date.now();
 let lastHousekeepingAt=0;
 let passIndex=0;
 const maxWindowMs=52000;
 do{
  const options=readOptions();
  if(!options.enabled)break;
  const intervalMs=resolveIntervalMs(options);
  const doHousekeeping=passIndex===0||(watchMode&&Date.now()-lastHousekeepingAt>=60000);
  if(doHousekeeping)lastHousekeepingAt=Date.now();
  await cycle({housekeeping:doHousekeeping,alwaysLog:passIndex===0});
  passIndex+=1;
  if(!watchMode){
   if(intervalMs>=60000)break;
   if(Date.now()-startedAt+intervalMs>=maxWindowMs)break;
  }
  await new Promise(resolve=>setTimeout(resolve,intervalMs));
 }while(true);
})().catch(()=>{console.error('AUTO_CONFIG_FAILED');process.exitCode=1;});
