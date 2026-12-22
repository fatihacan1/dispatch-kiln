import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { compile, pose, editMatrix } from '../src/motion.js';

const TR = { 'Blender, live': 'Blender, canlı', Models: 'Modeller', Parts: 'Parçalar', Replay: 'Baştan oynat', Pause: 'Durdur', Play: 'Oynat', 'To Blender': "Blender'a gönder", Export: 'Dışa aktar', Close: 'Kapat', Move: 'Taşı', Rotate: 'Döndür', Scale: 'Boyut', Color: 'Renk', Metal: 'Metal', Roughness: 'Pürüz', Hide: 'Gizle', Show: 'Göster', 'Undo my changes': 'Değişikliklerimi geri al', Fit: 'Sığdır', Front: 'Ön', Side: 'Yan', Top: 'Üst', Wire: 'Tel', 'Making': 'Yapılıyor', 'Thinking about the next part': 'Sıradaki parçayı düşünüyor', Ready: 'Hazır', Paused: 'Yarım kaldı', 'parts': 'parça', 'No models yet. Ask your agent for one and watch it take shape here.': 'Henüz model yok. Ajanından bir model iste, burada parça parça oluşurken izle.', 'The first part is on its way.': 'İlk parça yolda.', 'Blender is not open. Once it is, its scene shows here live.': 'Blender açık değil. Açılınca sahnesi burada canlı görünür.', 'Blender is open, but its scene is empty.': 'Blender açık ama sahnesi boş.', 'Open Blender': "Blender'ı aç", 'Opening Blender…': 'Blender açılıyor…', 'Blender is optional: models are made without it too. To watch Blender here, install it first.': "Blender şart değil, modeller onsuz da yapılır. Blender'ı buradan izlemek istersen önce onu kur.", 'Blender is here, but the add-on that connects it is missing. In Dispatch, open Extensions, Blender and press Install add-on.': "Blender kurulu, ama bağlantı eklentisi eksik. Dispatch'te Uzantılar, Blender bölümünden Eklentiyi kur'a bas.", 'Download Blender': "Blender'ı indir", 'Live': 'Canlı', 'Blender is busy': 'Blender meşgul', 'It is in Blender now': "Blender'a gönderildi", 'Kiln does not answer': 'Kiln yanıt vermiyor', 'Reworking': 'Yeniden yapıyor' };
const query = new URLSearchParams(location.search), tr = (query.get('lang') || navigator.language).startsWith('tr'), say = x => tr && TR[x] || x; document.documentElement.lang = tr ? 'tr' : 'en';
const $ = id => document.getElementById(id); document.querySelectorAll('[data-t]').forEach(e => { e.dataset.key = e.dataset.t; e.textContent = say(e.dataset.t); });
const panel = query.get('panel') === '1', calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const call = async (url, body, method = 'POST') => { const r = await fetch(url, body === undefined && method === 'POST' ? {} : { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); const v = await r.json(); if (!r.ok) throw new Error(v.error); return v; };
const spread = new Set(); let turned = 0, hush; const toast = x => { $('toast').textContent = x; $('toast').classList.add('on'); clearTimeout(hush); hush = setTimeout(() => $('toast').classList.remove('on'), 3200); };

// ---- the room ----
const canvas = $('canvas'), stage = $('stage'), css = n => new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue(n).trim());
const gl = new THREE.WebGLRenderer({ canvas, antialias: true }); gl.shadowMap.enabled = true; gl.shadowMap.type = THREE.PCFShadowMap; gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 1.1;
const world = new THREE.Scene(); world.background = css('--stage'); world.environment = new THREE.PMREMGenerator(gl).fromScene(new RoomEnvironment(), 0.03).texture; world.environmentIntensity = 0.75;
const cam = new THREE.PerspectiveCamera(32, 1, 0.01, 1000), orbit = new OrbitControls(cam, canvas); orbit.enableDamping = true;
const sun = new THREE.DirectionalLight(0xfff1dc, 2.6); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); world.add(sun, sun.target);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.42 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; world.add(floor);
const HEAT = css('--heat'), root = new THREE.Group(); world.add(root);
const gizmo = new TransformControls(cam, canvas); world.add(gizmo.getHelper()); gizmo.size = 0.8;
let small = false; new ResizeObserver(() => { small = panel || innerWidth < 760; document.body.classList.toggle('small', small); const b = stage.getBoundingClientRect(); if (!b.width || !b.height) return; gl.setPixelRatio(Math.min(devicePixelRatio, 2)); gl.setSize(b.width, b.height, false); cam.aspect = b.width / b.height; cam.updateProjectionMatrix(); if (!touched) aim(); }).observe(document.body);

