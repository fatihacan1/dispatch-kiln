// The studio: a page nobody looks at. It gets work from the server: run a three.js step (in the sandboxed frame), or take a picture.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Room, VIEWS, settle } from '../room.js';
import { tint } from '../tint.js';

const query = new URLSearchParams(location.search), kind = query.get('kind') === 'page' ? 'page' : 'own', key = query.get('key') || '', me = crypto.randomUUID(), frame = document.querySelector('iframe'), waiting = new Map();
const get = async (u, how = 'arrayBuffer') => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r[how](); };
const answer = (id, info, bytes) => { const j = new TextEncoder().encode(JSON.stringify(info)), h = new Uint8Array(4); new DataView(h.buffer).setUint32(0, j.length, true); return fetch(`/api/studio/answer?id=${id}&key=${key}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: new Blob(bytes ? [h, j, bytes] : [h, j]) }); };

const ready = (async () => { const [source, plain, bold] = await Promise.all([get('/worker.js', 'text'), get('/fonts/geist-400.ttf'), get('/fonts/geist-500.ttf')]); await new Promise(ok => { addEventListener('message', e => { if (e.source === frame.contentWindow && e.data?.ready) ok(); }); const go = () => frame.contentWindow.postMessage({ source, fonts: { plain, bold } }, '*'); frame.addEventListener('load', go); frame.src = '/sandbox.html'; }); })();
addEventListener('message', e => { if (e.source !== frame.contentWindow || !e.data?.id) return; const m = e.data; if (m.phase) return; const f = waiting.get(m.id); waiting.delete(m.id); f?.(m); });

let room = null, taking = Promise.resolve();
const loader = new GLTFLoader();
/** One picture, or a sheet of several: the model as the page shows it. */
async function look({ views, width, height, labels }, glb) {
  if (!room) { room = new Room(document.querySelector('canvas'), { keep: true }); room.canvas.addEventListener('webglcontextlost', () => { room = null; }); } await document.fonts.load('13px Geist').catch(() => {});
  const g = (await loader.parseAsync(glb, '')).scene; settle(g, room.gl); room.world.add(g); g.updateMatrixWorld(true);
  try {
    const box = new THREE.Box3().setFromObject(g, true), at = box.getCenter(new THREE.Vector3()), r = Math.max(1e-4, box.getSize(new THREE.Vector3()).length() / 2), cols = views.length > 1 ? 2 : 1, rows = Math.ceil(views.length / cols), W = Math.floor(width / cols), H = Math.floor(height / rows), sheet = new OffscreenCanvas(W * cols, H * rows), c = sheet.getContext('2d'), near = new Set(views.flatMap(v => v.only || [])), box1 = new THREE.Box3(); if (near.size) g.traverse(o => { if (near.has(o.name)) box1.union(new THREE.Box3().setFromObject(o, true)); });
    room.size(W, H, 1); room.fit(at, r, box.min.y); let dark = null;
    views.forEach((v, i) => {
      const [turn, tilt] = v.turn != null ? [v.turn, v.tilt ?? 0.2] : VIEWS[v.view] || VIEWS.hero; room.frame(v.only && !box1.isEmpty() ? box1.clone().expandByScalar(r * 0.004) : box, turn, tilt, v.zoom || 1);
      room.render(); room.render(); c.drawImage(room.canvas, (i % cols) * W, Math.floor(i / cols) * H); if (labels) { c.font = '13px Geist, sans-serif'; c.fillStyle = 'rgba(255,255,255,.6)'; c.fillText(v.label || v.view, (i % cols) * W + 14, Math.floor(i / cols) * H + 24); }
      if (!i) dark = shade(W, H);
    }); return { bytes: await sheet.convertToBlob({ type: 'image/png' }), dark };
  } finally { room?.world.remove(g); g.traverse(m => { if (m.isMesh) { m.geometry.dispose(); for (const v of Object.values(m.material)) if (v?.isTexture) { v.source.data?.close?.(); v.dispose(); } m.material.dispose(); } }); }
}
/** How much of the model is nearly black in the picture just drawn. */
function shade(W, H) {
  const w = 160, h = Math.round(160 * H / W), a = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true }); a.drawImage(room.canvas, 0, 0, w, h); const lit = a.getImageData(0, 0, w, h).data; const off = [room.backdrop, room.floor, room.tiles], m = new THREE.MeshBasicMaterial({ color: '#fff' }), t = room.gl.toneMapping; off.forEach(o => { o.visible = false; }); room.world.overrideMaterial = m; room.gl.toneMapping = THREE.NoToneMapping; room.render(true); a.drawImage(room.canvas, 0, 0, w, h); const mask = a.getImageData(0, 0, w, h).data; off.forEach(o => { o.visible = true; }); room.world.overrideMaterial = null; room.gl.toneMapping = t; m.dispose();
  let n = 0, black = 0, sum = 0; for (let i = 0; i < mask.length; i += 4) { if (mask[i] < 200) continue; const l = (lit[i] * 0.2126 + lit[i + 1] * 0.7152 + lit[i + 2] * 0.0722) / 255; n++; sum += l; if (l < 0.07) black++; } return { black: n ? +(black / n).toFixed(3) : 0, light: n ? +(sum / n).toFixed(3) : 0 };
}

window.look = look;
async function work(j) {
  try {
    const input = j.input ? await get(`/api/studio/input?id=${j.id}&key=${key}`) : null;
    if (j.type === 'step') { await ready; const m = await new Promise(ok => { waiting.set(j.id, ok); frame.contentWindow.postMessage({ id: j.id, job: { ...j.job, parts: input } }, '*', input ? [input] : []); }); return await answer(j.id, m.ok ? { ok: true, info: m.info } : { error: String(m.error), line: m.line, kind: m.kind }, m.ok ? new Uint8Array(m.glb) : null); }
    if (j.type === 'look') { const r = await (taking = taking.catch(() => {}).then(() => look(j.job, input))); return await answer(j.id, { ok: true, info: { dark: r.dark } }, r.bytes); }
    if (j.type === 'tint') { const i = await createImageBitmap(new Blob([input]), { colorSpaceConversion: 'none' }); return await answer(j.id, { ok: true }, await tint(i, j.job.from, j.job.to).convertToBlob({ type: 'image/jpeg', quality: 0.85 })); }
    throw new Error('unknown work');
  } catch (e) { console.error(e); await answer(j.id, { error: e?.message || String(e), fault: true }).catch(() => {}); }
}
const stream = new EventSource(`/api/studio/work?kind=${kind}&me=${me}&key=${key}`); stream.addEventListener('work', e => work(JSON.parse(e.data))); stream.addEventListener('stop', e => { const { id } = JSON.parse(e.data); waiting.delete(id); frame.contentWindow.postMessage({ stop: id }, '*'); });
