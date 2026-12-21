// Packaged Windows shells may assign a temporary directory inaccessible to workerd.
import {mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

if(process.platform==='win32'){
  const tmp=fileURLToPath(new URL('../.cache/tmp/',import.meta.url));
  mkdirSync(tmp,{recursive:true});
  process.env.TEMP=process.env.TMP=tmp;
}
