import { encryptNotification, vapidHeaders } from '@block65/webcrypto-web-push';
import { parseSubscription } from './protocol.ts';

const hour=3600000, windowMs=5*60000;
const payload=new TextEncoder().encode('有一件事等你处理');
async function authorization(env,sub,now) {
  const audience=new URL(sub.endpoint).origin+'|'+env.VAPID_PUBLIC_KEY;
  const read=()=>env.DB.prepare('SELECT header FROM authorization_cache WHERE audience=? AND issued>?')
    .bind(audience,now-10*hour).first();
  const cached=await read();
  if(cached) return cached.header;
  const {headers}=await vapidHeaders(sub,{publicKey:env.VAPID_PUBLIC_KEY,
    privateKey:env.VAPID_PRIVATE_KEY,subject:env.VAPID_SUBJECT});
  // Concurrent isolates must transmit the winning signature only.
  await env.DB.prepare(`INSERT INTO authorization_cache VALUES(?,?,?) ON CONFLICT(audience)
    DO UPDATE SET header=excluded.header,issued=excluded.issued WHERE issued<=?`)
    .bind(audience,headers.authorization,now,now-10*hour).run();
  return (await read()).header;
}

async function send(env,row,transport) {
  const sub=await parseSubscription(JSON.parse(row.subscription));
  if(sub.expirationTime!==null && sub.expirationTime<=Date.now()) return 410;
  const auth=await authorization(env,sub,Date.now());
  const letter=row.day!==undefined;
  const body=await encryptNotification(sub,letter ? new TextEncoder().encode(JSON.stringify({letter:row.day})) : row.id.startsWith('resume_') ? new TextEncoder().encode(JSON.stringify({resume:row.id,revision:row.revision})) : payload);
  const current=letter && row.id!=='letter-test' ? await env.DB.prepare(`SELECT 1 FROM letters l JOIN devices d ON d.id=l.device
    WHERE device=? AND minute=? AND last_day=? AND subscription=?`)
    .bind(row.device,row.minute,row.day,row.subscription).first() : await env.DB.prepare(`SELECT 1 FROM plans p JOIN devices d ON d.id=p.device
    WHERE p.device=? AND p.id=? AND revision=? AND state='sending' AND subscription=?`)
    .bind(row.device,row.id,row.revision,row.subscription).first();
  const ttl=Math.floor((row.due+windowMs-Date.now())/1000);
  if(!current || ttl<=0) return 0;
  const abort=new AbortController();
  const timer=setTimeout(()=>abort.abort(),8000);
  try {
    const response=await transport(sub.endpoint,{method:'POST',redirect:'manual',signal:abort.signal,body,
      headers:{authorization:auth,'content-encoding':'aes128gcm','content-type':'application/octet-stream',
        ttl:String(ttl),urgency:'normal'}});
    void response.body?.cancel().catch(()=>{});
    return response.status;
  } finally { clearTimeout(timer); }
}

export async function dispatch(env,transport=fetch) {
  const db=env.DB, now=Date.now();
  await db.batch([
    db.prepare('DELETE FROM quotas WHERE minute<?').bind(Math.floor(now/60000)-2),
    db.prepare('DELETE FROM authorization_cache WHERE issued<?').bind(now-12*hour),
    db.prepare('DELETE FROM devices WHERE updated<? AND NOT EXISTS (SELECT 1 FROM letters WHERE device=devices.id AND minute IS NOT NULL AND devices.subscription IS NOT NULL)').bind(now-120*24*hour),
    // An interrupted send has ambiguous delivery. Never automatically replay it.
    db.prepare("UPDATE plans SET state='expired' WHERE state IN ('queued','sending') AND due<=?").bind(now-windowMs),
  ]);
  const {results}=await db.prepare(`SELECT p.*,d.subscription FROM plans p JOIN devices d ON d.id=p.device
    WHERE state='queued' AND next<=? AND p.id<>'letter-test' ORDER BY next LIMIT 10`).bind(now).all();
  for(const row of results) await dispatchPlan(env,row,transport);
  await dispatchLetters(env,transport,Date.now());

  // A cron tick can fall anywhere within the requested minute. Wait only for
  // imminent tests, after normal reminders, then claim against fresh time.
  const tests=await db.prepare(`SELECT p.*,d.subscription FROM plans p JOIN devices d ON d.id=p.device
    WHERE state='queued' AND next<=? AND p.id='letter-test' ORDER BY next LIMIT 5`).bind(Date.now()+60000).all();
  for(const row of tests.results) {
    const wait=row.due-Date.now();
    if(wait>0) await new Promise(resolve=>setTimeout(resolve,wait));
    row.day=Math.floor((row.due+8*hour)/(24*hour));
    await dispatchPlan(env,row,transport);
  }
}

async function dispatchPlan(env,row,transport) {
    const db=env.DB, now=Date.now();
    const key=[row.device,row.id,row.revision];
    const claim=await db.prepare(`UPDATE plans SET state='sending', attempts=attempts+1
      WHERE device=? AND id=? AND revision=? AND state='queued' AND next<=? RETURNING attempts`).bind(...key,now).first();
    if(!claim) return;
    let status;
    try { status=row.subscription ? await send(env,row,transport) : 410; }
    catch { status=0; }
    if(status===404 || status===410) {
      await db.prepare('UPDATE devices SET subscription=NULL WHERE id=? AND subscription=?')
        .bind(row.device,row.subscription).run();
    }
    const next=Date.now()+60000*claim.attempts;
    const retry=row.id!=='letter-test' && [429,500,502,503,504].includes(status) && claim.attempts<3 && next<row.due+windowMs;
    const state=status===201 ? 'accepted' : retry ? 'queued' : 'failed';
    await db.prepare(`UPDATE plans SET state=?,next=? WHERE device=? AND id=? AND revision=? AND state='sending'`)
      .bind(state,retry?next:null,...key).run();
}

async function dispatchLetters(env,transport,now) {
  const db=env.DB, day=Math.floor((now+8*hour)/(24*hour));
  const {results}=await db.prepare(`SELECT l.*,d.subscription FROM letters l JOIN devices d ON d.id=l.device
    WHERE due<=? ORDER BY due LIMIT 10`).bind(now).all();
  for(const row of results) {
    const today=day*24*hour+(row.minute-480)*60000;
    const eligible=row.subscription && row.last_day!==day && row.due===today && now-row.due<windowMs;
    const next=row.subscription ? today+(today<=now?24*hour:0) : null;
    const claim=await db.prepare(`UPDATE letters SET due=?,last_day=?,minute=?
      WHERE device=? AND due=? RETURNING device`)
      .bind(next,eligible?day:row.last_day,row.subscription?row.minute:null,row.device,row.due).first();
    if(!claim || !eligible) continue;
    let status;
    try {status=await send(env,{...row,day},transport);}
    catch {continue;} // Optional letters are never replayed after uncertain delivery.
    if(status===410 || status===404)
      await db.prepare('UPDATE devices SET subscription=NULL WHERE id=? AND subscription=?')
        .bind(row.device,row.subscription).run();
  }
}
