import './windows-temp.mjs';
import {probe} from './test-agent.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { Miniflare,convertV4MiniflareOptions } from 'miniflare';
import ece from 'http_ece';
import { createECDH } from 'node:crypto';
import { extname } from 'node:path';
const browser=process.argv.includes('--browser');
const mime={'.wasm':'application/wasm','.txt':'text/plain','.html':'text/html','.js':'application/javascript','.png':'image/png','.css':'text/css','.webmanifest':'application/manifest+json'};
async function assets(request) {
  const path=new URL(request.url).pathname;
  const file=path==='/' ? '/index.html' : path;
  if(!/^\/(assets\/|icons\/)?[\w-]+\.(html|js|css|webmanifest|png|wasm|txt)$/.test(file)) return new Response(null,{status:404});
  // Simulate a new shell revision in the disposable browser only.
  if(file==='/sw.js'&&new URL(request.url).search==='?upgrade'){
    const script=await readFile('../pwa/dist/sw.js','utf8');
    return new Response(script.replace('const CACHE = PREFIX +','const CACHE = PREFIX + "upgrade-" +')+'\nself.skipWaiting();',
      {headers:{'Content-Type':mime['.js']}});
  }
  return new Response(await readFile('../pwa/dist'+file),{headers:{'Content-Type':mime[extname(file)]}});
}
const encode=data=>Buffer.from(data).toString('base64url');
const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const client=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
const bindings={
  AGENT_PROVIDER:'mock',LAUNCHER_COOKIE_KEY:'ab'.repeat(32),
  VAPID_PUBLIC_KEY:encode(await crypto.subtle.exportKey('raw',pair.publicKey)),
  VAPID_PRIVATE_KEY:(await crypto.subtle.exportKey('jwk',pair.privateKey)).d,
  VAPID_SUBJECT:'mailto:test@example.invalid'
};
const subscription={endpoint:'https://web.push.apple.com/local-only',
  keys:{p256dh:encode(await crypto.subtle.exportKey('raw',client.publicKey)),auth:encode(crypto.getRandomValues(new Uint8Array(16)))}};
const {outputFiles}=await build({entryPoints:['src/index.mjs'],bundle:true,format:'esm',write:false});
const localScript=outputFiles[0].text;
assert.ok(!localScript.includes('env.AI'));
let modelCalls=0;
const sent=[];
let status=201;
const options=convertV4MiniflareOptions({cf:false,modules:true,script:localScript,compatibilityDate:'2026-06-01',
  host:'127.0.0.1',serviceBindings:{ASSETS:assets},d1Databases:['DB'],bindings,outboundService:async request=>{
    if(request.url==='https://api.deepseek.com/chat/completions'){
      modelCalls++;
      assert.equal(request.headers.get('Authorization'),'Bearer sk-local-fixture-123456789');
      const payload=await request.json();
      assert.equal(payload.model,'deepseek-flash');
      assert.ok(!JSON.stringify(payload).includes('sk-local-fixture'));
      const name=payload.tools[0].function.name;
      const user=JSON.parse(payload.messages[1].content);
      const args=name==='propose_tasks'?{items:[{title:'回信',source:'先回信',choice:'first'},{title:'买菜',source:'买菜',choice:'later'}]}:
        name==='get_progress'?{}:user.context&&!user.followups?{status:'clarify',reason:'写第一句有时很难。你是要回给谁呢？',steps:[]}:{status:'draft',reason:'先做一步',steps:[{title:'摘出一条证据',minutes:6}]};
      return Response.json({choices:[{message:{tool_calls:[{type:'function',id:name,function:{name,arguments:JSON.stringify(args)}}]}}]});
    }
    sent.push({url:request.url,headers:request.headers,body:Buffer.from(await request.arrayBuffer())});
    return new Response(null,{status});
  }});
