import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createGrohe} from '../grohe.mjs';

function setup() {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'overwatch-grohe-'));
  fs.mkdirSync(path.join(root,'data'),{recursive:true});
  fs.writeFileSync(path.join(root,'data','grohe-auth.json'),JSON.stringify({
    access_token:'fake-access-token',
    refresh_token:'fake-refresh-token',
    expires_at:Date.now()+3600000
  }));
  const requests=[];
  const fetchImpl=async(url,options={})=>{
    requests.push({url,method:options.method||'GET',headers:options.headers||{}});
    return {
      ok:true,status:200,
      json:async()=>({test:true}),
      text:async()=>''
    };
  };
  return {root,requests,grohe:createGrohe({root,fetchImpl})};
}

test('GROHE status does not expose credentials or tokens',t=>{
  const oldUser=process.env.GROHE_USERNAME;
  const oldPassword=process.env.GROHE_PASSWORD;
  process.env.GROHE_USERNAME='test-user';
  process.env.GROHE_PASSWORD='test-password';
  const {root,grohe}=setup();
  t.after(()=>{
    fs.rmSync(root,{recursive:true,force:true});
    if(oldUser===undefined)delete process.env.GROHE_USERNAME;
    else process.env.GROHE_USERNAME=oldUser;
    if(oldPassword===undefined)delete process.env.GROHE_PASSWORD;
    else process.env.GROHE_PASSWORD=oldPassword;
  });
  const status=grohe.status();
  assert.equal(status.configured,true);
  assert.equal(status.connected,true);
  assert.equal(status.readOnly,true);
  assert.equal(JSON.stringify(status).includes('test-password'),false);
  assert.equal(JSON.stringify(status).includes('fake-access-token'),false);
});

test('GROHE dashboard uses GET and bearer authentication',async t=>{
  const {root,requests,grohe}=setup();
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const result=await grohe.getDashboard();
  assert.deepEqual(result,{test:true});
  assert.equal(requests.length,1);
  assert.equal(requests[0].method,'GET');
  assert.equal(requests[0].url,'https://idp2-apigw.cloud.grohe.com/v3/iot/dashboard');
  assert.equal(requests[0].headers.Authorization,'Bearer fake-access-token');
});

test('GROHE appliance identifiers are URL encoded',async t=>{
  const {root,requests,grohe}=setup();
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  await grohe.getAppliance('location/1','room 2','device&3');
  assert.equal(requests[0].url,
    'https://idp2-apigw.cloud.grohe.com/v3/iot/locations/location%2F1/rooms/room%202/appliances/device%263');
  assert.equal(requests[0].method,'GET');
});

test('GROHE client exposes no valve or command controls',t=>{
  const {root,grohe}=setup();
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  assert.equal(typeof grohe.setApplianceCommand,'undefined');
  assert.equal(typeof grohe.sendApplianceCommand,'undefined');
  assert.equal(typeof grohe.openValve,'undefined');
  assert.equal(typeof grohe.closeValve,'undefined');
});

test('GROHE login completes the mocked authentication flow safely',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'overwatch-grohe-login-'));
  fs.mkdirSync(path.join(root,'data'),{recursive:true});

  const oldUser=process.env.GROHE_USERNAME;
  const oldPassword=process.env.GROHE_PASSWORD;
  process.env.GROHE_USERNAME='mock-user@example.test';
  process.env.GROHE_PASSWORD='mock-password';

  const requests=[];
  const responses=[
    {
      status:200,ok:true,
      headers:{
        get:()=>null,
        getSetCookie:()=>['session=initial; Path=/; Secure']
      },
      text:async()=>'<html><form action="https://idp2-apigw.cloud.grohe.com/oidc/mock-login"></form></html>'
    },
    {
      status:302,ok:false,
      headers:{
        get:name=>name.toLowerCase()==='location'
          ?'ondus://idp2-apigw.cloud.grohe.com/v3/iot/oidc/token?code=fake-code'
          :null,
        getSetCookie:()=>['session=authenticated; Path=/; Secure']
      },
      text:async()=>''
    },
    {
      status:200,ok:true,
      headers:{get:()=>null,getSetCookie:()=>[]},
      json:async()=>({
        access_token:'mock-access-token',
        refresh_token:'mock-refresh-token',
        expires_in:3600
      })
    }
  ];

  const fetchImpl=async(url,options={})=>{
    requests.push({url,options});
    const response=responses.shift();
    assert.ok(response,'Unexpected extra GROHE request');
    return response;
  };

  t.after(()=>{
    fs.rmSync(root,{recursive:true,force:true});
    if(oldUser===undefined)delete process.env.GROHE_USERNAME;
    else process.env.GROHE_USERNAME=oldUser;
    if(oldPassword===undefined)delete process.env.GROHE_PASSWORD;
    else process.env.GROHE_PASSWORD=oldPassword;
  });

  const grohe=createGrohe({root,fetchImpl});
  const result=await grohe.login();

  assert.deepEqual(result,{connected:true,readOnly:true});
  assert.equal(requests.length,3);

  assert.equal(requests[0].options.method,'GET');
  assert.equal(requests[1].options.method,'POST');
  assert.equal(requests[1].options.headers.Cookie,'session=initial');
  assert.equal(requests[1].options.body.get('username'),'mock-user@example.test');
  assert.equal(requests[1].options.body.get('password'),'mock-password');

  assert.equal(requests[2].options.method,'GET');
  assert.match(requests[2].url,/^https:\/\/idp2-apigw\.cloud\.grohe\.com\//);
  assert.equal(
    requests[2].options.headers.Cookie,
    'session=authenticated'
  );

  const saved=JSON.parse(
    fs.readFileSync(path.join(root,'data','grohe-auth.json'),'utf8')
  );
  assert.equal(saved.access_token,'mock-access-token');
  assert.equal(saved.refresh_token,'mock-refresh-token');
  assert.equal(grohe.status().connected,true);
  assert.equal(JSON.stringify(result).includes('mock-access-token'),false);
});


