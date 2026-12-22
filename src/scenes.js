// The scenes: what the agent wrote, step by step, the model that came of it, and what the user changed by hand.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as glb from './glb.js';
import * as blender from './blender.js';
import { compile, pose } from './motion.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), DATA = path.join(process.env.KILN_DATA || path.join(ROOT, 'data'), 'scenes'), SCULTA = path.join(ROOT, 'node_modules/sculta-3d/bin/sculta.mjs');
export const events = new EventEmitter(); events.setMaxListeners(0);
export class Wrong extends Error { constructor(message, code = 400) { super(message); this.code = code; } }
const UNIT = { m: 1, cm: 0.01, mm: 0.001, um: 1e-6, in: 0.0254, ft: 0.3048 };
const all = new Map(); fs.mkdirSync(DATA, { recursive: true });
for (const id of fs.readdirSync(DATA)) try { const s = JSON.parse(fs.readFileSync(path.join(DATA, id, 'scene.json'), 'utf8')); if (s.status === 'building') s.status = 'paused'; all.set(id, s); } catch {}
const dir = id => path.join(DATA, id), model = id => path.join(dir(id), 'model.glb');
const save = s => { s.changedAt = Date.now(); if (s.id === 'blender') return; fs.mkdirSync(dir(s.id), { recursive: true }); const f = path.join(dir(s.id), 'scene.json'); fs.writeFileSync(`${f}.new`, JSON.stringify(s, null, 1)); fs.renameSync(`${f}.new`, f); };
const tell = (s, what, more = {}) => { events.emit('scene', s.id, { what, ...more }); if (what !== 'edits') events.emit('list'); };

export const get = id => { const s = all.get(id); if (!s) throw new Wrong(`there is no scene "${id}"; GET /api/scenes lists them`, 404); return s; };
export const brief = s => ({ id: s.id, title: s.title, status: s.status, steps: s.steps.length, parts: s.parts.length, changedAt: s.changedAt, createdAt: s.createdAt });
export const list = () => [...all.values()].filter(s => s.id !== 'blender').sort((a, b) => b.changedAt - a.changedAt).map(brief);
/** The scene being worked on right now, for Dispatch's "Show live" button. */
export const live = () => { const s = [...all.values()].filter(s => s.status === 'building' && Date.now() - s.changedAt < 15 * 60e3).sort((a, b) => b.changedAt - a.changedAt)[0]; if (s) return { id: s.id, title: s.title, step: doing.get(s.id) || s.steps.at(-1)?.title || '' };
  pulse(); return Date.now() - stirred < 180e3 ? { id: 'blender', title: 'Blender', step: newest, quiet: true } : null; };
// Dispatch asks every two seconds; now and then that is passed on to Blender, to see whether something moves there. It costs Blender nothing.
let stirred = 0, seen = null, felt = 0, newest = '', there = null; const doing = new Map();
async function pulse() {
  if (Date.now() - felt < 4000 || mirror.watchers) return; felt = Date.now();
  try { const now = await blender.run('import hashlib\nh = hashlib.sha1()\nfor o in bpy.context.scene.objects: h.update(repr((o.name, [round(v, 5) for r in o.matrix_world for v in r], len(o.data.vertices) if o.type == "MESH" else 0, len(o.modifiers))).encode())\nprint(h.hexdigest())\nfor o in bpy.context.scene.objects: print(o.name)', 4000).then(r => { const [hash, ...names] = r.trim().split('\n').map(x => x.trim()); const fresh = there && names.filter(n => !there.has(n)); if (fresh?.length) newest = fresh.at(-1); there = new Set(names); return hash; }); if (seen && now !== seen) stirred = Date.now(); seen = now; } catch { felt = Date.now() + 9000; seen = null; }
}
export const file = id => { get(id); if (id === 'blender') { if (!mirror.glb) throw new Wrong('nothing came from Blender yet', 404); return mirror.glb; } try { return fs.readFileSync(model(id)); } catch { throw new Wrong('this scene has no parts yet', 404); } };

