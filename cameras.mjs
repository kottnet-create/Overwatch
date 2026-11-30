// Camera metadata only. Never return private RTSP URLs or credentials to the browser.
const bridgeEnabled=process.env.OVERWATCH_GO2RTC_ENABLED==='true';
const cameras=[
{id:'garage-c520ws',name:'Garage',location:'Garage',model:'Tapo C520WS',status:bridgeEnabled?'live-ready':'bridge-needed',statusLabel:bridgeEnabled?'LIVEVIDEO AKTIV':'LIVEVIDEO KRÄVER BRYGGA',note:bridgeEnabled?'Livebilden visas via den lokala go2rtc-bryggan.':'RTSP fungerar i VLC; go2rtc behöver konfigureras för visning i webbläsaren.',playerUrl:bridgeEnabled?'http://127.0.0.1:1984/stream.html?src=overwatch_garage&mode=webrtc':null},
{id:'outdoor-c460',name:'Utomhus',location:'Utomhus',model:'Tapo C460',status:'pending',statusLabel:'INTEGRATION EJ VERIFIERAD',note:'Batterikamera. Lokal RTSP-/ONVIF-åtkomst är ännu inte verifierad.',playerUrl:null}
];
export function getPublicCameras(){return cameras.map(({id,name,location,model,status,statusLabel,note,playerUrl})=>({id,name,location,model,status,statusLabel,note,playerUrl}));}