// ---- the scene ----
let scene = null, id = '', parts = new Map(), leaving = [], moves = null, moving = true, clock = 0, pace = 0, wire = false, picked = null, queue = [], drawing = null, stream = null, loaded = 0, doing = '', scenes = [];
// The camera glides to the frame of everything that is there; the user's own hand always wins.
let touched = false; const box = new THREE.Box3(), goal = { at: new THREE.Vector3(), r: 1 }, view = { at: new THREE.Vector3(), r: 1, turn: 0.62, tilt: 0.24, set: false };
orbit.addEventListener('start', () => { touched = true; });
function measure() {
  box.makeEmpty(); for (const p of parts.values()) if (!p.hidden) box.union(p.box); if (box.isEmpty()) return; box.getCenter(goal.at); goal.r = Math.max(1e-4, box.getSize(new THREE.Vector3()).length() / 2);
  floor.position.y = box.min.y - goal.r * 0.002; floor.scale.setScalar(goal.r * 14); const r = goal.r; sun.position.copy(goal.at).add(new THREE.Vector3(0.9, 1.7, 1.1).multiplyScalar(r * 2)); sun.target.position.copy(goal.at); Object.assign(sun.shadow.camera, { left: -r * 1.3, right: r * 1.3, top: r * 1.3, bottom: -r * 1.3, near: r * 0.1, far: r * 8 }); sun.shadow.camera.updateProjectionMatrix(); sun.shadow.normalBias = r * 0.004; cam.near = r / 100; cam.far = r * 60; cam.updateProjectionMatrix(); if (!view.set) { view.at.copy(goal.at); view.r = goal.r; view.set = true; }
}
function aim() { const half = Math.atan(Math.tan(cam.fov * Math.PI / 360) * Math.min(1, cam.aspect)), d = view.r / Math.sin(half) * (cam.aspect < 1 ? 0.94 : 0.8); cam.position.set(Math.sin(view.turn) * Math.cos(view.tilt), Math.sin(view.tilt), Math.cos(view.turn) * Math.cos(view.tilt)).multiplyScalar(d).add(view.at); orbit.target.copy(view.at); cam.lookAt(view.at); }