test('GROHE login follows the initial SSO redirect and keeps updated cookies',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'overwatch-grohe-sso-'));
  fs.mkdirSync(path.join(root,'data'),{recursive:true});

  const oldUser=process.env.GROHE_USERNAME;
  const oldPassword=process.env.GROHE_PASSWORD;
  process.env.GROHE_USERNAME='mock-user@example.test';
  process.env.GROHE_PASSWORD='mock-password';

  const requests=[];
  const responses=[
    {
      status:302,ok:false,
      headers:{
        get:name=>name.toLowerCase()==='location'
          ?'/v1/sso/auth/realms/idm-apigw/protocol/openid-connect/auth?client_id=iot&state=fake'
          :null,
        getSetCookie:()=>[
          'AWSALB=load-balancer; Path=/; Secure',
          'AWSALBCORS=cors; Path=/; Secure'
        ]
      },
      text:async()=>''
    },
    {
      status:200,ok:true,
      headers:{
        get:()=>null,
        getSetCookie:()=>['AUTH_SESSION_ID=session-1; Path=/; Secure']
      },
      text:async()=>'<html><form action="/v1/sso/auth/realms/idm-apigw/login-actions/authenticate?session_code=fake"></form></html>'
    },
    {
      status:302,ok:false,
      headers:{
        get:name=>name.toLowerCase()==='location'
          ?'ondus://idp2-apigw.cloud.grohe.com/v3/iot/oidc/token?code=fake-code'
          :null,
        getSetCookie:()=>['KEYCLOAK_IDENTITY=identity; Path=/; Secure']
      },
      text:async()=>''
    },
    {
      status:200,ok:true,
      headers:{get:()=>null,getSetCookie:()=>[]},
      json:async()=>({
        access_token:'mock-access-token',
        refresh_token:'mock-refresh-token',
        expires_in:3600
      })
    }
  ];

  const fetchImpl=async(url,options={})=>{
    requests.push({url,options});
    const response=responses.shift();
    assert.ok(response,'Unexpected extra GROHE request');
    return response;
  };

  t.after(()=>{
    fs.rmSync(root,{recursive:true,force:true});
    if(oldUser===undefined)delete process.env.GROHE_USERNAME;
    else process.env.GROHE_USERNAME=oldUser;
    if(oldPassword===undefined)delete process.env.GROHE_PASSWORD;
    else process.env.GROHE_PASSWORD=oldPassword;
  });

  const grohe=createGrohe({root,fetchImpl});
  const result=await grohe.login();

  assert.deepEqual(result,{connected:true,readOnly:true});
  assert.equal(requests.length,4);
  assert.equal(requests[0].url,'https://idp2-apigw.cloud.grohe.com/v3/iot/oidc/login');
  assert.match(requests[1].url,/protocol\/openid-connect\/auth/);
  assert.equal(
    requests[1].options.headers.Cookie,
    'AWSALB=load-balancer; AWSALBCORS=cors'
  );
  assert.match(requests[2].url,/login-actions\/authenticate/);
  assert.equal(
    requests[2].options.headers.Cookie,
    'AWSALB=load-balancer; AWSALBCORS=cors; AUTH_SESSION_ID=session-1'
  );
  assert.equal(
    requests[3].options.headers.Cookie,
    'AWSALB=load-balancer; AWSALBCORS=cors; AUTH_SESSION_ID=session-1; KEYCLOAK_IDENTITY=identity'
  );

  const saved=JSON.parse(
    fs.readFileSync(path.join(root,'data','grohe-auth.json'),'utf8')
  );
  assert.equal(saved.access_token,'mock-access-token');
  assert.equal(grohe.status().connected,true);
  assert.equal(JSON.stringify(result).includes('mock-access-token'),false);
});