export function create({ title } = {}) {
  const name = String(title || 'Untitled').trim().slice(0, 80), slug = name.toLowerCase().normalize('NFKD').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'scene';
  const s = { id: `${slug}-${crypto.randomBytes(2).toString('hex')}`, title: name, status: 'building', createdAt: Date.now(), changedAt: 0, version: 0, unit: 1, steps: [], parts: [], edits: {}, animation: null };
  all.set(s.id, s); save(s); tell(s, 'new'); return s;
}
export function remove(id) { const s = get(id); if (id === 'blender') throw new Wrong('the Blender view cannot be deleted'); all.delete(id); fs.rmSync(dir(id), { recursive: true, force: true }); tell(s, 'gone'); }

/** Sculta in a process of its own; its answer and what it complained about. */
function sculta(args, input = '', ms = 90000) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [SCULTA, ...args], { windowsHide: true, cwd: os.tmpdir() }); let out = '', err = ''; const t = setTimeout(() => { p.kill(); reject(new Wrong('Sculta took too long; make the step smaller')); }, ms);
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d); p.on('error', e => { clearTimeout(t); reject(e); }); p.on('close', code => { clearTimeout(t); resolve({ code, out, err }); }); p.stdin.on('error', () => {}); p.stdin.end(input);
  });
}
// One change to a scene at a time.
const lines = new Map(); const inLine = (id, f) => { const r = (lines.get(id) || Promise.resolve()).then(f); lines.set(id, r.catch(() => {})); return r; };
const temp = ext => path.join(os.tmpdir(), `kiln-${crypto.randomUUID()}${ext}`);

/** Adds a step, or with `n` writes step n anew. Nothing changes when Sculta refuses the code. */
export const step = (id, { title, code, n }) => inLine(id, async () => {
  const s = get(id); if (id === 'blender') throw new Wrong('build in Blender itself; this view only shows it'); if (!String(code || '').trim()) throw new Wrong('"code" is missing: Sculta-Pipe lines, see GET /help');
  const at = n == null ? s.steps.length : n - 1; if (!Number.isInteger(at) || at < 0 || at > s.steps.length) throw new Wrong(`there is no step ${n}; this scene has ${s.steps.length}`);
  const steps = s.steps.slice(); steps[at] = { title: String(title || s.steps[at]?.title || `Step ${at + 1}`).slice(0, 80), code: String(code).trim(), parts: [] }; return build(s, steps, at);
});
export const drop = (id, n) => inLine(id, async () => { const s = get(id); if (!s.steps[n - 1]) throw new Wrong(`there is no step ${n}`, 404); const steps = s.steps.filter((_, i) => i !== n - 1); if (!steps.length) { fs.rmSync(model(id), { force: true }); const removed = s.parts.map(p => p.name); Object.assign(s, { steps, parts: [], version: s.version + 1 }); save(s); tell(s, 'model', { changed: [], moved: [], removed, step: null }); return { ok: true, removed }; } return build(s, steps, null); });

