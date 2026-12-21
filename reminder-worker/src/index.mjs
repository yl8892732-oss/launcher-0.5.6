import { agent } from './agent.mjs';
import { assertScheduleWindow, bearerSecret, MAX_REQUEST_BYTES, opaqueId, parsePlanCommand,
  parseRegistration, ProtocolError, secretHash } from './protocol.ts';
import { dispatch } from './sender.mjs';

const reply = (data, status=200) => Response.json(data, { status, headers: {'Cache-Control':'no-store'} });
async function read(request) {
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json' || !request.body)
    throw new ProtocolError('json_required','需要 JSON',415);
  const reader=request.body.getReader();
  const bytes=new Uint8Array(new URL(request.url).pathname==='/api/agent/plan'?8192:MAX_REQUEST_BYTES);
  let length=0;
  for (;;) {
    const {done,value}=await reader.read();
    if(done) break;
    if(length+value.length>bytes.length) {
      void reader.cancel().catch(()=>{});
      throw new ProtocolError('too_large','请求过大',413);
    }
    bytes.set(value,length);
    length+=value.length;
  }
  try { return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,length))); }
  catch { throw new ProtocolError('invalid_json','无效 JSON'); }
}

async function throttle(db,bucket,now,max) {
  const row=await db.prepare(`INSERT INTO quotas VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET
    hits=CASE WHEN minute=excluded.minute THEN hits+1 ELSE 1 END, minute=excluded.minute RETURNING hits`)
    .bind(bucket,Math.floor(now/60000)).first();
  if(row.hits>max) throw new ProtocolError('rate_limit','稍后重试',429);
}

