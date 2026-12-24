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
import * as studio from './studio.js';
import * as check from './check.js';
import { compile, glob, pose, stand } from './motion.js';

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

/** Adds a step, or with `n` writes step n anew. Nothing changes when the code is refused. */
export const step = (id, { title, code, n, lang, materials }) => inLine(id, async () => {
  const s = get(id); if (id === 'blender') throw new Wrong('build in Blender itself; this view only shows it'); if (!String(code || '').trim()) throw new Wrong('"code" is missing: three.js with "lang":"three", or Sculta-Pipe lines; see GET /help');
  const at = n == null ? s.steps.length : n - 1; if (!Number.isInteger(at) || at < 0 || at > s.steps.length) throw new Wrong(`there is no step ${n}; this scene has ${s.steps.length}`);
  const old = s.steps[at], kind = lang == null ? old?.lang || 'sculta' : String(lang).toLowerCase().replace(/^(threejs|three\.js|js)$/, 'three').replace(/^rust$/, 'sculta'); if (!['sculta', 'three'].includes(kind)) throw new Wrong('"lang" is "three" or "sculta"'); const looks = kind === 'three' ? null : materials === undefined ? old?.materials : materials; if (looks) painting(looks); else if (materials && kind === 'three') throw new Wrong('"materials" belongs to Sculta steps; in a three.js step give the material to add() or use dress()');
  const steps = s.steps.slice(); steps[at] = { title: String(title || old?.title || `Step ${at + 1}`).slice(0, 80), code: String(code).trim(), ...(kind === 'three' && { lang: 'three' }), ...(looks && Object.keys(looks).length && { materials: looks }), parts: [] }; return build(s, steps, at);
});
export const drop = (id, n) => inLine(id, async () => { const s = get(id); if (!s.steps[n - 1]) throw new Wrong(`there is no step ${n}`, 404); const steps = s.steps.filter((_, i) => i !== n - 1); if (!steps.length) { fs.rmSync(model(id), { force: true }); const removed = s.parts.map(p => p.name); Object.assign(s, { steps, parts: [], version: s.version + 1 }); save(s); tidy(s); tell(s, 'model', { changed: [], moved: [], removed, step: null }); return { ok: true, removed }; } return build(s, steps, null); });

