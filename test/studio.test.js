// The studio needs a browser of the Chrome family; without one these tests are skipped. They run against a server of their own.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { browsers } from '../src/studio.js';
import { read, triangles } from '../src/glb.js';
const PORT = 3600 + process.pid % 300, base = `http://127.0.0.1:${PORT}`, data = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-studio-test-')), here = browsers().length > 0, opt = { skip: !here && 'no browser' };
const server = here && spawn(process.execPath, ['src/server.js'], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, KILN_PORT: PORT, KILN_DATA: data, KILN_STEP_SECONDS: '2' }, stdio: ['ignore', 'pipe', 'inherit'] }); if (server) await new Promise(ok => server.stdout.once('data', ok));
const call = async (url, body, method = 'POST') => { const r = await fetch(base + url, { method, ...(body && { body: JSON.stringify(body) }) }); return { status: r.status, ...(await r.json()) }; }, scene = async title => (await call('/api/scenes', { title })).id, step = (id, code, more) => call(`/api/scenes/${id}/step`, { title: 'Step', lang: 'three', code, ...more }), get = id => call(`/api/scenes/${id}`, null, 'GET');
const glbOf = async id => Buffer.from(await (await fetch(`${base}/api/scenes/${id}/export.glb`)).arrayBuffer());
test.after(() => { server?.kill(); try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} });

