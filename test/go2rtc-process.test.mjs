import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import path from 'node:path';
import test from 'node:test';
import {createGo2rtcProcess} from '../go2rtc-process.mjs';

const logger={warn(){},error(){},info(){}};

test('go2rtc stays disabled unless explicitly enabled',()=>{
 let spawned=false;
 const manager=createGo2rtcProcess({enabled:false,exists:()=>true,spawn(){spawned=true;},logger});
 assert.deepEqual(manager.start(),{started:false,reason:'disabled'});
 assert.equal(spawned,false);
});

test('go2rtc does not start when its executable or private config is missing',()=>{
 const missingExe=createGo2rtcProcess({enabled:true,exists:file=>file.endsWith('go2rtc.yaml')?true:false,logger});
 assert.deepEqual(missingExe.start(),{started:false,reason:'executable_missing'});
 const missingConfig=createGo2rtcProcess({enabled:true,exists:file=>file.endsWith('go2rtc.exe'),logger});
 assert.deepEqual(missingConfig.start(),{started:false,reason:'config_missing'});
});

test('go2rtc starts with its private config and shuts down cleanly',async()=>{
 const child=new EventEmitter();
 child.killed=false;child.exitCode=null;child.signalCode=null;
 child.kill=signal=>{
  child.killed=true;
  if(signal==='SIGTERM'){child.signalCode='SIGTERM';queueMicrotask(()=>child.emit('exit',null,'SIGTERM'));}
  return true;
 };
 let argsSeen=null,optionsSeen=null;
 const manager=createGo2rtcProcess({
  root:'/overwatch',enabled:true,exists:()=>true,logger,
  spawn:(exe,args,options)=>{argsSeen={exe,args};optionsSeen=options;return child;},
 });
 assert.deepEqual(manager.start(),{started:true});
 assert.equal(argsSeen.exe,path.join('/overwatch','extras','go2rtc','go2rtc.exe'));
 assert.deepEqual(argsSeen.args,['-config',path.join('/overwatch','extras','go2rtc','go2rtc.yaml')]);
 assert.equal(optionsSeen.cwd,path.join('/overwatch','extras','go2rtc'));
 assert.equal(manager.isRunning(),true);
 await manager.close();
 assert.equal(manager.isRunning(),false);
});
