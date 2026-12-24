import init from '@sqlite.org/sqlite-wasm';
import { listTasks,memoryPreferences } from './storage';
import { month,peers,observations,pace,taskContext,defaults,type Sample,type Context,type Recall } from './memory';

let engine:ReturnType<typeof init>|undefined;
async function refresh(id?:string):Promise<Recall>{
  const sqlite=await (engine??=init());
  const pool=await sqlite.installOpfsSAHPoolVfs({directory:'.launcher-memory',initialCapacity:4,preserveOnInitFailure:true});
  if(pool.isPaused())await pool.unpauseVfs();
  try{
    const db=new pool.OpfsSAHPoolDb('/memory.sqlite');
    try{
      const prefs=await memoryPreferences()??defaults;
      const tasks=prefs.enabled?await listTasks():[];
      const now=Date.now(),cutoff=Math.max(now-month,prefs.since);
      db.exec('PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS summaries(id TEXT PRIMARY KEY, stamp TEXT, data TEXT); CREATE TABLE IF NOT EXISTS samples(id TEXT, at INTEGER, minutes INTEGER, adjustment INTEGER); CREATE INDEX IF NOT EXISTS byTask ON samples(id);');
      db.transaction(()=>{
        const old=new Map(db.selectObjects('SELECT id,stamp FROM summaries').map(r=>[r.id,r.stamp]));
        db.exec('DELETE FROM samples WHERE at<=?', {bind:[cutoff]});
        for(const task of tasks){
          if((!task.progress&&!task.plan?.length)||task.updatedAt<=prefs.since)continue;
          const stamp=JSON.stringify([2,task.updatedAt,task.revision,task.progress?.mode,prefs.since]);
          const same=old.get(task.id)===stamp;
          old.delete(task.id);
          if(same)continue;
          db.exec('INSERT OR REPLACE INTO summaries VALUES (?,?,?)',{bind:[task.id,stamp,JSON.stringify(taskContext(task))]});
          db.exec('DELETE FROM samples WHERE id=?',{bind:[task.id]});
          for(const row of observations(task,cutoff))
            db.exec('INSERT INTO samples VALUES (?,?,?,?)',{bind:[task.id,row.at,row.minutes,row.adjustment]});
        }
        for(const key of old.keys()){
          db.exec('DELETE FROM summaries WHERE id=?',{bind:[key]});
          db.exec('DELETE FROM samples WHERE id=?',{bind:[key]});
        }
      });
      const data=id && db.selectValue('SELECT data FROM summaries WHERE id=?',[id]);
      const ids=new Set(peers(tasks,id).map(t=>t.id));
      const samples=db.selectObjects('SELECT id,at,minutes,adjustment FROM samples').filter(r=>ids.has(String(r.id))) as unknown as Sample[];
      return {pace:pace(samples,prefs,now),context:data?JSON.parse(String(data)) as Context:undefined};
    } finally {db.close();}
  } finally {pool.pauseVfs();}
}
let queue=Promise.resolve();
self.onmessage=({data:{key,id}})=>{
  queue=queue.then(async()=>{
    try{
      const result=await navigator.locks.request('launcher-memory',()=>refresh(id));
      self.postMessage({key,result});
    }catch{
      self.postMessage({key});
    }
  });
};
