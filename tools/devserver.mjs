// Local development server for the Setups tab: serves this repo at /, and the game's Paks
// folder at /__paks/ with byte ranges, so the page can be tried without the folder picker
// (open http://localhost:8123/lancia-stratos/setups/?devpaks). Never used by the deployed site.
//
//   node tools/devserver.mjs [port] [paks dir]
import { createServer } from 'node:http';
import { createReadStream, readdirSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const PORT = Number(process.argv[2] || 8123);
const PAKS = process.argv[3] || 'C:/Program Files (x86)/Steam/steamapps/common/Assetto Corsa Rally/acr/Content/Paks';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (url === '/__paks/') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(readdirSync(PAKS).map(n => [n, statSync(join(PAKS, n)).size])));
  }
  if (url === '/__save') { // read only: the dev page can list the setups but never writes
    const f = join(process.env.LOCALAPPDATA || '', 'acr/Saved/SaveGames/CarSetupsDataSaveSlot.sav');
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
    return createReadStream(f).pipe(res);
  }
  let file = url.startsWith('/__paks/') ? join(PAKS, url.slice(8)) : join(ROOT, normalize(url));
  try { if (statSync(file).isDirectory()) file = join(file, 'index.html'); } catch { res.writeHead(404); return res.end(); }
  const size = statSync(file).size;
  const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const head = { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
  if (range) {
    const a = Number(range[1]), b = range[2] ? Number(range[2]) : size - 1;
    res.writeHead(206, { ...head, 'content-range': `bytes ${a}-${b}/${size}`, 'content-length': b - a + 1 });
    createReadStream(file, { start: a, end: b }).pipe(res);
  } else {
    res.writeHead(200, { ...head, 'content-length': size });
    createReadStream(file).pipe(res);
  }
}).listen(PORT, () => console.log(`http://localhost:${PORT}/lancia-stratos/setups/?devpaks`));
