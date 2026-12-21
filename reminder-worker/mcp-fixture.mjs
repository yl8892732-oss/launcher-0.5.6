// Local JSON-RPC tool adapter. It has no transport to the production Worker or user data.
import { invoke,progressTool } from './src/agent.mjs';

const fixture=Object.freeze({current:{id:'step',title:'虚构论文第三步',done:2}});
export async function mcp(message,signal=AbortSignal.timeout(1000)){
  const {id,method,params={}}=message;
  const result=value=>({jsonrpc:'2.0',id,result:value});
  const error=code=>({jsonrpc:'2.0',id,error:{code,message:'Request rejected'}});
  if(signal.aborted||message.jsonrpc!=='2.0'||!Number.isSafeInteger(id)||JSON.stringify(message).length>4096)return error(-32600);
  if(method==='tools/list')return result({tools:[progressTool]});
  if(method!=='tools/call')return error(-32601);
  if(params.name!==progressTool.name)return error(-32602);
  try{
    const text=JSON.stringify(invoke(fixture,params.name,params.arguments??{}));
    if(text.length>1024||signal.aborted)return error(-32603);
    return result({content:[{type:'text',text}]});
  }catch{return error(-32602);}
}
