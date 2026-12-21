import {bearerSecret,secretHash} from './protocol.ts';

const name='__Host-launcher-key';
const life=30*86400;
const utf8=new TextEncoder();
const encode=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const decode=text=>Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));

export const personalKey=auth=>auth?.match(/^Bearer (sk-[A-Za-z0-9_-]{16,200})$/)?.[1];
export const available=env=>env.AGENT_PROVIDER==='mock' && /^[a-f0-9]{64}$/.test(env.LAUNCHER_COOKIE_KEY||'');
function wrappingKey(env){
  const bytes=Uint8Array.from(env.LAUNCHER_COOKIE_KEY.match(/../g),v=>parseInt(v,16));
  return crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt']);
}
const algorithm=(iv,device,origin)=>({name:'AES-GCM',iv,additionalData:utf8.encode('launcher-v1|'+origin+'|'+device)});
export async function unlock(request,env,device){
  if(!available(env))return;
  const item=request.headers.get('Cookie')?.split(/; */).find(x=>x.startsWith(name+'='));
  if(!item||item.length>600)return;
  try{
    const bytes=decode(item.slice(name.length+1));
    const plain=await crypto.subtle.decrypt(algorithm(bytes.slice(0,12),device,new URL(request.url).origin),
      await wrappingKey(env),bytes.slice(12));
    const [expiry,key]=JSON.parse(new TextDecoder().decode(plain));
    if(expiry>Date.now())return {expiry,key};
  }catch{ /* Invalid, expired or bound to another browser. */ }
}
export async function credential(request,env,url,reply){
  if(request.method!=='POST'||request.headers.get('Origin')!==url.origin)return reply({error:'forbidden'},403);
  const device=await secretHash(bearerSecret(request.headers.get('X-Agent-Device')));
  const action=url.pathname.slice('/api/agent/key/'.length);
  function cookie(value,seconds,expiry){
    const result=reply({saved:!!value,expiry});
    result.headers.set('Set-Cookie',name+'='+value+'; Path=/; Max-Age='+seconds+'; Secure; HttpOnly; SameSite=Strict');
    return result;
  }
  if(action==='delete')return cookie('',0);
  if(action==='status'){
    const data=await unlock(request,env,device);
    return reply({available:available(env),saved:!!data,expiry:data?.expiry});
  }
  if(action!=='save')return reply({error:'unknown_route'},404);
  if(!available(env))return reply({error:'disabled'},503);
  const key=personalKey(request.headers.get('Authorization'));
  if(!key)return reply({error:'provider_key'},401);
  const expiry=Date.now()+life*1000;
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt(algorithm(iv,device,url.origin),await wrappingKey(env),utf8.encode(JSON.stringify([expiry,key])));
  return cookie(encode(new Uint8Array([...iv,...new Uint8Array(cipher)])),life,expiry);
}