async function build(s, steps, at) {
  const out = temp('.glb'), text = steps.map(x => x.code).join('\n') + '\n'; s.status = 'building'; s.changedAt = Date.now(); if (at != null) doing.set(s.id, steps[at].title); if (at != null) tell(s, 'firing', { step: at, title: steps[at].title });
  try {
    const r = await sculta(['eval', '--strict', '--scene', '--smooth', '35', '--json', '--out', out, '-'], text); let said = {}; try { said = JSON.parse(r.out); } catch {}
    if (r.code || !fs.existsSync(out)) {
      const before = steps.slice(0, at ?? steps.length).reduce((k, x) => k + x.code.split('\n').length, 0), why = (said.error?.message || said.error || r.err || r.out || `Sculta ended with code ${r.code}`); tell(s, 'refused', { step: at });
      throw new Wrong(`${typeof why === 'string' ? why.trim() : JSON.stringify(why)}${at ? `\n(line numbers count from the start of the scene; this step begins at line ${before + 1})` : ''}`, 422);
    }
    const buf = fs.readFileSync(out), unit = UNIT[/^\s*units\(\s*["'](\w+)["']/m.exec(text)?.[1]] || 1, now = glb.parts(glb.read(buf), unit), was = new Map(s.parts.map(p => [p.name, p]));
    const changed = now.filter(p => was.get(p.name)?.shape !== p.shape).map(p => p.name), moved = now.filter(p => { const w = was.get(p.name); return w && w.shape === p.shape && w.place !== p.place; }).map(p => p.name), names = new Set(now.map(p => p.name)), removed = s.parts.filter(p => !names.has(p.name)).map(p => p.name);
    // A part belongs to the step it first came with.
    const owner = new Map(); s.steps.forEach((x, i) => { const j = steps.indexOf(x); if (j >= 0) x.parts.forEach(p => owner.set(p, j)); }); steps.forEach(x => x.parts = []); const hit = [];
    for (const p of now) { let o = owner.get(p.name); if (o == null) o = at ?? steps.length - 1; else if (at != null && o !== at && (changed.includes(p.name) || moved.includes(p.name))) hit.push(p.name); steps[o].parts.push(p.name); }
    const lost = at === s.steps.length ? removed : []; fs.mkdirSync(dir(s.id), { recursive: true }); fs.copyFileSync(out, model(s.id)); fs.writeFileSync(path.join(dir(s.id), 'model.sculta'), text);
    Object.assign(s, { steps, parts: now, unit, version: s.version + 1 }); for (const k of Object.keys(s.edits)) if (!names.has(k)) delete s.edits[k]; save(s); tell(s, 'model', { changed, moved, removed, step: at });
    const warnings = []; if (hit.length || lost.length) warnings.push(`this step also changed parts of earlier steps: ${[...hit, ...lost].join(', ')}. If that was not meant, two things share a name; give inst(...) its own name="..."`); if (said.boolean_approximate) warnings.push('a boolean is only approximate');
    const info = n => { const p = now.find(p => p.name === n), w = said.parts?.[n]; return { name: n, min: p.min, max: p.max, ...(w && !w.watertight && { watertight: false }) }; };
    return { ok: true, step: at == null ? null : at + 1, changed: changed.slice(0, 40).map(info), moved, removed, parts: now.length, ...(warnings.length && { warnings }) };
  } finally { doing.delete(s.id); fs.rmSync(out, { force: true }); }
}
export function animate(id, body) {
  const s = get(id); if (id === 'blender') throw new Wrong('movement of the Blender scene is made in Blender');
  if (!body.motions?.length) s.animation = null; else {
    const a = { vars: body.vars || {}, motions: body.motions, seconds: Math.min(60, Math.max(0.5, Number(body.seconds) || 8)) }; let c; const empty = [];
    try { c = compile(a); for (const t of [0, 1.37]) { const v = c.at(t); for (const m of c.motions) if (pose(m, v, [0, 0, 0]).p.some(x => !Number.isFinite(x))) throw new Error('a formula gives no number'); } } catch (e) { throw new Wrong(e.message, 422); }
    a.motions.forEach((m, i) => { if (!s.parts.some(p => c.motions[i].parts.some(r => r.test(p.name)))) empty.push([m.parts].flat().join(', ')); }); if (empty.length) throw new Wrong(`no part has the name ${empty.join('; ')}. The parts: ${s.parts.map(p => p.name).join(', ')}`, 422); s.animation = a;
  }
  save(s); tell(s, 'animation'); return { ok: true, moving: s.animation ? s.parts.filter(p => compile(s.animation).find(p.name)).length : 0 };
}
export function done(id) { const s = get(id); if (id !== 'blender') { s.status = 'done'; save(s); tell(s, 'done'); } return { ok: true }; }
const three = (v, lo, hi) => { if (!Array.isArray(v) || v.length !== 3 || !v.every(x => Number.isFinite(x) && x >= lo && x <= hi)) throw new Wrong('three numbers are needed'); return v; };
export function edit(id, body) {
  const s = get(id); if (id === 'blender') throw new Wrong('change it in Blender'); for (const name of [body.part].flat()) {
    if (!s.parts.some(p => p.name === name)) throw new Wrong(`there is no part ${name}`, 404); if (body.reset) delete s.edits[name]; const e = { ...s.edits[name] };
    for (const [k, lo, hi] of [['move', -1e6, 1e6], ['rotate', -1e5, 1e5], ['scale', 1e-4, 1e4], ['color', 0, 1]]) if (body[k] != null) e[k] = three(body[k], lo, hi); for (const k of ['metallic', 'roughness']) if (body[k] != null) e[k] = Math.min(1, Math.max(0, Number(body[k]) || 0)); if (body.hidden != null) e.hidden = !!body.hidden; if (!e.hidden) delete e.hidden; s.edits[name] = e; if (!Object.keys(e).length) delete s.edits[name];
  } save(s); tell(s, 'edits'); return { ok: true, edits: s.edits };
}
/** The finished model, as bytes of the asked kind. A picture comes from Sculta itself and shows what the code makes, without the user's changes. */
export async function out(id, kind, { view = 'quad' } = {}) {
  const s = get(id), whole = animation => glb.finish(file(id), { edits: s.edits, animation, unit: s.unit, seconds: s.animation?.seconds });
  if (kind === 'glb') return whole(s.animation); if (kind === 'stl') return glb.stl(glb.triangles(whole(null), s.unit)); if (kind === 'obj') return glb.obj(glb.triangles(whole(null), s.unit));
  if (kind !== 'png') throw new Wrong('the kinds are glb, stl, obj and png'); if (id === 'blender') throw new Wrong('take a screenshot with your Blender tools'); if (!s.steps.length) throw new Wrong('this scene has no parts yet', 404);
  if (!['quad', 'front', 'back', 'right', 'left', 'top', 'iso'].includes(view)) throw new Wrong('the views are quad, front, back, right, left, top and iso'); const f = temp('.png');
  try { const r = await sculta(['render', '--scene', '--smooth', '35', '--size', '1024', '--view', view, '--out', f, '-'], s.steps.map(x => x.code).join('\n') + '\n'); if (r.code || !fs.existsSync(f)) throw new Wrong(r.err.trim() || 'Sculta could not draw that', 422); return fs.readFileSync(f); } finally { fs.rmSync(f, { force: true }); }
}
export async function toBlender(id) { const s = get(id), f = temp('.glb'); fs.writeFileSync(f, await out(id, 'glb')); try { await blender.bring(f); } finally { fs.rmSync(f, { force: true }); } return { ok: true, title: s.title }; }

// Blender is only asked while someone looks at it.
const mirror = { glb: null, watchers: 0, busy: false }; all.set('blender', { id: 'blender', title: 'Blender', status: 'offline', createdAt: 0, changedAt: 0, version: 0, unit: 1, steps: [], parts: [], edits: {}, animation: null, installed: blender.installed(), addon: blender.addon() });
async function peek() {
  if (mirror.busy || !mirror.watchers) return; mirror.busy = true; const s = all.get('blender'); let wait = 700;
  try {
    const r = await blender.look(), was = s.status; s.status = 'live'; s.note = r.skipped.length ? `${r.skipped.length} objects are too large to show here` : ''; s.title = r.file ? `Blender · ${r.file}` : 'Blender';
    if (r.changed || !mirror.glb) { mirror.glb = r.glb(); const now = glb.parts(glb.read(mirror.glb)), old = new Map(s.parts.map(p => [p.name, p])), names = new Set(now.map(p => p.name)); const changed = now.filter(p => old.get(p.name)?.shape !== p.shape).map(p => p.name), moved = now.filter(p => old.get(p.name)?.shape === p.shape && old.get(p.name).place !== p.place).map(p => p.name), removed = s.parts.filter(p => !names.has(p.name)).map(p => p.name); s.parts = now; s.version++; s.changedAt = Date.now(); tell(s, 'model', { changed, moved, removed, step: null }); } else if (was !== 'live') tell(s, 'status');
  } catch (e) { wait = 2500; const st = e.offline ? 'offline' : 'busy'; if (e.offline) { const a = blender.installed(), b = blender.addon(); if (a !== s.installed || b !== s.addon) { s.installed = a; s.addon = b; s.status = ''; } } if (s.status !== st) { s.status = st; s.note = e.message; tell(s, 'status'); } }
  mirror.busy = false; if (mirror.watchers) setTimeout(peek, wait);
}
export function watch(id) { if (id !== 'blender') return () => {}; mirror.watchers++; peek(); return () => { mirror.watchers--; }; }
