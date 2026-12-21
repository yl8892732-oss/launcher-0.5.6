// Local-only test fixture, NOT a deployment server or a Cloudflare emulator.
// Reproduces documented HTML redirects and non-public configuration files.
import { createServer } from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
const root = new URL('../../pwa/dist/', import.meta.url);
const files = new Map();
async function collect(directory, prefix = '') {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = prefix + entry.name;
    const url = new URL(name, root);
    if (entry.isDirectory()) await collect(url, name + '/');
    else if (entry.isFile() && !['_headers', '_redirects', '_routes.json'].includes(name)) files.set('/' + name, url);
  }
}
await collect(root);
let redirects = 0;
const requests = [];
const types = { html: 'text/html; charset=utf-8', js: 'application/javascript', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json' };
createServer(async (request, response) => {
  try {
    const path = new URL(request.url, 'http://127.0.0.1:4174').pathname;
    if (path === '/__test_stats') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ redirects, requests })); return; }
    requests.push(path);
    if (path === '/index.html') { redirects++; response.writeHead(301, { Location: '/' }); response.end(); return; }
    if (path === '/_headers') { response.writeHead(404); response.end(); return; }
    const asset = files.get(path) ?? files.get('/index.html');
    response.setHeader('Content-Type', types[asset.pathname.split('.').at(-1)] ?? 'application/octet-stream');
    response.setHeader('Cache-Control', 'no-cache');
    response.end(await readFile(asset));
  } catch (error) { response.writeHead(500); response.end(String(error)); }
}).listen(4174, '127.0.0.1', () => console.log('Temporary Pages redirect test fixture: http://127.0.0.1:4174/'));
