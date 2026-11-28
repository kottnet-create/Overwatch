import assert from 'node:assert/strict';
import test from 'node:test';
import {assessGroheSource} from '../grohe-quality.mjs';

const now=Date.parse('2026-11-28T12:00:00.000Z');
const fresh=(deviceKey,parameterId,age=60000)=>({
  deviceKey,deviceName:deviceKey,parameterId,parameterName:parameterId,
  value:20,unit:'°C',
  sourceAt:new Date(now-age).toISOString(),
  receivedAt:new Date(now-1000).toISOString(),
});

test('GROHE status distinguishes a fresh Guard from a stale Sense sensor',()=>{
  const result=assessGroheSource({
    groheStatus:{configured:true,connected:true,lastSuccessAt:new Date(now-1000).toISOString()},
    devices:[{key:'guard',kind:'guard'},{key:'sense',kind:'sense'}],
    historySamples:[fresh('guard','temperature_guard',10*60*1000),fresh('sense','temperature',72*60*60*1000)],
    now,
  });
  assert.equal(result.connection,'connected');
  assert.equal(result.connectionFreshness,'fresh');
  assert.equal(result.dataQuality,'partial');
  assert.equal(result.usable,true);
  assert.equal(result.counts.fresh,1);
  assert.equal(result.counts.stale,1);
});

test('GROHE Sense readings remain acceptable for up to 48 hours',()=>{
  const result=assessGroheSource({
    groheStatus:{configured:true,connected:true,lastSuccessAt:new Date(now-1000).toISOString()},
    devices:[{key:'sense',kind:'sense'}],
    historySamples:[fresh('sense','humidity',24*60*60*1000)],
    now,
  });
  assert.equal(result.readings[0].quality,'fresh');
  assert.equal(result.usable,true);
});

test('unconfigured GROHE is never reported as usable',()=>{
  const result=assessGroheSource({groheStatus:{configured:false,connected:false},now});
  assert.equal(result.connection,'not_configured');
  assert.equal(result.dataQuality,'missing');
  assert.equal(result.usable,false);
});