function dress(node, info) {
  const u = { cut: { value: 1e9 }, glow: { value: 0 }, band: { value: 1 } }, solid = []; node.traverse(m => { if (m.isMesh) solid.push(m); }); const lines = [];
  for (const m of solid) {
    m.material = m.material.clone(); m.material.side = THREE.DoubleSide; m.castShadow = m.receiveShadow = true; m.userData.own = { color: m.material.color.clone(), metalness: m.material.metalness, roughness: m.material.roughness };
    m.material.onBeforeCompile = s => { Object.assign(s.uniforms, { uCut: u.cut, uGlow: u.glow, uBand: u.band, uHeat: { value: HEAT } }); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vH;').replace('#include <project_vertex>', '#include <project_vertex>\nvH=(modelMatrix*vec4(transformed,1.)).y;'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vH;uniform float uCut,uGlow,uBand;uniform vec3 uHeat;').replace('void main() {', 'void main() { if(vH>uCut) discard;').replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb+=uHeat*uGlow*(smoothstep(uBand,0.,uCut-vH)*2.+.05);'); };
  }
  // around it: the movement, then the user's change, then the part as it came
  const motion = new THREE.Group(), edit = new THREE.Group(); motion.add(edit); edit.add(node); edit.matrixAutoUpdate = false; root.add(motion); const p = { name: info.name, info, node, motion, edit, solid, lines, u, box: new THREE.Box3(), born: null, slow: 1, hidden: false }; solid.forEach(m => m.userData.part = p); return p;
}
/** The glowing outline is only made for a part that is being made. */
function outline(p) { if (p.lines.length) return; for (const m of p.solid) { if ((m.geometry.index?.count || m.geometry.attributes.position.count) > 240000) continue; const l = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 24), new THREE.LineBasicMaterial({ color: HEAT, transparent: true, opacity: 0, depthWrite: false })); l.raycast = () => {}; m.add(l); p.lines.push(l); } }
function bare(p) { for (const l of p.lines) { l.removeFromParent(); l.geometry.dispose(); l.material.dispose(); } p.lines = []; }
function toss(p) { bare(p); p.motion.removeFromParent(); p.solid.forEach(m => { m.geometry.dispose(); m.material.dispose(); }); if (picked === p.name) choose(null); }
function apply(p) {
  const e = scene.edits[p.name] || {}; p.hidden = !!e.hidden; p.edit.matrix.identity(); if (e.move || e.rotate || e.scale) p.edit.matrix.fromArray(editMatrix(e, p.info.center, scene.unit)); p.edit.matrixWorldNeedsUpdate = true;
  for (const m of p.solid) { const o = m.userData.own; m.material.color.copy(e.color ? new THREE.Color().setRGB(...e.color) : o.color); m.material.metalness = e.metallic ?? o.metalness; m.material.roughness = e.roughness ?? o.roughness; m.material.wireframe = wire; }
  p.motion.position.set(0, 0, 0); p.motion.quaternion.identity(); p.motion.updateMatrixWorld(true); p.box.setFromObject(p.node);
}
const stepOf = n => scene.steps.findIndex(s => s.parts.includes(n));
/** Takes over a new version: what stayed the same is left alone, what is new is made before your eyes. */
async function take(news) {
  const at = id, v = await call(`/api/scenes/${at}`), buf = v.parts.length ? await (await fetch(`/api/scenes/${at}/model.glb`)).arrayBuffer() : null; if (at !== id) return; const g = buf && await new GLTFLoader().parseAsync(buf, ''); if (at !== id) return;
  scene = v; keep(); loaded = v.version; const info = new Map(v.parts.map(p => [p.name, p])), nodes = new Map(); if (g) for (const n of [...g.scene.children]) nodes.set(n.userData.name || n.name, n);
  // three.js cleans node names; the order in the file is the same as in the list
  if (g) { const raw = [...g.scene.children]; nodes.clear(); v.parts.forEach((p, i) => raw[i] && nodes.set(p.name, raw[i])); }
  for (const [n, p] of parts) if (!info.has(n)) { parts.delete(n); outline(p); p.gone = performance.now(); leaving.push(p); }
  const fresh = []; for (const [n, node] of nodes) { const old = parts.get(n), i = info.get(n); if (old && old.info.shape === i.shape && old.info.place === i.place) { old.info = i; apply(old); continue; } const again = old && old.info.shape === i.shape; if (old) toss(old); const p = dress(node, i); parts.set(n, p); apply(p); if (!again && news) fresh.push(p); }
  moves = v.animation ? compile(v.animation) : null; measure();
  if (fresh.length && !calm) { fresh.sort((a, b) => a.box.min.y - b.box.min.y); fresh.forEach(p => { p.born = Infinity; p.motion.visible = false; }); queue.push({ parts: fresh, step: news.step ?? (id === 'blender' ? null : stepOf(fresh[0].name)), quick: id === 'blender' }); }
  if (picked && parts.has(picked)) choose(picked); paint();
}
let busy = Promise.resolve(); const next = f => (busy = busy.then(f).catch(e => { console.error(e); if (/no scene/.test(e.message)) open(''); }));

function open(to) {
  if (to === id && scene) return; choose(null); past = []; future = []; kept = {}; for (const p of [...parts.values(), ...leaving]) toss(p); parts.clear(); leaving = []; queue = []; drawing = null; moves = null; scene = null; doing = ''; touched = false; view.set = false; view.turn = 0.62; view.tilt = 0.24; turned = 0; clock = 0; pace = 0; id = to; if (location.hash.slice(1) !== to) history.replaceState(null, '', `${location.pathname}${location.search}#${to}`);
  stream?.close(); stream = new EventSource(`/api/events?scene=${encodeURIComponent(id)}`); stream.addEventListener('list', e => { scenes = JSON.parse(e.data); paint(); }); stream.onopen = () => next(async () => { scenes = await call('/api/scenes'); if (id && scene) await take(null); paint(); });
  stream.addEventListener('other', e => { const v = JSON.parse(e.data); if (v.what === 'new' && (panel || !scene || scene.status !== 'building')) open(v.id); });
  stream.addEventListener('scene', e => { const v = JSON.parse(e.data); if (v.what === 'gone') return open(''); if (v.what === 'firing') { doing = v.title; paint(); return; } if (v.what === 'refused') { doing = ''; return paint(); }
    next(async () => { if (v.what === 'model') { doing = ''; await take(v); } else { const now = await call(`/api/scenes/${id}`); if (!scene) { scene = now; keep(); } else Object.assign(scene, now); if (v.what === 'edits') { keep(); parts.forEach(apply); measure(); if (picked) fill(); } if (v.what === 'animation') { moves = now.animation ? compile(now.animation) : null; clock = 0; pace = 0; moving = true; } paint(); } }); });
  if (id) next(() => take(null)); paint();
}
addEventListener('hashchange', () => open(location.hash.slice(1)));