options.logRequests=false;
const mf=new Miniflare(options);
try {
  const db=await mf.getD1Database('DB');
  const schema=await readFile('migrations/0001_reminders.sql','utf8')+await readFile('migrations/0002_letters.sql','utf8')+await readFile('migrations/0003_agent.sql','utf8');
  await db.exec(schema.replace(/\s+/g,' ').replaceAll(';',';\n').trim());
  const origin='https://unit.test';
  const organize=data=>mf.dispatchFetch(origin+'/api/organize',{method:'POST',
    headers:{origin,'Content-Type':'application/json'},body:JSON.stringify(data)});
  assert.equal((await organize({text:'测试',consent:true})).status,410);
  assert.equal(sent.length,0);
  const deviceId=crypto.randomUUID(), id=crypto.randomUUID(), secret=encode(crypto.getRandomValues(new Uint8Array(32)));
  await probe((await mf.ready).origin);
  const planBody={runId:crypto.randomUUID(),taskRef:crypto.randomUUID(),provider:'mock',intent:'plan',revision:0,goal:'写论文',current:{id:'task',done:0},availableMinutes:25};
  const personal=await mf.dispatchFetch(origin+'/api/agent/plan',{method:'POST',headers:{origin,Authorization:'Bearer sk-local-fixture-123456789','X-Agent-Device':'Bearer '+secret,'Content-Type':'application/json'},body:JSON.stringify({...planBody,provider:'deepseek',runId:crypto.randomUUID()})});
  assert.equal(personal.status,200,await personal.text());
  assert.equal(modelCalls,2);
  modelCalls=0;
  const propose=()=>mf.dispatchFetch(origin+'/api/agent/plan',{method:'POST',headers:{origin,Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:JSON.stringify(planBody)});
  const responses=await Promise.all([propose(),propose()]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,429]);
  assert.equal((await responses.find(r=>r.ok).json()).steps.length,3);
  assert.equal(sent.length,0);
  const post=(path,data,key=secret)=>mf.dispatchFetch(origin+'/api/reminders/'+path,{method:'POST',
    headers:{origin,authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(data)});
  const register=()=>post('register',{deviceId,subscription});
  assert.equal((await register()).status,200);
  assert.equal((await post('register',{deviceId,subscription},encode(new Uint8Array(32)))).status,401);
  assert.equal((await post('register',{deviceId,subscription,notes:'x'.repeat(4500)})).status,413);
  const plan=(revision,remindAt,ref=id)=>post('plans/'+deviceId+'/'+ref,{revision,remindAt,action:remindAt===null?'cancel':'schedule'});
  const future=Date.now()+120000;
  assert.equal((await plan(1,future)).status,200);
  assert.equal((await plan(1,future+1)).status,409);
  assert.equal((await plan(2,null)).status,200);
  assert.equal((await plan(1,future)).status,409);
  const worker=await mf.getWorker();
  const tick=async()=>{await worker.scheduled();};
  await tick();
  assert.equal(sent.length,0);
  assert.ok(await db.prepare('SELECT last_completed FROM scheduler_status WHERE id=1').first('last_completed'));
  const due=async()=>db.prepare("UPDATE plans SET due=?,next=? WHERE state='queued'").bind(Date.now()-1000,Date.now()-1000).run();
  const state=async()=>db.prepare('SELECT state FROM plans WHERE id=?').bind(id).first('state');
  await plan(3,future);
  await plan(1,future,crypto.randomUUID());
  await due();
  await Promise.all([tick(),tick()]);
  assert.equal(await state(),'accepted');
  assert.equal(sent.length,2);
  assert.equal(sent[0].url,subscription.endpoint);
  assert.equal(sent[0].headers.get('content-encoding'),'aes128gcm');
  assert.notDeepEqual(sent[0].body,sent[1].body);
  const receiver=createECDH('prime256v1');
  receiver.setPrivateKey(Buffer.from((await crypto.subtle.exportKey('jwk',client.privateKey)).d,'base64url'));
  for(const message of sent) {
    const plaintext=ece.decrypt(message.body,{version:'aes128gcm',privateKey:receiver,
      authSecret:Buffer.from(subscription.keys.auth,'base64url')});
    assert.equal(plaintext.toString(),'有一件事等你处理');
  }
  const auth=sent[0].headers.get('authorization');
  assert.equal(sent[1].headers.get('authorization'),auth);
  const [header,claims,sig]=auth.split(',')[0].slice(8).split('.');
  assert.equal(JSON.parse(Buffer.from(claims,'base64url')).aud,'https://web.push.apple.com');
  assert.ok(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pair.publicKey,
    Buffer.from(sig,'base64url'),Buffer.from(header+'.'+claims)));
  for(const [revision,code,expected] of [[4,429,'queued'],[5,302,'failed'],[6,410,'failed']]){
    status=code;
    await plan(revision,future);
    await due();
    await tick();
    assert.equal(await state(),expected);
  }
  assert.equal(sent.length,5);
  assert.equal((await plan(7,future)).status,410);
  assert.equal((await plan(7,null)).status,200);
  await register();
  status=201;
  const letters='letters/'+deviceId;
  assert.equal((await post(letters,{minute:1},encode(new Uint8Array(32)))).status,401);
  assert.equal((await post(letters,{minute:1440})).status,400);
  assert.equal((await (await post(letters,{})).json()).minute,null);
  const minute=(Math.floor(Date.now()/60000)+480)%1440;
  assert.equal((await post(letters,{minute})).status,200);
  const force=()=>db.prepare('UPDATE letters SET due=?').bind(Math.floor(Date.now()/60000)*60000).run();
  await force();
  await Promise.all([tick(),tick()]);
  assert.equal(sent.length,6);
  const plain=ece.decrypt(sent.at(-1).body,{version:'aes128gcm',privateKey:receiver,
    authSecret:Buffer.from(subscription.keys.auth,'base64url')});
  assert.deepEqual(JSON.parse(plain.toString()),{letter:Math.floor((Date.now()+28800000)/86400000)});
  await post(letters,{minute:null});
  assert.equal((await (await post(letters,{})).json()).minute,null);
  await post(letters,{minute});
  await force(); await tick();
  assert.equal(sent.length,6);
  await post(letters,{minute:null});
  const start=Date.now();
  const testDue=(await (await post(letters,{test:true})).json()).due;
  assert.ok(testDue>=start+60000 && testDue<=Date.now()+60000);
  assert.equal((await post(letters,{test:true})).status,409);
  assert.equal((await (await post(letters,{})).json()).minute,null);
  const real=process.argv.includes('--minute');
  if(!real) {
    const soon=Date.now()+200;
    await db.prepare("UPDATE plans SET due=?,next=? WHERE id='letter-test'").bind(soon,soon).run();
  }
  await Promise.all([tick(),tick()]);
  assert.equal(sent.length,7);
  if(real) {
    assert.ok(Date.now()>=testDue);
    console.log('One-shot local test elapsed ms', Date.now()-start);
  }
  const testPlain=ece.decrypt(sent.at(-1).body,{version:'aes128gcm',privateKey:receiver,
    authSecret:Buffer.from(subscription.keys.auth,'base64url')});
  assert.deepEqual(JSON.parse(testPlain.toString()),{letter:Math.floor((testDue+28800000)/86400000)});
  await tick();
  assert.equal(sent.length,7);
  const resume='resume_'+crypto.randomUUID();
  assert.equal((await plan(1,future,resume)).status,200);
  await due();
  await Promise.all([tick(),tick()]);
  assert.equal(sent.length,8);
  const resumeBody=ece.decrypt(sent.at(-1).body,{version:'aes128gcm',privateKey:receiver,
    authSecret:Buffer.from(subscription.keys.auth,'base64url')});
  assert.deepEqual(JSON.parse(resumeBody.toString()),{resume,revision:1});
  if(browser) {
    process.env.LAUNCHER_PWA_TEST_URL=(await mf.ready).href;
    process.env.LAUNCHER_PUSH_TEST='local';
    await import('../pwa/scripts/browser-check.mjs');
    assert.equal(modelCalls,11);
    assert.ok(!JSON.stringify(await db.prepare('SELECT * FROM agent_runs').all()).includes('sk-local-fixture'));
    const row=await db.prepare("SELECT state,revision FROM plans WHERE device<>? AND id<>'letter-test'").bind(deviceId).first();
    assert.deepEqual(row,{state:'cancelled',revision:2});
    assert.equal(await db.prepare("SELECT state FROM plans WHERE device<>? AND id='letter-test'").bind(deviceId).first('state'),null);
    assert.deepEqual(await db.prepare('SELECT minute,due FROM letters WHERE device<>?').bind(deviceId).first(),{minute:null,due:null});
  }
  console.log('PASS workerd + local D1: registration, isolation, limits, revision, cancel, concurrency, encryption, JWT, 429/302/410. All outbound requests mocked.');
} finally { await mf.dispose(); }
