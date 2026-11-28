import {PlejdAuthError, PlejdCloudError} from './errors.mjs';
const API='https://cloud.plejd.com/parse/';
const APP_ID='zHtVqXt8k4yFyk2QGmgp48D9xZr2G94xWYnF4dak';
const DEFAULT_TIMEOUT_MS=12000;
const headers=token=>({'Content-Type':'application/json','X-Parse-Application-Id':APP_ID,...(token?{'X-Parse-Session-Token':token}:{})});
async function post(path,body,{sessionToken,fetchImpl,timeoutMs}) {
 const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),timeoutMs);
 try {
  const response=await fetchImpl(new URL(path,API),{method:'POST',headers:headers(sessionToken),body:JSON.stringify(body),signal:controller.signal});
  let data;try{data=await response.json();}catch{throw new PlejdCloudError('Plejd returned an unreadable response.');}
  if(!response.ok){if(path==='login'&&data?.code===101)throw new PlejdAuthError();throw new PlejdCloudError(`Plejd cloud request failed (HTTP ${response.status}).`);}
  return data;
 } catch(error) {
  if(error instanceof PlejdCloudError||error instanceof PlejdAuthError)throw error;
  if(error?.name==='AbortError')throw new PlejdCloudError('Plejd cloud request timed out.');
  throw new PlejdCloudError('Could not reach the Plejd cloud.');
 } finally {clearTimeout(timer);}
}
function resultOf(data){if(!data||typeof data!=='object'||!Object.hasOwn(data,'result'))throw new PlejdCloudError('Plejd returned an unexpected cloud response.');return data.result;}
export async function loginPlejd({username,password,fetchImpl=fetch,timeoutMs=DEFAULT_TIMEOUT_MS}) {
 if(typeof username!=='string'||!username.trim()||typeof password!=='string'||!password)throw new PlejdAuthError('Plejd username or password is not configured.');
 const data=await post('login',{username:username.trim().toLowerCase(),password},{fetchImpl,timeoutMs});
 if(typeof data?.sessionToken!=='string'||!data.sessionToken)throw new PlejdCloudError('Plejd login response did not contain a session token.');
 return data.sessionToken;
}
export async function listPlejdSites(token,{fetchImpl=fetch,timeoutMs=DEFAULT_TIMEOUT_MS}={}) {
 const result=resultOf(await post('functions/getSiteList',{}, {sessionToken:token,fetchImpl,timeoutMs}));
 if(!Array.isArray(result))throw new PlejdCloudError('Plejd site list was not a valid list.');
 const sites=result.map(s=>{const site=s?.site&&typeof s.site==='object'?s.site:s;return {id:typeof site?.siteId==='string'?site.siteId:null,name:typeof site?.title==='string'?site.title:'Plejd-installation'};}).filter(site=>site.id);
 if(!sites.length){
  const first=result[0];
  const shape=Array.isArray(result)
   ? `array(count=${result.length}; firstKeys=${first&&typeof first==='object'?Object.keys(first).sort().join(',')||'none':'none'}; siteKeys=${first?.site&&typeof first.site==='object'?Object.keys(first.site).sort().join(','):'none'})`
   : `type=${result===null?'null':typeof result}`;
  throw new PlejdCloudError(`Plejd returned no usable installations. Safe response shape: ${shape}.`);
 }
 return sites;
}
export async function getPlejdSite(token,siteId,{fetchImpl=fetch,timeoutMs=DEFAULT_TIMEOUT_MS}={}) {
 if(typeof siteId!=='string'||!siteId)throw new PlejdCloudError('A Plejd site ID is required.');
 const result=resultOf(await post('functions/getSiteById',{siteId},{sessionToken:token,fetchImpl,timeoutMs}));
 const site=Array.isArray(result)?result[0]:result;
 if(!site||typeof site!=='object'||Array.isArray(site))throw new PlejdCloudError('Plejd returned an invalid installation response.');
 return site;
}
export async function fetchPlejdInventory({username,password,siteId,fetchImpl=fetch,timeoutMs=DEFAULT_TIMEOUT_MS,mapSite}) {
 if(typeof mapSite!=='function')throw new PlejdCloudError('Plejd inventory mapper is unavailable.');
 const token=await loginPlejd({username,password,fetchImpl,timeoutMs});
 const sites=await listPlejdSites(token,{fetchImpl,timeoutMs});
 if(!sites.length)throw new PlejdCloudError('No Plejd installations were found for this account.');
 let selected;
 if(siteId){selected=sites.find(s=>s.id===siteId);if(!selected)throw new PlejdCloudError('Configured Plejd site ID was not found in this account.');}
 else if(sites.length===1)[selected]=sites;
 else throw new PlejdCloudError('Multiple Plejd installations found. Set PLEJD_SITE_ID to select one.');
 return mapSite(await getPlejdSite(token,selected.id,{fetchImpl,timeoutMs}));
}
/**
 * Fetch the inventory and the minimum server-side metadata required by the
 * read-only GWY-01 WebSocket. The session token is returned only to the caller
 * inside the server process; never include this object in an API response.
 */
export async function fetchPlejdGatewayContext({username,password,siteId,fetchImpl=fetch,timeoutMs=DEFAULT_TIMEOUT_MS,mapSite}) {
 if(typeof mapSite!=='function')throw new PlejdCloudError('Plejd inventory mapper is unavailable.');
 const sessionToken=await loginPlejd({username,password,fetchImpl,timeoutMs});
 const sites=await listPlejdSites(sessionToken,{fetchImpl,timeoutMs});
 let selected;
 if(siteId){selected=sites.find(s=>s.id===siteId);if(!selected)throw new PlejdCloudError('Configured Plejd site ID was not found in this account.');}
 else if(sites.length===1)[selected]=sites;
 else throw new PlejdCloudError('Multiple Plejd installations found. Set PLEJD_SITE_ID to select one.');
 const raw=await getPlejdSite(sessionToken,selected.id,{fetchImpl,timeoutMs});
 const gateways=Array.isArray(raw.gateways)?raw.gateways:[];
 const gateway=gateways.find(item=>item&&typeof item==='object'&&item.deviceId);
 if(!gateway)return {sessionToken,inventory:mapSite(raw),resourceSetId:null,gatewayAvailable:false};
 const resourceSets=Array.isArray(raw.resourceSets)?raw.resourceSets:[];
 const resourceSetId=typeof gateway.resourceSetId==='string'&&gateway.resourceSetId
  ? gateway.resourceSetId
  : (typeof resourceSets[0]?.objectId==='string'?resourceSets[0].objectId:null);
 return {sessionToken,inventory:mapSite(raw),resourceSetId,gatewayAvailable:Boolean(resourceSetId)};
}