// ---- words around the model ----
function paint() {
  const b = id === 'blender', s = scene, building = s?.status === 'building'; $('title').textContent = b ? s?.title || 'Blender' : s?.title || 'Kiln';
  const row = (x, i) => { const e = document.createElement('button'); e.className = 'pick'; e.setAttribute('aria-current', x.id === id); const n = document.createElement('span'); n.textContent = x.title; e.append(n); if (x.status === 'building') { const d = document.createElement('small'); d.textContent = say('Making'); e.append(d); } e.onclick = () => open(x.id); return e; }; $('scenes').replaceChildren(...scenes.map(row));
  $('which').replaceChildren(...[...scenes.map(x => [x.id, x.title]), ['blender', say('Blender, live')], ...(id ? [] : [['', 'Kiln']])].map(([v, t]) => new Option(t, v, false, v === id))); $('blender').setAttribute('aria-current', b);
  $('parts-head').hidden = !parts.size; const kin = new Map(); for (const p of parts.values()) { const k = p.name.replace(/_\d+$/, ''); kin.set(k, [...(kin.get(k) || []), p]); }
  const part = p => { const li = document.createElement('li'), e = document.createElement('button'); e.textContent = p.name; e.dataset.part = p.name; e.setAttribute('aria-pressed', picked === p.name); if (p.hidden) e.className = 'off'; e.onclick = () => choose(p.name); li.append(e); return li; };
  $('parts').replaceChildren(...[...kin].flatMap(([k, l]) => { if (l.length < 3) return l.map(part); const li = document.createElement('li'), e = document.createElement('button'), n = document.createElement('em'), on = spread.has(k); e.textContent = k; n.textContent = `× ${l.length}`; e.append(n); e.setAttribute('aria-expanded', on); e.onclick = () => { if (!spread.delete(k)) spread.add(k); paint(); }; li.append(e); return on ? [li, ...l.map(p => { const x = part(p); x.className = 'in'; return x; })] : [li]; }));
  const step = drawing?.step ?? (queue[0]?.step), at = step ?? (doing ? s?.steps.length : null); let now = ''; if (b) now = s?.status === 'live' ? say('Live') : s?.status === 'busy' ? say('Blender is busy') : ''; else if (s) now = drawing && step != null ? s.steps[step]?.title : doing ? `${say('Making')}: ${doing}` : building ? say('Thinking about the next part') : `${say(s.status === 'done' ? 'Ready' : 'Paused')} · ${parts.size} ${say('parts')}`; $('now').textContent = now || '';
  $('steps').replaceChildren(...(s?.steps || []).map((x, i) => { const li = document.createElement('li'), e = document.createElement('button'); e.title = x.title; e.setAttribute('aria-label', x.title); e.className = step === i ? 'now' : step == null || i < step ? 'past' : ''; e.onclick = () => replay(i, i + 1); li.append(e); return li; })); document.querySelector('.line').hidden = b || !s?.steps.length;
  $('replay').hidden = b || !parts.size; $('move').hidden = !moves; $('move').textContent = say(moving ? 'Pause' : 'Play'); $('send').hidden = b || !parts.size; $('save').hidden = !parts.size; $('views').hidden = !parts.size;
  const none = !parts.size && !leaving.length, off = b && s && s.status === 'offline'; $('empty').classList.toggle('on', none && (!id || !!s)); $('empty-text').textContent = say(!id ? 'No models yet. Ask your agent for one and watch it take shape here.' : off ? s.installed ? !s.addon ? 'Blender is here, but the add-on that connects it is missing. In Dispatch, open Extensions, Blender and press Install add-on.' : 'Blender is not open. Once it is, its scene shows here live.' : 'Blender is optional: models are made without it too. To watch Blender here, install it first.' : b ? 'Blender is open, but its scene is empty.' : 'The first part is on its way.'); $('empty-act').hidden = !off || (s.installed && !s.addon); $('empty-act').textContent = say(s?.installed === false ? 'Download Blender' : 'Open Blender');
}
function replay(from = 0, to = scene.steps.length) { queue = []; drawing = null; choose(null); for (let i = from; i < to; i++) { const l = scene.steps[i].parts.map(n => parts.get(n)).filter(Boolean).sort((a, b) => a.box.min.y - b.box.min.y); if (!l.length) continue; l.forEach(p => { outline(p); p.born = Infinity; p.motion.visible = false; }); queue.push({ parts: l, step: i }); } if (to - from > 1) touched = false; clock = 0; pace = 0; paint(); }

