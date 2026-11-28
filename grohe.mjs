import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://idp2-apigw.cloud.grohe.com';
const API = BASE + '/v3/iot';
const LOGIN = API + '/oidc/login';
const REFRESH = API + '/oidc/refresh';

export function createGrohe({root=process.cwd(),fetchImpl=fetch}={}) {
  const file=path.join(root,'data','grohe-auth.json');
  let tokens=null;

  const username=()=>process.env.GROHE_USERNAME||'';
  const password=()=>process.env.GROHE_PASSWORD||'';

  function readTokens() {
    try {
      const value=JSON.parse(fs.readFileSync(file,'utf8'));
      return value&&typeof value==='object'?value:null;
    } catch { return null; }
  }

  function saveTokens(value) {
    fs.mkdirSync(path.dirname(file),{recursive:true});
    const tmp=file+'.tmp';
    fs.writeFileSync(tmp,JSON.stringify(value,null,2),{mode:0o600});
    try { fs.chmodSync(tmp,0o600); } catch {}
    fs.renameSync(tmp,file);
    tokens=value;
  }

  function clearTokens() {
    tokens=null;
    try { fs.unlinkSync(file); } catch {}
  }

  function cookieValues(response) {
    const values=typeof response.headers.getSetCookie==='function'
      ?response.headers.getSetCookie()
      :[response.headers.get('set-cookie')||''];
    return values.map(value=>value.split(';')[0]).filter(Boolean);
  }

  function mergeCookies(current,response) {
    const jar=new Map();
    for(const value of current.split(';').map(value=>value.trim()).filter(Boolean)) {
      const index=value.indexOf('=');
      if(index>0) jar.set(value.slice(0,index),value.slice(index+1));
    }
    for(const value of cookieValues(response)) {
      const index=value.indexOf('=');
      if(index>0) jar.set(value.slice(0,index),value.slice(index+1));
    }
    return [...jar].map(([name,value])=>name+'='+value).join('; ');
  }

  function decodeHtml(value) {
    return value.replace(/&amp;/g,'&')
      .replace(/&quot;/g,'"')
      .replace(/&#39;|&apos;/g,"'")
      .replace(/&lt;/g,'<')
      .replace(/&gt;/g,'>');
  }

  async function responseJson(response,label) {
    const headers=response.headers;
    const contentType=headers?.get?.('content-type')||'saknas';
    let body=null;
    let raw='';

    if(typeof response.text==='function') {
      raw=await response.text();
      if(raw) {
        try { body=JSON.parse(raw); } catch {}
      }
    }

    if(body===null&&raw===''&&typeof response.json==='function') {
      try { body=await response.json(); } catch {}
    }

    const ok=response.ok!==false;

    if(!ok||!body||typeof body!=='object') {
      const title=raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
 	?.replace(/\s+/g,' ').trim().slice(0,100)||'saknas';
      const isHtml=/text\/html/i.test(contentType)||/<html[\s>]/i.test(raw);
      const hasRedirect=Boolean(headers?.get?.('location'));

      console.error('GROHE diagnostik:',{
        status:response.status??'saknas',
        contentType,
        isHtml,
        pageTitle:title,
        hasRedirect
      });

      throw new Error(label+' failed (HTTP '+(response.status??'okänt')+', content-type: '+contentType+').');
    }

    return body;
  }

  async function login() {
    if(!username()||!password()) {
      throw new Error('GROHE_USERNAME or GROHE_PASSWORD is missing.');
    }

    let pageUrl=LOGIN;
    let page=await fetchImpl(pageUrl,{
      method:'GET',
      redirect:'manual',
      headers:{Accept:'text/html,application/json'}
    });
    let cookie=mergeCookies('',page);

    // GROHE may first redirect /oidc/login to its SSO authorization endpoint.
    // Follow only same-origin redirects so the session cookies reach the login form.
    for(let redirects=0;[301,302,303,307,308].includes(page.status);redirects++) {
      if(redirects>=5) {
        throw new Error('GROHE login redirected too many times.');
      }
      const location=page.headers.get('location');
      if(!location) {
        throw new Error('GROHE login redirect did not include a location.');
      }
      const nextUrl=new URL(location,pageUrl);
      if(nextUrl.origin!==BASE) {
        throw new Error('GROHE returned an unexpected login redirect.');
      }
      pageUrl=nextUrl.toString();
      page=await fetchImpl(pageUrl,{
        method:'GET',
        redirect:'manual',
        headers:{
          Accept:'text/html,application/json',
          ...(cookie?{Cookie:cookie}:{})
        }
      });
      cookie=mergeCookies(cookie,page);
    }

    if(page.status!==200) {
      throw new Error('GROHE login page failed (HTTP '+page.status+').');
    }

    const html=await page.text();
    const match=html.match(/action\\s*=\\s*["']([^"']+)["']/i);
    if(!match) {
      throw new Error('GROHE login form was not found.');
    }

    const action=new URL(decodeHtml(match[1]),pageUrl);
    if(action.origin!==BASE) {
      throw new Error('GROHE returned an unexpected login form action.');
    }

    const form=new URLSearchParams();
    form.set('username',username());
    form.set('password',password());

    const result=await fetchImpl(action.toString(),{
      method:'POST',
      redirect:'manual',
      headers:{
        ...(cookie?{Cookie:cookie}:{}),
        'Content-Type':'application/x-www-form-urlencoded',
        Accept:'text/html'
      },
      body:form
    });

    cookie=mergeCookies(cookie,result);
    let tokenUrl=result.headers.get('location')||'';
    if(!tokenUrl) {
      throw new Error('GROHE login was not accepted (HTTP '+result.status+').');
    }

    tokenUrl=tokenUrl.replace(/^ondus:\/\\//i,'https://');
    const parsedTokenUrl=new URL(tokenUrl);
    if(parsedTokenUrl.origin!==BASE||parsedTokenUrl.pathname!=='/v3/iot/oidc/token') {
      throw new Error('GROHE returned an unexpected token redirect.');
    }

    const tokenUrlInfo=new URL(tokenUrl);
    const cookieNames=cookie.split(';')
      .map(value=>value.trim().split('=')[0])
      .filter(Boolean);

    console.log('GROHE token request:',{
      host:tokenUrlInfo.host,
      path:tokenUrlInfo.pathname,
      queryKeys:[...tokenUrlInfo.searchParams.keys()],
      cookieNames
    });

    const response=await fetchImpl(tokenUrl,{
      method:'GET',
      redirect:'manual',
      headers:{Cookie:cookie,Accept:'application/json'}
    });

    const safeUrl=value=>{
      try {
        const url=new URL(value);
        return url.host+url.pathname;
      } catch {
        return 'saknas';
      }
    };

    console.log('GROHE token response:',{
      status:response.status??'saknas',
      contentType:response.headers?.get?.('content-type')||'saknas',
      responseUrl:safeUrl(response.url||''),
      redirected:Boolean(response.redirected),
      location:safeUrl(response.headers?.get?.('location')||'')
    });

    const body=await responseJson(response,'GROHE token request');

    if(!body.access_token||!body.refresh_token) {
      throw new Error('GROHE did not return the required tokens.');
    }

    saveTokens({
      access_token:body.access_token,
      refresh_token:body.refresh_token,
      expires_at:Date.now()+Number(body.expires_in||3600)*1000,
      refresh_expires_at:Date.now()+Number(body.refresh_expires_in||0)*1000
    });

    return {connected:true,readOnly:true};
  }

  async function accessToken() {
    if(!tokens) tokens=readTokens();
    if(!tokens?.access_token) throw new Error('GROHE is not connected.');

    if(Number(tokens.expires_at)>Date.now()+60000) {
      return tokens.access_token;
    }

    if(!tokens.refresh_token) {
      clearTokens();
      throw new Error('GROHE refresh token is unavailable. Reconnect.');
    }

    const response=await fetchImpl(REFRESH,{
      method:'POST',
      headers:{'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({refresh_token:tokens.refresh_token})
    });
    const body=await responseJson(response,'GROHE token refresh');

    if(!body.access_token) {
      clearTokens();
      throw new Error('GROHE token refresh returned no access token.');
    }

    saveTokens({
      ...tokens,
      access_token:body.access_token,
      refresh_token:body.refresh_token||tokens.refresh_token,
      expires_at:Date.now()+Number(body.expires_in||3600)*1000
    });

    return tokens.access_token;
  }

  async function apiGet(route) {
    const token=await accessToken();
    const response=await fetchImpl(API+route,{
      method:'GET',
      headers:{
        Authorization:'Bearer '+token,
        Accept:'application/json'
      }
    });

    if(response.status===401) {
      clearTokens();
      throw new Error('GROHE authorization expired. Reconnect.');
    }

    return responseJson(response,'GROHE API request');
  }

  const segment=value=>encodeURIComponent(String(value));

  return {
    login,
    status() {
      const saved=readTokens();
      return {
        configured:Boolean(username()&&password()),
        connected:Boolean(saved?.access_token),
        provider:'GROHE Sense Guard',
        readOnly:true
      };
    },
    getDashboard:()=>apiGet('/dashboard'),
    getLocations:()=>apiGet('/locations'),
    getRooms:locationId=>apiGet('/locations/'+segment(locationId)+'/rooms'),
    getAppliances:(locationId,roomId)=>apiGet(
      '/locations/'+segment(locationId)+'/rooms/'+segment(roomId)+'/appliances'
    ),
    getAppliance:(locationId,roomId,applianceId)=>apiGet(
      '/locations/'+segment(locationId)+'/rooms/'+segment(roomId)+'/appliances/'+segment(applianceId)
    ),
    getDetails:(locationId,roomId,applianceId)=>apiGet(
      '/locations/'+segment(locationId)+'/rooms/'+segment(roomId)+'/appliances/'+segment(applianceId)+'/details'
    ),
    getApplianceStatus:(locationId,roomId,applianceId)=>apiGet(
      '/locations/'+segment(locationId)+'/rooms/'+segment(roomId)+'/appliances/'+segment(applianceId)+'/status'
    ),
    getAggregatedData:async(locationId,roomId,applianceId,{from,to,groupBy='day'}={})=>{
      const query=new URLSearchParams();
      if(from) query.set('from',new Date(from).toISOString());
      if(to) query.set('to',new Date(to).toISOString());
      if(groupBy) query.set('groupBy',groupBy);
      return apiGet(
        '/locations/'+segment(locationId)+'/rooms/'+segment(roomId)+
        '/appliances/'+segment(applianceId)+'/data/aggregated?'+query
      );
    },
    close() { tokens=null; }
  };
}