async function api(request,env,url) {
  const db=env.DB, now=Date.now();
  const path=url.pathname.slice('/api/reminders/'.length);
  // Retired clients cannot invoke paid inference, even with a cached consent form.
  if(url.pathname==='/api/organize')return reply({error:'local_only'},410);
  if(!db || !env.VAPID_PRIVATE_KEY || !env.VAPID_PUBLIC_KEY || !env.VAPID_SUBJECT)
    return reply({error:'disabled'},503);
  if(path==='config' && request.method==='GET') return reply({publicKey:env.VAPID_PUBLIC_KEY});
  if(request.method!=='POST' || request.headers.get('Origin')!==url.origin) return reply({error:'forbidden'},403);
  const digest=await secretHash(bearerSecret(request.headers.get('Authorization')));
  const ip=request.headers.get('CF-Connecting-IP') || 'local';
  await throttle(db,await secretHash('ip:'+ip),now,100);
  const body=await read(request);
  if(path==='register') {
    await throttle(db,'register:'+await secretHash(ip),now,12);
    const {deviceId,subscription}=await parseRegistration(body);
    if(subscription.expirationTime!==null && subscription.expirationTime<=now) return reply({error:'expired'},410);
    const row=await db.prepare(`INSERT INTO devices VALUES(?,?,?,?) ON CONFLICT(id)
      DO UPDATE SET subscription=excluded.subscription, updated=excluded.updated
      WHERE digest=excluded.digest RETURNING id`).bind(deviceId,digest,JSON.stringify(subscription),now).first();
    return row ? reply({registered:true}) : reply({error:'unauthorized'},401);
  }
  const parts=path.split('/');
  if(parts[0]==='letters' && parts.length===2) {
    const device=opaqueId(parts[1]);
    const owner=await db.prepare('SELECT subscription FROM devices WHERE id=? AND digest=?').bind(device,digest).first();
    if(!owner) return reply({error:'unauthorized'},401);
    if(body?.test===true && Object.keys(body).length===1) {
      if(!owner.subscription) return reply({error:'resubscribe'},410);
      // Short reserved ID cannot be generated or addressed by the task API.
      const due=now+60000;
      const row=await db.prepare(`INSERT INTO plans(device,id,revision,due,state,next)
        VALUES(?,'letter-test',1,?,'queued',?)
        ON CONFLICT(device,id) DO UPDATE SET revision=plans.revision+1,
        due=excluded.due,next=excluded.next,attempts=0,state='queued'
        WHERE plans.due<=? AND (plans.state NOT IN ('queued','sending') OR plans.due<=?)
        RETURNING due`).bind(device,due,due,now,now-300000).first();
      return row ? reply(row) : reply({error:'pending'},409);
    }
    if(!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).some(k=>k!=='minute'))
      return reply({error:'invalid_request'},400);
    const {minute}=body;
    if(minute===undefined) {
      const row=await db.prepare('SELECT minute FROM letters WHERE device=?').bind(device).first();
      return reply({minute:owner.subscription ? row?.minute??null : null});
    }
    if(minute!==null && (!Number.isInteger(minute)||minute<0||minute>=1440))
      return reply({error:'invalid_time'},400);
    if(minute!==null && !owner.subscription) return reply({error:'resubscribe'},410);
    const day=Math.floor((now+28800000)/86400000);
    const today=day*86400000+(minute-480)*60000;
    const due=minute===null ? null : today+(today<=now?86400000:0);
    // Keep last_day on disable or time change, including off/on within a day.
    await db.prepare(`INSERT INTO letters(device,minute,due) VALUES(?,?,?)
      ON CONFLICT(device) DO UPDATE SET minute=excluded.minute,
      due=CASE WHEN last_day=? AND excluded.due=? THEN excluded.due+86400000 ELSE excluded.due END`)
      .bind(device,minute,due,day,today).run();
    return reply({minute});
  }
  if(parts.length!==3 || parts[0]!=='plans') return reply({error:'unknown_route'},404);
  const device=opaqueId(parts[1]), id=opaqueId(parts[2]);
  const owner=await db.prepare('SELECT subscription FROM devices WHERE id=? AND digest=?').bind(device,digest).first();
  if(!owner) return reply({error:'unauthorized'},401);
  await throttle(db,'device:'+device,now,60);
  const command=parsePlanCommand(body);
  const {revision,remindAt}=command;
  const lookup=()=>db.prepare('SELECT revision,due,state FROM plans WHERE device=? AND id=?').bind(device,id).first();
  let row=await lookup();
  if(!row || row.revision<revision) {
    assertScheduleWindow(command,now);
    if(remindAt!==null && !owner.subscription) return reply({error:'resubscribe'},410);
    // A late reschedule may extend beyond the initial registration's retention window.
    await db.prepare('UPDATE devices SET updated=? WHERE id=? AND digest=?').bind(now,device,digest).run();
    // The conditional write, not the preceding read, arbitrates concurrent updates.
    row=await db.prepare(`INSERT INTO plans(device,id,revision,due,state,next)
      SELECT ?,?,?,?,?,? WHERE ? IS NULL OR
      (SELECT COUNT(*) FROM plans WHERE device=? AND id<>? AND id<>'letter-test' AND state IN ('queued','sending'))<50
      ON CONFLICT(device,id) DO UPDATE SET revision=excluded.revision,due=excluded.due,
      state=excluded.state,next=excluded.next,attempts=0 WHERE plans.revision<excluded.revision
      RETURNING revision,due,state`).bind(device,id,revision,remindAt,remindAt===null?'cancelled':'queued',
        remindAt,remindAt,device,id).first() || await lookup();
  }
  if(!row || row.revision<revision) return reply({error:'plan_limit'},429);
  if(row.revision!==revision || row.due!==remindAt) return reply({error:'conflict'},409);
  return reply(row);
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(env.LOCAL_ONLY && !['localhost','127.0.0.1'].includes(url.hostname))return new Response(null,{status:403});
    if(!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if(!url.pathname.startsWith('/api/agent/') && url.pathname!=='/api/organize' && !url.pathname.startsWith('/api/reminders/')) return reply({error:'unknown_route'},404);
    try {
      if(url.pathname.startsWith('/api/agent/'))return await agent(request,env,url,read,reply);
      return await api(request,env,url);
    }
    catch(error) {
      if(error instanceof ProtocolError) return reply({error:error.code},error.status);
      return reply({error:'unavailable'},503);
    }
  },
  async scheduled(_event,env) {
    await dispatch(env);
    await env.DB.prepare('INSERT OR REPLACE INTO scheduler_status VALUES(1,?)').bind(Date.now()).run();
  }
};