// ---- the hand of the user ----
function choose(n) { const p = n && parts.get(n); picked = p ? n : null; gizmo.detach(); $('inspect').hidden = !p || id === 'blender'; if (p && id !== 'blender') { grip(p); fill(); } const k = picked?.replace(/_\d+$/, ''); if (k && k !== picked && !spread.has(k)) { spread.add(k); paint(); } document.querySelectorAll('#parts [data-part]').forEach(e => { const on = e.dataset.part === picked; e.setAttribute('aria-pressed', on); if (on) e.scrollIntoView({ block: 'nearest' }); }); document.querySelectorAll('.modes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === gizmo.mode)); }
const handle = new THREE.Group(); root.add(handle); const swap = v => new THREE.Vector3(v[0], v[2], v[1]);
function grip(p) { const e = scene.edits[p.name] || {}, u = scene.unit, M = new THREE.Matrix4().fromArray(editMatrix({ ...e, scale: null }, p.info.center, u)), c = p.info.center; handle.position.set(c[0] * u, c[2] * u, -c[1] * u).applyMatrix4(M); handle.quaternion.setFromRotationMatrix(M); handle.scale.copy(e.scale ? swap(e.scale) : new THREE.Vector3(1, 1, 1)); gizmo.attach(handle); }
function handled() {
  const p = parts.get(picked); if (!p) return; const u = scene.unit, c = p.info.center, h = handle.position, q = new THREE.Quaternion(handle.quaternion.x, -handle.quaternion.z, handle.quaternion.y, handle.quaternion.w), r = new THREE.Euler().setFromQuaternion(q, 'ZYX'), k = 180 / Math.PI, n = v => Math.round(v * 1e5) / 1e5;
  const e = scene.edits[picked] = { ...scene.edits[picked], move: [h.x / u - c[0], -h.z / u - c[1], h.y / u - c[2]].map(n), rotate: [r.x * k, r.y * k, r.z * k].map(n), scale: [handle.scale.x, handle.scale.z, handle.scale.y].map(v => n(Math.max(1e-3, Math.abs(v)))) }; apply(p); return e;
}
gizmo.addEventListener('dragging-changed', e => { orbit.enabled = !e.value; if (e.value) touched = true; else if (picked) { const { move, rotate, scale } = handled(); send({ move, rotate, scale }); } }); gizmo.addEventListener('objectChange', handled);
const edit = body => call(`/api/scenes/${id}/edit`, body).catch(e => toast(e.message));
// What the user changed, to take it back (Ctrl+Z) and to do it again (Ctrl+Y). A slider that is dragged counts once.
let past = [], future = [], kept = {}; const keep = () => { kept = structuredClone(scene?.edits || {}); };
function send(body) {
  const part = picked, before = kept[part], after = body.reset ? undefined : { ...before, ...body }, keys = Object.keys(body).join(), last = past.at(-1), now = Date.now(); if (!part) return;
  if (last && last.part === part && last.keys === keys && /^(color|metallic|roughness)$/.test(keys) && now - last.at < 900) { last.after = after; last.at = now; } else past.push({ part, before, after, keys, at: now }); future = []; kept[part] = after; return edit({ part, ...body });
}
function turnBack(from, to, side) {
  if (gizmo.dragging || !scene || id === 'blender') return; let e; do e = from.pop(); while (e && !parts.has(e.part)); if (!e) return; to.push({ ...e, at: 0 }); const v = e[side]; if (v) scene.edits[e.part] = structuredClone(v); else delete scene.edits[e.part]; kept[e.part] = v; apply(parts.get(e.part)); measure(); choose(e.part); return edit({ part: e.part, reset: true, ...v });
}
function fill() { const p = parts.get(picked); if (!p || $('inspect').hidden) return; const m = p.solid[0].material; $('part-name').textContent = p.name; $('color').value = `#${m.color.getHexString()}`; $('metallic').value = m.metalness; $('roughness').value = m.roughness; $('part-size').textContent = p.info.size.map(v => +v.toPrecision(3)).join(' × '); $('hide').textContent = say(p.hidden ? 'Show' : 'Hide'); $('reset').disabled = !scene.edits[p.name]; }
const wash = (k, get) => { let t; $(k).oninput = () => { const p = parts.get(picked); if (!p) return; const v = get($(k).value); scene.edits[picked] = { ...scene.edits[picked], [k]: v }; apply(p); clearTimeout(t); t = setTimeout(() => send({ [k]: v }), 160); }; }; wash('color', v => { const c = new THREE.Color(v); return [c.r, c.g, c.b].map(x => Math.round(x * 1e4) / 1e4); }); wash('metallic', Number); wash('roughness', Number);
$('hide').onclick = () => send({ hidden: !parts.get(picked).hidden }); $('reset').onclick = async () => { await send({ reset: true }); setTimeout(() => picked && grip(parts.get(picked)), 200); }; $('part-close').onclick = () => choose(null); document.querySelectorAll('.modes button').forEach(b => b.onclick = () => { gizmo.setMode(b.dataset.m); choose(picked); });
let down = null; canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; }); canvas.addEventListener('pointerup', e => { if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || gizmo.dragging || gizmo.axis) return; const b = canvas.getBoundingClientRect(), ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), cam); const hit = ray.intersectObjects([...parts.values()].filter(p => p.motion.visible && !p.hidden).flatMap(p => p.solid), false)[0]; choose(hit?.object.userData.part.name || null); });
$('views').onclick = e => { const v = e.target.dataset.v; if (!v) return; if (v === 'wire') { wire = !wire; e.target.setAttribute('aria-pressed', wire); parts.forEach(apply); return; } turned = 0; view.at.copy(goal.at); view.r = goal.r; [view.turn, view.tilt] = { fit: [0.62, 0.24], front: [0, 0.001], right: [Math.PI / 2, 0.001], top: [0, Math.PI / 2 - 0.001] }[v]; aim(); touched = v !== 'fit'; };
addEventListener('keydown', e => { const z = e.key.toLowerCase(); if ((e.ctrlKey || e.metaKey) && !e.altKey && (z === 'z' || z === 'y')) { e.preventDefault(); if (z === 'y' || e.shiftKey) turnBack(future, past, 'after'); else turnBack(past, future, 'before'); return; } if (/INPUT|SELECT/.test(e.target.tagName) || e.ctrlKey || e.metaKey) return; const k = e.key.toLowerCase(); if (k === 'escape') choose(null); else if (k === 'g' || k === 'r' || k === 's') { gizmo.setMode({ g: 'translate', r: 'rotate', s: 'scale' }[k]); choose(picked); } else if (k === 'f') document.querySelector('[data-v=fit]').click(); else if (k === 'h' && picked) $('hide').click(); else if (k === ' ' && moves && e.target.tagName !== 'BUTTON') { e.preventDefault(); $('move').click(); } });
$('replay').onclick = () => replay(); $('move').onclick = () => { moving = !moving; paint(); }; $('blender').onclick = () => open('blender'); $('which').onchange = e => open(e.target.value); $('empty-act').onclick = async () => { if (scene?.installed === false) { window.open('https://www.blender.org/download/', '_blank', 'noopener'); return; } try { await call('/api/blender/start', {}); toast(say('Opening Blender…')); } catch (e) { toast(e.message); } };
$('send').onclick = async e => { e.target.disabled = true; try { await call(`/api/scenes/${id}/to-blender`, {}); toast(say('It is in Blender now')); } catch (x) { toast(x.message); } e.target.disabled = false; };
$('save').onclick = e => { const k = e.target.dataset.k; if (!k) return; const a = document.createElement('a'); a.href = `/api/scenes/${id}/export.${k}`; a.download = ''; a.click(); $('save').open = false; };

