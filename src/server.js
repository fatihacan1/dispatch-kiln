// Kiln: local service on 127.0.0.1:3290. The page shows models while they are made; /api is for agents and the page.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as scenes from './scenes.js';
import * as blender from './blender.js';
import { HELP, SPEC } from './help.js';

const PORT = Number(process.env.KILN_PORT || 3290), ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), PUBLIC = path.join(ROOT, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.glb': 'model/gltf-binary', '.stl': 'model/stl', '.obj': 'text/plain', '.3mf': 'model/3mf', '.usdz': 'model/vnd.usdz+zip', '.png': 'image/png' };
const send = (res, code, body, type = 'application/json; charset=utf-8', more = {}) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...more }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const body = req => new Promise((resolve, reject) => { const b = []; let n = 0; req.on('data', d => { n += d.length; if (n > 2e6) { reject(new scenes.Wrong('too long', 413)); req.destroy(); } else b.push(d); }); req.on('end', () => { try { resolve(n ? JSON.parse(Buffer.concat(b).toString('utf8')) : {}); } catch { reject(new scenes.Wrong('the body is not valid JSON')); } }); });
const view = s => ({ ...scenes.brief(s), version: s.version, unit: s.unit, note: s.note || '', installed: s.installed, addon: s.addon, steps: s.steps, parts: s.parts, edits: s.edits, animation: s.animation });
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`]);

function events(req, res, id) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' }); const say = (name, v) => res.write(`event: ${name}\ndata: ${JSON.stringify(v)}\n\n`); say('hello', {});
  const one = (s, v) => { if (s === id) say('scene', v); else if (v.what === 'new' || v.what === 'gone') say('other', { id: s, ...v }); }, list = () => say('list', scenes.list()); scenes.events.on('scene', one); scenes.events.on('list', list);
  const off = id ? scenes.watch(id) : () => {}, beat = setInterval(() => res.write(': \n\n'), 20000); req.on('close', () => { clearInterval(beat); off(); scenes.events.off('scene', one); scenes.events.off('list', list); });
}
async function api(req, res, u) {
  const [, , kind, id, what] = u.pathname.split('/').map(decodeURIComponent), post = req.method === 'POST', b = post ? await body(req) : {};
  if (kind === 'events') return events(req, res, u.searchParams.get('scene') || '');
  if (kind === 'spec') return send(res, 200, await SPEC(id), 'text/plain; charset=utf-8');
  if (kind === 'blender' && id === 'addon' && post) { try { return send(res, 200, await blender.addAddon()); } catch (e) { throw new scenes.Wrong(e.message, 502); } }
  if (kind === 'blender' && id === 'start' && post) { try { blender.start(); } catch (e) { throw new scenes.Wrong(e.message, 404); } return send(res, 200, { ok: true }); }
  if (kind !== 'scenes') throw new scenes.Wrong('not found; GET /help', 404);
  if (!id) { if (!post) return send(res, 200, scenes.list()); const s = scenes.create(b); return send(res, 200, { ok: true, id: s.id, page: `http://127.0.0.1:${PORT}/#${s.id}` }); }
  if (!what) { if (req.method === 'DELETE') { scenes.remove(id); return send(res, 200, { ok: true }); } return send(res, 200, view(scenes.get(id))); }
  if (what === 'model.glb') return send(res, 200, scenes.file(id), MIME['.glb']);
  if (what.startsWith('export.')) { const k = what.slice(7), s = scenes.get(id); return send(res, 200, await scenes.out(id, k), MIME[`.${k}`], { 'content-disposition': `attachment; filename="model.${k}"; filename*=UTF-8''${encodeURIComponent(`${s.title}.${k}`)}` }); }
  if (what === 'step' && req.method === 'DELETE') return send(res, 200, await scenes.drop(id, Number(u.searchParams.get('n'))));
  if (!post) throw new scenes.Wrong('not found; GET /help', 404);
  if (what === 'step') return send(res, 200, await scenes.step(id, b)); if (what === 'animate') return send(res, 200, scenes.animate(id, b)); if (what === 'done') return send(res, 200, scenes.done(id)); if (what === 'edit') return send(res, 200, scenes.edit(id, b)); if (what === 'to-blender') return send(res, 200, await scenes.toBlender(id));
  if (what === 'save' || what === 'look') {
    const to = String(b.to || ''); if (!path.isAbsolute(to)) throw new scenes.Wrong('"to" must be a full path, like D:/out/model.glb'); const k = what === 'look' ? 'png' : path.extname(to).slice(1).toLowerCase(); if (what === 'look' && path.extname(to).toLowerCase() !== '.png') throw new scenes.Wrong('"to" must end in .png');
    const data = await scenes.out(id, k, { view: b.view }); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, data); return send(res, 200, { ok: true, file: to, bytes: data.length });
  }
  throw new scenes.Wrong('not found; GET /help', 404);
}
const server = http.createServer(async (req, res) => {
  try {
    // Only this computer, and only pages of its own: another site open in a browser may not reach in.
    if (!HOSTS.has(req.headers.host)) return send(res, 403, { ok: false, error: 'wrong host' }); const from = req.headers.origin; if (from && !HOSTS.has(from.replace(/^https?:\/\//, ''))) return send(res, 403, { ok: false, error: 'wrong origin' });
    const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
    if (u.pathname === '/dispatch.json') return send(res, 200, { name: 'Kiln', page: '/', icon: '/favicon.svg', panel: '/?panel=1', live: scenes.live() });
    if (u.pathname === '/help' || u.pathname === '/api/help') return send(res, 200, HELP(PORT), 'text/plain; charset=utf-8'); if (u.pathname.startsWith('/api/')) return await api(req, res, u);
    const f = path.join(PUBLIC, u.pathname === '/' ? 'index.html' : path.normalize(decodeURIComponent(u.pathname))); if (!f.startsWith(PUBLIC + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return send(res, 404, 'not found', 'text/plain'); send(res, 200, fs.readFileSync(f), MIME[path.extname(f)] || 'application/octet-stream', { 'cache-control': f.endsWith('.ttf') ? 'max-age=604800' : 'no-cache' });
  } catch (e) { if (res.headersSent) return res.end(); if (!(e instanceof scenes.Wrong)) console.error(e); send(res, e.code >= 400 && e.code < 600 ? e.code : 500, { ok: false, error: e.message }); }
});
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is taken; Kiln may already be running.` : e); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => console.log(`Kiln: http://127.0.0.1:${PORT}`));
