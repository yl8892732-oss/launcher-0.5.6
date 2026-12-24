import {pushDevice} from './storage';
let token='';
export type Mode='temporary'|'saved'|'mock';
export const mode=():Mode=>token?'temporary':'mock';
export async function credential(action:'status'|'save'|'delete',value=''){
  const device=await pushDevice(action==='save','agent');
  if(!device&&action==='status')return {saved:false};
  if(!device)throw Error('找不到本机凭据');
  const response=await fetch('/api/agent/key/'+action,{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(10000),headers:{'X-Agent-Device':'Bearer '+device.secret,
    ...(action==='save'?{Authorization:'Bearer '+value}:{})}});
  if(!response.ok)throw Error('无法确认密钥状态，请联网重试。');
  return await response.json() as {saved:boolean;expiry?:number;available?:boolean};
}
export async function currentMode():Promise<Mode>{
  if(token)return 'temporary';
  return (await credential('status')).saved?'saved':'mock';
}
export function validateKey(value:string){
  if(!/^sk-[A-Za-z0-9_-]{16,200}$/.test(value))throw Error('请只粘贴 sk- 开头的 DeepSeek API Key。');
}
export function selectKey(value:string){
  if(value)validateKey(value);
  token=value;
}
window.addEventListener('pagehide',()=>{token='';});
export async function submit(payload:object,secret:string,signal:AbortSignal,mode:Mode){
  if(mode==='temporary'&&!token)throw Error('临时密钥已清除，请重新设置。');
  const response=await fetch('/api/agent/plan',{method:'POST',credentials:mode==='saved'?'same-origin':'omit',cache:'no-store',redirect:'error',signal,
    headers:{'Content-Type':'application/json',...(mode==='saved'?{'X-Agent-Key':'saved'}:{Authorization:'Bearer '+(mode==='temporary'?token:secret)}),
      ...(mode!=='mock'?{'X-Agent-Device':'Bearer '+secret,'X-Plan-Mode':'direct'}:{})},body:JSON.stringify(payload)});
  if(!response.ok){
    const messages:Record<string,string>={
      key_expired:'凭据已失效，请打开设置重新启用。',
      sensitive_input:'请先移除任务内容中的密钥。',
      scope_mismatch:'建议与当前步骤的序号不符，已拦截，原计划未变。',
      provider_key:'密钥无效或已停用，请更换 DeepSeek API Key。',
      provider_balance:'DeepSeek 余额不足，请检查账户。',
      provider_denied:'DeepSeek 拒绝访问，请检查账户权限。',
      provider_request:'DeepSeek 不接受当前模型或工具参数。',
      mode_changed:'服务模式已变化，请重新打开规划。',
      cancelled:'请求超时，请稍后再试。',
      invalid_result:'模型返回的工具调用或草稿格式未通过校验。',
      provider_error:'DeepSeek 暂不可用或已限流，请稍后再试。',
      busy_or_limit:'已有规划在进行或次数已达上限，请稍后再试。'
    };
    const code=(await response.json().catch(()=>({}))).error;
    throw Error(messages[code]||'规划暂不可用，原计划已保留。');
  }
  return response.json();
}
