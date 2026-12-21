import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join, relative, sep } from 'node:path';
import { renderServiceWorker, isRuntimeAsset, isMemoryAsset } from './sw-template.mjs';
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
async function walk(directory) {
  const output = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await walk(path));
    else if (entry.isFile() && entry.name !== 'sw.js') output.push(path);
  }
  return output;
}
const assetPath = file => relative(dist, file).split(sep).join('/');
const built=await walk(dist);
if(built.some(path=>/modelRuntime|wllama|\.gguf$/i.test(assetPath(path)))) throw Error('Unexpected model runtime');
const files = built.filter(file => isRuntimeAsset(assetPath(file))).sort();
const assets = files.map(assetPath);
const hash = createHash('sha256');
for (const file of files) { hash.update(assetPath(file)); hash.update(await readFile(file)); }
hash.update(renderServiceWorker(assets, ''));
const revision = hash.digest('hex').slice(0, 16);
if (!assets.includes('index.html')) throw new Error('Missing built app shell');
await writeFile(join(dist, 'sw.js'), renderServiceWorker(assets, revision));
const core=files.filter(file=>!isMemoryAsset(assetPath(file)));
const bytes=(await Promise.all(core.map(async file=>(await readFile(file)).length))).reduce((a,b)=>a+b,0);
if(bytes>375000) throw Error('Base offline assets exceed 375 KB. Check for bundled optional features.');
console.log(`Offline shell ${revision}: ${core.length} base assets, ${bytes} bytes before compression`);