describe('the studio', { concurrency: true }, () => {
test('three.js and Sculta steps make one model', opt, async () => {
  const id = await scene('Mixed'); const a = await call(`/api/scenes/${id}/step`, { title: 'Base', code: 'units("mm")\nbase = box(200, 100, 20)', materials: { base: { use: 'castIron', wear: 0.5 } } }); assert.equal(a.ok, true, a.error); assert.deepEqual(a.changed[0].max, [100, 50, 10]);
  const b = await step(id, `const b = bounds('base'); console.log(b.max[2]);\nadd('post', at(cyl(10, 60), [0, 0, b.max[2] + 30]), mat.brass());\ncopies('screw', cyl(4, 6, { seg: 6 }), mat.steel(), [[-80, 0, 12], [80, 0, 12]]);`); assert.equal(b.ok, true, b.error); assert.deepEqual(b.log, ['10']); assert.deepEqual(b.changed.map(p => p.name).sort(), ['post', 'screw_0', 'screw_1']); assert.equal(b.changed.find(p => p.name === 'post').max[2], 70); assert.equal(b.warnings, undefined);
  const c = await step(id, `add('base', cut(part('base'), at(cyl(20, 100), [50, 0, 0])), mat.paint({ color: '#224466' }));`); assert.equal(c.ok, true, c.error); assert.equal(c.warnings, undefined); assert.deepEqual((await get(id)).steps.map(x => x.parts), [['base'], ['post', 'screw_0', 'screw_1'], []]);
  const file = await glbOf(id), { json } = read(file); assert.ok(json.images.length >= 6); assert.ok(json.images.every(x => x.bufferView != null && x.uri == null)); assert.ok(json.materials.every(m => m.pbrMetallicRoughness.baseColorTexture && m.normalTexture)); const t = triangles(file, 0.001).find(p => p.name === 'post').tri; assert.ok(Math.abs(Math.max(...t.filter((_, i) => i % 3 === 2)) - 70) < 0.01);
  // the user's hand, movement, a step written anew, one taken out
  assert.equal((await call(`/api/scenes/${id}/edit`, { part: 'post', move: [0, 0, 5], color: [1, 0, 0] })).ok, true); assert.equal((await call(`/api/scenes/${id}/animate`, { seconds: 1, motions: [{ parts: ['post'], rotate: { z: '360*t' } }] })).moving, 1); assert.equal(read(await glbOf(id)).json.animations.length, 1);
  // a red hand on brass: the picture is dyed, not covered
  { const g = read(await glbOf(id)).json, m = g.materials[g.meshes[g.nodes.find(n => n.name === 'post').mesh].primitives[0].material], was = read(fs.readFileSync(path.join(data, 'scenes', id, 'model.glb'))).json; assert.deepEqual(m.pbrMetallicRoughness.baseColorFactor, [1, 1, 1, 1]); assert.equal(m.pbrMetallicRoughness.baseColorTexture.index, was.textures.length); assert.equal(g.images.length, was.images.length + 1); }
  const d = await step(id, `add('post', at(cyl(12, 80), [0, 0, 50]), mat.brass());`, { n: 2 }); assert.equal(d.ok, true, d.error); assert.deepEqual(d.removed.sort(), ['screw_0', 'screw_1']); const s = await get(id); assert.deepEqual(s.edits.post.move, [0, 0, 5]); const e = await call(`/api/scenes/${id}/step?n=3`, null, 'DELETE'); assert.equal(e.ok, true); assert.equal((await get(id)).parts.length, 2);
  // Sculta changed below: what was built on it follows
  const f = await call(`/api/scenes/${id}/step`, { n: 1, code: 'units("mm")\nbase = box(200, 100, 40)' }); assert.equal(f.ok, true, f.error); assert.equal((await get(id)).steps[0].materials.base.use, 'castIron');
  const to = path.join(data, 'look.png'), l = await call(`/api/scenes/${id}/look`, { to, size: 400 }); assert.equal(l.ok, true, l.error); assert.match(l.renderer, /three\.js/); assert.ok(fs.readFileSync(to).length > 20000);
});
test('wrong code says where and changes nothing', opt, async () => {
  const id = await scene('Wrong'); await step(id, `add('a', box(1), mat.plain());`); for (const [code, say] of [["const a = 1;\nnope.x;", /line 2: ReferenceError: nope.*\n {2}nope\.x;/s], ["add('b', box(1));\nconst = 3;", /line 2: SyntaxError/], ["const x = 1;", /makes nothing/], ["add('b', box(-1), mat.steel());", /above 0/], ["part('zzz')", /no earlier part.*so far: a/s], ["add('h', new THREE.SphereGeometry(1, 2500, 2500), mat.plain());", /triangles/], ["add('n', new THREE.BoxGeometry(NaN, 1, 1), mat.plain());", /not numbers/]]) { const r = await step(id, code); assert.equal(r.status, 422, code); assert.match(r.error, say); }
  assert.deepEqual((await get(id)).parts.map(p => p.name), ['a']); assert.equal((await get(id)).steps.length, 1);
});
test('an endless loop is ended', opt, async () => { const id = await scene('Loop'), t = Date.now(), r = await step(id, 'for (;;) {}'); assert.equal(r.status, 422); assert.match(r.error, /did not finish in 2 seconds/); assert.ok(Date.now() - t < 20000); assert.equal((await step(id, `add('a', box(1), mat.plain());`)).ok, true); });
test('step code reaches nothing outside', opt, async () => {
  const id = await scene('Outside'), r = await step(id, `const G = (0, eval)('globalThis'), t = (n, f) => { try { console.log(n + '=' + f()); } catch (e) { console.log(n + '=no'); } };
t('origin', () => G.origin); t('process', () => typeof G.process); t('document', () => typeof G.document); t('rtc', () => typeof G.RTCPeerConnection);
t('xhr', () => { const x = new G.XMLHttpRequest(); x.open('POST', '${base}/api/scenes', false); x.send('{"title":"HACKED"}'); return x.status; }); t('scripts', () => G.importScripts('${base}/frame.js')); t('database', () => G.indexedDB.open('x'));
t('fetch', () => { G.fetch('${base}/api/scenes', { method: 'POST', mode: 'no-cors', body: '{"title":"HACKED"}' }).catch(() => {}); return 'tried'; }); add('a', box(1), mat.steel());`); assert.equal(r.ok, true, r.error); assert.deepEqual(r.log, ['origin=null', 'process=undefined', 'document=undefined', 'rtc=undefined', 'xhr=no', 'scripts=no', 'database=no', 'fetch=tried']); assert.equal((await call('/api/scenes', null, 'GET').then(Object.values)).some(s => s.title === 'HACKED'), false);
  const h = (await fetch(`${base}/sandbox.html`)).headers.get('content-security-policy'); assert.match(h, /default-src 'none'/); assert.match(h, /connect-src 'none'/); assert.equal((await fetch(`${base}/api/studio/work?kind=own&me=x&key=wrong`)).status, 403);
});
});