const KINDS = 'castIron steel brushedSteel turnedSteel gunmetal blackSteel brass bronze copper gold aluminium chrome galvanized rust paint enamel carPaint plastic rubber wood leather fabric concrete stone marble ceramic glass frostedGlass lamp plain'.split(' ');
/** `{"door*": {"use":"castIron","wear":0.5}}` as code for the studio: values only, nothing of it is run. */
function painting(looks) {
  if (typeof looks !== 'object' || Array.isArray(looks)) throw new Wrong('"materials" is {"part*": {"use":"castIron", "wear":0.5}}');
  return Object.entries(looks).map(([p, v]) => { const { use, ...more } = typeof v === 'string' ? { use: v } : v || {}; if (!KINDS.includes(use)) throw new Wrong(`there is no material "${use}"; use ${KINDS.join(', ')}`); return `dress(${JSON.stringify(p)}, mat.${use}(${JSON.stringify(more)}));`; }).join('\n');
}
const sha = (...x) => { const h = crypto.createHash('sha1'); x.forEach(v => h.update(typeof v === 'string' ? v : JSON.stringify(v))); return h.digest('hex').slice(0, 20); };
const SECONDS = Math.min(60, Math.max(1, Number(process.env.KILN_STEP_SECONDS) || 20));
const kept = (s, key) => path.join(dir(s.id), 'steps', `${key}.glb`), sees = /\b(part|bounds|dress|has)\s*\(/;
/** Finished pieces that no step needs any more. */
function tidy(s) { const now = new Set(s.steps.flatMap(x => [x.made?.key, x.painted?.key]).filter(Boolean).map(k => `${k}.glb`)); try { for (const f of fs.readdirSync(path.join(dir(s.id), 'steps'))) if (!now.has(f)) fs.rmSync(path.join(dir(s.id), 'steps', f), { force: true }); } catch {} }

/** Runs a piece of three.js code against the model so far, unless its finished GLB is still good. */
async function bench(s, code, was, before, unit) {
  const parts = new Map(before.length ? glb.parts(glb.read(glb.join(before)), unit).map(p => [p.name, p]) : []), saw = used => Object.fromEntries((used || []).map(p => { const r = glob(p); return [p, sha([...parts.values()].filter(x => r.test(x.name)).map(x => [x.name, x.geometry, x.place]))]; }));
  if (was?.code === sha(code) && was.unit === unit && fs.existsSync(kept(s, was.key)) && JSON.stringify(saw(Object.keys(was.saw))) === JSON.stringify(was.saw)) return { made: was, file: fs.readFileSync(kept(s, was.key)), fresh: false };
  let r; try { r = await studio.work('step', { code, unit, seed: 7 + parseInt(sha(code).slice(0, 6), 16), seconds: SECONDS }, before.length && sees.test(code) ? glb.join(before, { bare: true }) : null); } catch (e) { throw new Wrong(e.message, e.none ? 503 : 422); }
  if (r.error) throw Object.assign(new Wrong(r.error, 422), { line: r.line, kind: r.kind }); let file, now; try { file = glb.join([r.bytes]); now = glb.parts(glb.read(file), unit); } catch (e) { throw new Wrong(`the studio's answer could not be read: ${e.message}`, 502); }
  if (!now.length || now.some(p => !/^[A-Za-z][\w-]*$/.test(p.name) && !parts.has(p.name))) throw new Wrong('the parts of this step have no usable names', 422);
  const list = v => (Array.isArray(v) ? v : []).slice(0, 200).map(x => String(x).slice(0, 500)), used = list(r.info?.used), key = sha(file.toString('latin1')); fs.mkdirSync(path.dirname(kept(s, key)), { recursive: true }); fs.writeFileSync(kept(s, key), file);
  return { made: { key, code: sha(code), unit, saw: saw(used), names: now.map(p => p.name) }, file, fresh: true, said: list(r.info?.said), notes: list(r.info?.notes), meant: new Set([...parts.keys()].filter(n => used.some(p => glob(p).test(n)))) };
}
const unitOf = steps => UNIT[/^\s*units\(\s*["'](\w+)["']/m.exec(steps.map(x => x.code).join('\n'))?.[1]] ? /^\s*units\(\s*["'](\w+)["']/m.exec(steps.map(x => x.code).join('\n'))[1] : null;

async function build(s, steps, at) {
  const out = temp('.glb'), word = unitOf(steps), unit = UNIT[word] || 1, solid = steps.filter(x => x.lang !== 'three'), head = word && solid.length && !unitOf(solid) ? `units("${word}")\n` : '', text = head + solid.map(x => x.code).join('\n') + '\n'; s.status = 'building'; s.changedAt = Date.now(); if (at != null) doing.set(s.id, steps[at].title); if (at != null) tell(s, 'firing', { step: at, title: steps[at].title });
  try {
    let said = {}, base = null; const file = path.join(dir(s.id), 'model.sculta'), first = path.join(dir(s.id), 'sculta.glb');
    if (solid.length) {
      if (fs.existsSync(first) && fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) base = fs.readFileSync(first); else {
        const r = await sculta(['eval', '--strict', '--scene', '--smooth', '35', '--json', '--out', out, '-'], text); try { said = JSON.parse(r.out); } catch {}
        if (r.code || !fs.existsSync(out)) {
          const mine = at == null ? 0 : solid.indexOf(steps[at]), before = solid.slice(0, Math.max(0, mine)).reduce((k, x) => k + x.code.split('\n').length, head ? 1 : 0), why = (said.error?.message || said.error || r.err || r.out || `Sculta ended with code ${r.code}`);
          throw new Wrong(`${typeof why === 'string' ? why.trim() : JSON.stringify(why)}${mine > 0 ? `\n(line numbers count from the start of the scene; this step begins at line ${before + 1})` : ''}`, 422);
        } base = fs.readFileSync(out);
      }
    }
    // The Sculta parts come first, then every other step in its order; one that changes nothing keeps what it made.
    const files = base ? [base] : [], notes = [], meant = new Set(), saidBy = []; for (const [i, x] of steps.entries()) for (const [slot, code] of [['made', x.lang === 'three' ? x.code : null], ['painted', x.materials ? painting(x.materials) : null]]) {
      if (!code) { delete x[slot]; continue; } let r; try { r = await bench(s, code, x[slot], files, unit); } catch (e) {
        if (slot === 'painted' && e.code === 503) { notes.push(`the materials of step ${i + 1} are missing, plain colours are shown: ${e.message}`); delete x[slot]; continue; }
        throw new Wrong(`${i === at ? '' : `step ${i + 1} (${x.title}) no longer works after this change: `}${e.line ? `line ${e.line}: ` : ''}${e.kind && !['Error', 'undefined'].includes(e.kind) ? `${e.kind}: ` : ''}${e.message}${e.line && slot === 'made' ? `\n  ${(x.code.split('\n')[e.line - 1] || '').trim().slice(0, 160)}` : ''}`, e.code >= 400 ? e.code : 422);
      } x[slot] = r.made; files.push(r.file); if (r.fresh) { r.meant.forEach(n => meant.add(n)); notes.push(...r.notes); if (i === at) saidBy.push(...r.said); }
    }
    const buf = files.length === 1 && base ? base : glb.join(files), now = glb.parts(glb.read(buf), unit), was = new Map(s.parts.map(p => [p.name, p]));
    const changed = now.filter(p => was.get(p.name)?.shape !== p.shape).map(p => p.name), moved = now.filter(p => { const w = was.get(p.name); return w && w.shape === p.shape && w.place !== p.place; }).map(p => p.name), names = new Set(now.map(p => p.name)), removed = s.parts.filter(p => !names.has(p.name)).map(p => p.name);
    // A part belongs to the step it first came with.
    const owner = new Map(); s.steps.forEach((x, i) => { const j = steps.indexOf(x); if (j >= 0) x.parts.forEach(p => owner.set(p, j)); }); steps.forEach((x, j) => { x.made?.names.forEach(p => { if (!owner.has(p)) owner.set(p, j); }); x.parts = []; }); const hit = [];
    for (const p of now) { let o = owner.get(p.name); if (o == null) o = at ?? steps.length - 1; else if (at != null && o !== at && !meant.has(p.name) && (changed.includes(p.name) || moved.includes(p.name))) hit.push(p.name); steps[o].parts.push(p.name); }
    const lost = at === s.steps.length ? removed : []; fs.mkdirSync(dir(s.id), { recursive: true }); fs.writeFileSync(model(s.id), buf); if (base) { fs.writeFileSync(file, text); if (files.length > 1) fs.writeFileSync(first, base); else fs.rmSync(first, { force: true }); } else { fs.rmSync(file, { force: true }); fs.rmSync(first, { force: true }); }
    Object.assign(s, { steps, parts: now, unit, version: s.version + 1 }); for (const k of Object.keys(s.edits)) if (!names.has(k)) delete s.edits[k]; save(s); tidy(s); tell(s, 'model', { changed, moved, removed, step: at });
    const warnings = [...notes]; if (hit.length || lost.length) warnings.push(`this step also changed parts of earlier steps: ${[...hit, ...lost].join(', ')}. If that was not meant, two things share a name; give inst(...) its own name="..."`); if (said.boolean_approximate) warnings.push('a boolean is only approximate');
    if (at != null) warnings.push(...review(s, { only: new Set([...changed, ...moved]) }));
    const info = n => { const p = now.find(p => p.name === n), w = said.parts?.[n]; return { name: n, min: p.min, max: p.max, ...(w && !w.watertight && { watertight: false }) }; };
    return { ok: true, step: at == null ? null : at + 1, changed: changed.slice(0, 40).map(info), ...(changed.length > 40 && { more: changed.length - 40 }), moved, removed, parts: now.length, triangles: Math.round(now.reduce((k, p) => k + p.tris, 0)), bytes: buf.length, ...(saidBy.length && { log: saidBy }), ...(warnings.length && { warnings }) };
  } catch (e) { tell(s, 'refused', { step: at }); throw e; } finally { doing.delete(s.id); fs.rmSync(out, { force: true }); }
}
/** What a careful eye would say about the model. */
function review(s, { only = null, whole = false, dark = null } = {}) {
  const see = s.parts.filter(p => !s.edits[p.name]?.hidden); if (!see.length || see.reduce((k, p) => k + p.tris, 0) > 9e5) return []; try { const t = glb.triangles(glb.finish(fs.readFileSync(model(s.id)), { edits: s.edits, unit: s.unit }), s.unit); return check.words(check.touch(t, new Map(s.parts.map(p => [p.name, p]))), { parts: see, steps: s.steps.length, whole, dark, only }); } catch (e) { console.error(e); return []; }
}
export function animate(id, body) {
  const s = get(id); if (id === 'blender') throw new Wrong('movement of the Blender scene is made in Blender');
  if (!body.motions?.length) s.animation = null; else {
    const a = { vars: body.vars || {}, motions: body.motions, seconds: Math.min(60, Math.max(0.5, Number(body.seconds) || 8)) }; let c; const empty = [];
    try { c = compile(a); for (const t of [0, 1.37]) { const v = c.at(t); for (const m of c.motions) if (pose(m, v, [0, 0, 0]).p.some(x => !Number.isFinite(x))) throw new Error('a formula gives no number'); s.parts.forEach(p => stand(c, p.name, v, () => [0, 0, 0])); } const lost = c.motions.find(m => m.on && !s.parts.some(p => p.name === m.on)); if (lost) throw new Error(`"on" names a part that is not there: ${lost.on}`); } catch (e) { throw new Wrong(e.message, 422); }
    a.motions.forEach((m, i) => { if (!s.parts.some(p => c.motions[i].parts.some(r => r.test(p.name)))) empty.push([m.parts].flat().join(', ')); }); if (empty.length) throw new Wrong(`no part has the name ${empty.join('; ')}. The parts: ${s.parts.map(p => p.name).join(', ')}`, 422); s.animation = a;
  }
  save(s); tell(s, 'animation'); return { ok: true, moving: s.animation ? s.parts.filter(p => compile(s.animation).find(p.name)).length : 0 };
}
export function done(id) { const s = get(id); if (id !== 'blender') { s.status = 'done'; save(s); tell(s, 'done'); const warnings = review(s, { whole: true }); if (warnings.length) return { ok: true, warnings }; } return { ok: true }; }
const three = (v, lo, hi) => { if (!Array.isArray(v) || v.length !== 3 || !v.every(x => Number.isFinite(x) && x >= lo && x <= hi)) throw new Wrong('three numbers are needed'); return v; };
export function edit(id, body) {
  const s = get(id); if (id === 'blender') throw new Wrong('change it in Blender'); for (const name of [body.part].flat()) {
    if (!s.parts.some(p => p.name === name)) throw new Wrong(`there is no part ${name}`, 404); if (body.reset) delete s.edits[name]; const e = { ...s.edits[name] };
    for (const [k, lo, hi] of [['move', -1e6, 1e6], ['rotate', -1e5, 1e5], ['scale', 1e-4, 1e4], ['color', 0, 1]]) if (body[k] != null) e[k] = three(body[k], lo, hi); for (const k of ['metallic', 'roughness']) if (body[k] != null) e[k] = Math.min(1, Math.max(0, Number(body[k]) || 0)); if (body.hidden != null) e.hidden = !!body.hidden; if (!e.hidden) delete e.hidden; s.edits[name] = e; if (!Object.keys(e).length) delete s.edits[name];
  } save(s); tell(s, 'edits'); return { ok: true, edits: s.edits };
}
/** The finished model, as bytes of the asked kind. */
/** The dyed pictures for what the user changed by hand. Kept while Kiln runs; without a studio the plain colour is used. */
const DYED = new Map();
async function dye(id) { const l = glb.toDye(file(id), get(id).edits), d = new Map(); await Promise.all(l.map(async x => { if (!DYED.has(x.key)) try { const r = await studio.work('tint', { from: x.from, to: x.to }, x.bytes); if (r.bytes?.length) { if (DYED.size > 60) DYED.delete(DYED.keys().next().value); DYED.set(x.key, r.bytes); } } catch (e) { if (!e.none) console.error(e); } if (DYED.has(x.key)) d.set(x.key, DYED.get(x.key)); })); return d; }
export async function out(id, kind, ask = {}) {
  const s = get(id), dyed = kind === 'glb' ? await dye(id) : new Map(), whole = animation => glb.finish(file(id), { dyed, edits: s.edits, animation, unit: s.unit, seconds: s.animation?.seconds });
  if (kind === 'glb') return whole(s.animation); if (kind === 'stl') return glb.stl(glb.triangles(whole(null), s.unit)); if (kind === 'obj') return glb.obj(glb.triangles(whole(null), s.unit));
  if (kind !== 'png') throw new Wrong('the kinds are glb, stl, obj and png'); return (await look(id, ask)).data;
}
/** What a saved GLB weighs, and a hint when that is a lot for a web page. */
export const weight = data => { const p = glb.pictures(data); return { textures: p, ...(data.length > 15e6 && { warnings: [`${(data.length / 1e6).toFixed(1)} MB is a lot for a web page, ${(p / 1e6).toFixed(1)} MB of it textures; give parts that matter less a lower detail, like mat.steel({detail: 0.5})`] }) }; };
const SIDES = ['quad', 'hero', 'front', 'back', 'right', 'left', 'top', 'iso'], num = (v, a, b, or) => v == null || !Number.isFinite(Number(v)) ? or : Math.min(b, Math.max(a, Number(v)));
/**
 * A picture of the model as the page shows it, with the user's changes and at a moment `t` of its movement. The studio draws it; without one
 * Sculta's own simple renderer does, and the answer says so.
 */
export async function look(id, { view = 'quad', part, turn, tilt, zoom, t, size } = {}) {
  const s = get(id); if (id === 'blender') throw new Wrong('take a screenshot with your Blender tools'); if (!s.parts.length) throw new Wrong('this scene has no parts yet', 404); if (!SIDES.includes(view)) throw new Wrong(`the views are ${SIDES.join(', ')}`);
  const at = num(t, 0, 3600, 0), big = Math.round(num(size, 256, 2400, view === 'quad' && !part ? 1600 : 1200)), rad = Math.PI / 180; let only = null; if (part) { const r = [part].flat().map(glob); only = s.parts.filter(p => r.some(x => x.test(p.name)) && !s.edits[p.name]?.hidden).map(p => p.name); if (!only.length) throw new Wrong(`there is no part "${part}"`, 404); }
  const one = { view: view === 'quad' ? 'hero' : view, ...(turn != null && { turn: num(turn, -720, 720, 0) * rad, tilt: num(tilt, -89, 89, 12) * rad }), zoom: num(zoom, 0.2, 20, 1), only }, sheet = view === 'quad' && !part && turn == null, views = sheet ? [{ view: 'hero' }, { view: 'front' }, { view: 'right' }, { view: 'iso', turn: -0.75, tilt: 0.42, label: 'from the left' }] : [one];
  try {
    const r = await studio.work('look', { views, width: big, height: Math.round(big * 0.8), labels: sheet }, glb.finish(file(id), { dyed: await dye(id), edits: s.edits, animation: s.animation, unit: s.unit, at })); if (r.error) throw Object.assign(new Error(r.error), { fault: true }); if (r.bytes?.readUInt32BE(0) !== 0x89504e47) throw Object.assign(new Error('the studio sent no picture'), { fault: true });
    return { data: r.bytes, renderer: 'three.js, the same view as the page', warnings: review(s, { whole: true, dark: sheet || !part ? r.info?.dark : null }) };
  } catch (e) {
    const solid = s.steps.filter(x => x.lang !== 'three'); if (!solid.length) throw new Wrong(`no picture could be made: ${e.message}`, 503); const f = temp('.png'); const text = path.join(dir(id), 'model.sculta');
    try { const r = await sculta(['render', '--scene', '--smooth', '35', '--size', '1024', '--view', view === 'hero' ? 'iso' : view, '--out', f, '-'], fs.existsSync(text) ? fs.readFileSync(text, 'utf8') : solid.map(x => x.code).join('\n') + '\n'); if (r.code || !fs.existsSync(f)) throw new Wrong(r.err.trim() || 'Sculta could not draw that', 422); return { data: fs.readFileSync(f), renderer: 'sculta', warnings: [`this is Sculta's simple picture, not what the user sees: no textures, no light, none of the three.js parts and none of the user's changes (${e.message})`] }; } finally { fs.rmSync(f, { force: true }); }
  }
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
