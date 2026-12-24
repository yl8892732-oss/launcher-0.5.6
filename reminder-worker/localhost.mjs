import {mkdir, readFile, writeFile, readdir} from 'node:fs/promises';
import {randomBytes, webcrypto} from 'node:crypto';
import {extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import './windows-temp.mjs';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';

process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const state='../.local';
await mkdir(state,{recursive:true,mode:0o700});
const file=state+'/device.json';
async function device(){
  try{return JSON.parse(await readFile(file,'utf8'));}
  catch(error){if(error.code!=='ENOENT')throw error;}
  const {subtle}=webcrypto;
  const pair=await subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  const keys={
    VAPID_PUBLIC_KEY:Buffer.from(await subtle.exportKey('raw',pair.publicKey)).toString('base64url'),
    VAPID_PRIVATE_KEY:(await subtle.exportKey('jwk',pair.privateKey)).d,
    LAUNCHER_COOKIE_KEY:randomBytes(32).toString('hex')
  };
  await writeFile(file,JSON.stringify(keys),{flag:'wx',mode:0o600});
  return keys;
}
const mime={'.wasm':'application/wasm','.txt':'text/plain','.html':'text/html','.js':'application/javascript','.png':'image/png','.css':'text/css','.webmanifest':'application/manifest+json'};
async function assets(request){
  const path=new URL(request.url).pathname;
  const name=path==='/'?'/index.html':path;
  if(!['GET','HEAD'].includes(request.method)||!/^\/(assets\/|icons\/)?[\w-]+\.(html|js|css|webmanifest|png|wasm|txt)$/.test(name))
    return new Response(null,{status:404});
  try{
    const body=await readFile('../pwa/dist'+name);
    return new Response(request.method==='HEAD'?null:body,{headers:{
      'Content-Type':mime[extname(name)],'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff',
      'Content-Security-Policy':"frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
      'Referrer-Policy':'same-origin','Permissions-Policy':'camera=(), microphone=(self), geolocation=()'
    }});
  }catch{return new Response(null,{status:404});}
}
const {outputFiles}=await build({absWorkingDir:process.cwd(),entryPoints:['src/index.mjs'],bundle:true,format:'esm',write:false});
const options=convertV4MiniflareOptions({cf:false,
  modules:true,script:outputFiles[0].text,compatibilityDate:'2026-06-01',
  host:'127.0.0.1',port:8787,serviceBindings:{ASSETS:assets},d1Databases:['DB'],
  bindings:{...await device(),LOCAL_ONLY:'yes',AGENT_PROVIDER:'mock',VAPID_SUBJECT:process.env.VAPID_SUBJECT||'mailto:localhost@example.invalid'}
});
options.logRequests=false;
options.resourcePersistencePath=state+'/d1';
const mf=new Miniflare(options);
try{
  const db=await mf.getD1Database('DB');
  await db.prepare('CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)').run();
  for(const name of (await readdir('migrations')).filter(n=>n.endsWith('.sql')).sort()){
    if(await db.prepare('SELECT 1 FROM local_migrations WHERE name=?').bind(name).first())continue;
    const sql=await readFile('migrations/'+name,'utf8');
    const batch=sql.split(';').map(q=>q.trim()).filter(Boolean).map(q=>db.prepare(q));
    await db.batch([...batch,db.prepare('INSERT INTO local_migrations VALUES (?)').bind(name)]);
  }
  const worker=await mf.getWorker();
  let running=false;
  async function tick(){
    if(running)return;
    running=true;
    try{await worker.scheduled();}catch{console.warn('通知调度失败，将在下一分钟重试');}
    finally{running=false;}
  }
  const timer=setInterval(tick,60000);
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{
    clearInterval(timer);
    await mf.dispose();
  });
  console.log('Launcher 0.5.7  http://localhost:8787/  (Ctrl+C 停止)');
  await tick();
}catch(error){await mf.dispose();throw error;}
