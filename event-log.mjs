import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

function safeJson(value){
  try{return JSON.stringify(value??null);}
  catch{return 'null';}
}

export function createEventLog({
  dbPath=path.join(process.cwd(),'data','overwatch.sqlite'),
  now=()=>Date.now(),
}={}){
  fs.mkdirSync(path.dirname(dbPath),{recursive:true});
  const db=new DatabaseSync(dbPath);
  let closed=false;

  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=NORMAL;

    CREATE TABLE IF NOT EXISTS event_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      occurred_at TEXT NOT NULL,
      source TEXT NOT NULL,
      scope TEXT NOT NULL,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      message TEXT NOT NULL,
      details_json TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_event_log_occurred
      ON event_log(occurred_at DESC);

    CREATE INDEX IF NOT EXISTS idx_event_log_source
      ON event_log(source, occurred_at DESC);

    CREATE TABLE IF NOT EXISTS event_log_state (
      source TEXT NOT NULL,
      scope TEXT NOT NULL,
      state_key TEXT NOT NULL,
      state_value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(source, scope, state_key)
    );
  `);

  const insertEvent=db.prepare(`
    INSERT INTO event_log
      (occurred_at,source,scope,event_type,severity,message,details_json)
    VALUES
      (@occurredAt,@source,@scope,@eventType,@severity,@message,@detailsJson)
  `);

  const getState=db.prepare(`
    SELECT state_value FROM event_log_state
    WHERE source=? AND scope=? AND state_key=?
  `);

  const saveState=db.prepare(`
    INSERT INTO event_log_state(source,scope,state_key,state_value,updated_at)
    VALUES(?,?,?,?,?)
    ON CONFLICT(source,scope,state_key) DO UPDATE SET
      state_value=excluded.state_value,
      updated_at=excluded.updated_at
  `);

  function assertOpen(){
    if(closed)throw new Error('Event log is closed.');
  }

  function timestamp(){
    return new Date(now()).toISOString();
  }

  function record({
    source,scope='system',eventType,severity='info',message,details=null,
  }){
    assertOpen();
    if(!source||!eventType||!message)throw new Error('Event source, type and message are required.');
    if(!['info','warning','error','critical'].includes(severity)){
      throw new Error('Invalid event severity.');
    }
    const occurredAt=timestamp();
    const result=insertEvent.run({
      occurredAt,
      source:String(source),
      scope:String(scope),
      eventType:String(eventType),
      severity,
      message:String(message).slice(0,500),
      detailsJson:safeJson(details),
    });
    return Number(result.lastInsertRowid);
  }

  function setConnectionState({
    source,scope='provider',connected,message,details=null,
  }){
    assertOpen();
    if(typeof connected!=='boolean')throw new Error('Connection state must be boolean.');
    const key='connection';
    const previous=getState.get(String(source),String(scope),key)?.state_value;
    const next=connected?'connected':'disconnected';
    const occurredAt=timestamp();

    if(previous===next)return false;

    saveState.run(String(source),String(scope),key,next,occurredAt);

    // An initial successful observation establishes state without creating noise.
    if(previous===undefined&&connected)return false;

    record({
      source,
      scope,
      eventType:connected?'connection_restored':'connection_lost',
      severity:connected?'info':'warning',
      message:message||(connected?'Anslutningen återställdes.':'Anslutningen bröts.'),
      details,
    });
    return true;
  }

  function setIssue({
    source,scope='provider',issueKey='general',active,
    message,severity='error',details=null,
  }){
    assertOpen();
    if(typeof active!=='boolean')throw new Error('Issue state must be boolean.');
    const key='issue:'+String(issueKey);
    const previous=getState.get(String(source),String(scope),key)?.state_value;
    const next=active?'active':'resolved';
    if(previous===next)return false;

    saveState.run(String(source),String(scope),key,next,timestamp());

    if(previous===undefined&&!active)return false;

    record({
      source,
      scope,
      eventType:active?'issue_detected':'issue_resolved',
      severity:active?severity:'info',
      message:message||(active?'Ett fel har upptäckts.':'Ett tidigare fel har lösts.'),
      details,
    });
    return true;
  }

  function getEvents({limit=100,source=null}={}){
    assertOpen();
    const bounded=Math.max(1,Math.min(1000,Math.floor(Number(limit)||100)));
    const rows=source
      ?db.prepare('SELECT * FROM event_log WHERE source=? ORDER BY id DESC LIMIT ?').all(String(source),bounded)
      :db.prepare('SELECT * FROM event_log ORDER BY id DESC LIMIT ?').all(bounded);
    return rows.map(row=>({
      id:row.id,
      occurredAt:row.occurred_at,
      source:row.source,
      scope:row.scope,
      eventType:row.event_type,
      severity:row.severity,
      message:row.message,
      details:(()=>{try{return JSON.parse(row.details_json||'null');}catch{return null;}})(),
    }));
  }

  function close(){
    if(closed)return;
    closed=true;
    db.close();
  }

  return {record,setConnectionState,setIssue,getEvents,close};
}
