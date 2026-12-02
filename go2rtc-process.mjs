import fs from 'node:fs';
import path from 'node:path';
import {spawn as spawnProcess} from 'node:child_process';

export function createGo2rtcProcess({
 root=process.cwd(),
 enabled=process.env.OVERWATCH_GO2RTC_ENABLED==='true',
 executable=process.env.OVERWATCH_GO2RTC_PATH||path.join(root,'extras','go2rtc','go2rtc.exe'),
 config=process.env.OVERWATCH_GO2RTC_CONFIG||path.join(root,'extras','go2rtc','go2rtc.yaml'),
 spawn=spawnProcess,
 exists=fs.existsSync,
 logger=console,
 stopTimeoutMs=3000,
}={}){
 let child=null;
 let closing=null;

 function start(){
  if(!enabled)return {started:false,reason:'disabled'};
  if(child&&!child.killed)return {started:true,alreadyRunning:true};
  if(!exists(executable)){
   logger.warn('go2rtc was not started: executable not found at '+executable);
   return {started:false,reason:'executable_missing'};
  }
  if(!exists(config)){
   logger.warn('go2rtc was not started: private config not found at '+config);
   return {started:false,reason:'config_missing'};
  }
  try{
   child=spawn(executable,['-config',config],{
    cwd:path.dirname(executable),windowsHide:true,stdio:'ignore',
   });
   child.once('error',error=>{
    logger.error('go2rtc process error:',error.message);
    child=null;
   });
   child.once('exit',(code,signal)=>{
    if(child)child=null;
    if(code!==0&&code!==null)logger.warn('go2rtc exited with code '+code+'.');
    else if(signal)logger.info('go2rtc stopped ('+signal+').');
   });
   logger.info('go2rtc start requested.');
   return {started:true};
  }catch(error){
   child=null;
   logger.error('Could not start go2rtc:',error.message);
   return {started:false,reason:'spawn_failed'};
  }
 }

 async function close(){
  if(closing)return closing;
  const process=child;
  if(!process||process.exitCode!==null||process.signalCode!==null){child=null;return;}
  closing=(async()=>{
   await new Promise(resolve=>{
    let settled=false;
    const finish=()=>{if(settled)return;settled=true;clearTimeout(timer);resolve();};
    process.once('exit',finish);
    const timer=setTimeout(()=>{
     try{if(process.exitCode===null&&process.signalCode===null)process.kill('SIGKILL');}catch{}
     finish();
    },stopTimeoutMs);
    try{process.kill('SIGTERM');}catch{finish();}
   });
   if(child===process)child=null;
  })();
  try{await closing;}finally{closing=null;}
 }

 return {start,close,isRunning:()=>Boolean(child&&!child.killed)};
}