// ---- every frame ----
const clamp = x => Math.min(1, Math.max(0, x)), ease = x => 1 - (1 - x) ** 3; let before = 0, spoken = '';
function frame(ms) {
  const dt = Math.min(0.05, (ms - before) / 1000); before = ms; const now = performance.now();
  if (!drawing && queue.length) { const q = queue.shift(), hurry = q.quick ? 0.55 : queue.length > 3 && scene?.status === 'building' ? 0.6 : 1, gap = Math.min(0.12, 0.7 / q.parts.length) * 1000 * hurry; q.parts.forEach((p, i) => { outline(p); p.born = now + i * gap; p.slow = 1150 * hurry; }); q.from = now; q.end = now + (q.parts.length - 1) * gap + 1150 * hurry; drawing = q; paint(); }
  if (drawing) {
    const s = scene?.steps[drawing.step]; if (s) { const all = s.code.split('\n').filter(l => l.trim() && !/^\s*#/.test(l)), k = clamp((now - drawing.from) / (drawing.end - drawing.from) * 1.1) * all.length, i = Math.min(all.length - 1, Math.floor(k)), t = all[i].trim().slice(0, Math.ceil(all[i].length * clamp((k - i) * 1.8))); if (t !== spoken) $('code').textContent = spoken = t; }
    if (now >= drawing.end) { drawing.parts.forEach(p => { p.born = null; p.motion.visible = true; bare(p); }); drawing = null; paint(); }
  }
  const run = moves && !queue.length && !drawing; pace += ((run && moving ? 1 : 0) - pace) * Math.min(1, dt * 2.5); clock += dt * pace; const vars = moves && moves.at(clock);
  for (const p of parts.values()) {
    if (p.born === Infinity) { p.motion.visible = false; continue; } const k = p.born == null ? 1 : clamp((now - p.born) / p.slow), lo = p.box.min.y, tall = Math.max(p.box.max.y - lo, goal.r * 0.01); p.motion.visible = !p.hidden && k > 0;
    p.u.cut.value = k >= 1 ? 1e9 : lo + tall * 1.08 * ease(clamp((k - 0.18) / 0.72)) - tall * 0.02; p.u.glow.value = k >= 1 ? 0 : 1; p.u.band.value = Math.max(tall * 0.12, goal.r * 0.012); for (const l of p.lines) l.material.opacity = Math.min(k * 6, 1) * (1 - clamp((k - 0.7) / 0.3)) * 0.75; for (const m of p.solid) m.castShadow = k > 0.75;
    const m = moves?.find(p.name); if (m && k >= 1) { const x = pose(m, vars, p.info.center, scene.unit); p.motion.position.fromArray(x.p); p.motion.quaternion.fromArray(x.q); }
  }
  leaving = leaving.filter(p => { const k = clamp((now - p.gone) / 500), lo = p.box.min.y, tall = p.box.max.y - lo; if (k >= 1) { toss(p); if (leaving.length === 1) setTimeout(paint); return false; } p.u.cut.value = lo + tall * (1 - ease(k)); p.u.glow.value = 1; p.u.band.value = Math.max(tall * 0.12, 1e-6); return true; });
  if (!touched && view.set) { const k = 1 - Math.exp(-dt * 2.2); view.at.lerp(goal.at, k); view.r += (goal.r - view.r) * k; if (!calm && (drawing || queue.length || scene?.status === 'building' || (moves && moving))) view.turn = 0.62 + Math.sin(turned += dt * 0.28) * 0.42; aim(); } else orbit.update();
  gl.render(world, cam);
}
const still = () => document.hidden; gl.setAnimationLoop(ms => { if (!still()) frame(ms); });
window.kiln = { open, get parts() { return parts; }, get scene() { return scene; }, cam, choose };

(async () => { try { scenes = await call('/api/scenes'); } catch { return toast(say('Kiln does not answer')); } open(location.hash.slice(1) || (scenes.find(s => s.status === 'building') || scenes[0])?.id || ''); })();

// Beside the chat: hidden until the panel stands still and the first picture is drawn.
if (new URLSearchParams(location.search).has('panel')) { const root = document.documentElement; root.classList.add('waiting'); const go = () => { if (document.visibilityState !== 'visible') return; document.removeEventListener('visibilitychange', go); requestAnimationFrame(() => requestAnimationFrame(() => root.classList.replace('waiting', 'ready'))); }; document.addEventListener('visibilitychange', go); go(); }
