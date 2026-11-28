import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlejdMonitor} from '../../integrations/plejd/plejd-monitor.mjs';

const fakeFetch=async url=>{
  const path=new URL(url).pathname.replace('/parse/','');
  const body=path==='login'?{sessionToken:'secret-token'}
    :path==='functions/getSiteList'?{result:[{siteId:'s1',title:'Hemma'}]}
    :{result:[{siteId:'s1',title:'Hemma',devices:[],plejdDevices:[],gateways:[]}]};
  return {ok:true,status:200,json:async()=>body};
};

test('reports unconfigured without making cloud requests',async()=>{
  let calls=0;
  const monitor=createPlejdMonitor({env:{},fetchImpl:async()=>{calls++;}});
  assert.equal(monitor.getStatus().configured,false);
  const result=await monitor.refresh();
  assert.equal(result.connected,false);
  assert.equal(calls,0);
});

test('refreshes read-only inventory and does not expose session credentials',async()=>{
  const monitor=createPlejdMonitor({env:{PLEJD_USERNAME:'user@example.com',PLEJD_PASSWORD:'private'},fetchImpl:fakeFetch});
  const result=await monitor.refresh();
  assert.equal(result.connected,true);
  assert.equal(monitor.getStatus().deviceCount,0);
  assert.equal(monitor.getInventory().site.name,'Hemma');
  assert.equal(JSON.stringify(monitor.getStatus()).includes('secret-token'),false);
});
