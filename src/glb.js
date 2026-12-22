// Reading and writing GLB, as far as Kiln needs it.
import crypto from 'node:crypto';
import { compile, editMatrix, pose } from './motion.js';

export function read(buf) {
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB file');
  const n = buf.readUInt32LE(12), json = JSON.parse(buf.subarray(20, 20 + n).toString('utf8')), at = 20 + n;
  return { json, bin: at + 8 <= buf.length ? buf.subarray(at + 8, at + 8 + buf.readUInt32LE(at)) : Buffer.alloc(0) };
}
export function write({ json, bin }) {
  const pad = (b, c) => b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - b.length % 4, c)]) : b; bin = pad(bin, 0);
  json.buffers = [{ byteLength: bin.length }]; const j = pad(Buffer.from(JSON.stringify(json)), 0x20), h = Buffer.alloc(20), b = Buffer.alloc(8);
  h.writeUInt32LE(0x46546c67, 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(28 + j.length + bin.length, 8); h.writeUInt32LE(j.length, 12); h.writeUInt32LE(0x4e4f534a, 16); b.writeUInt32LE(bin.length, 0); b.writeUInt32LE(0x4e4942, 4);
  return Buffer.concat([h, j, b, bin]);
}
export function matrixOf(n) {
  if (n.matrix) return n.matrix; const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [a, b, c] = n.scale || [1, 1, 1], t = n.translation || [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0, 2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, ...t, 1];
}
const round = v => Math.round(v * 1e5) / 1e5;
/** The parts of a scene whose nodes all lie at the top, in Z-up and in the script's unit. `shape` changes with the geometry or the look, `place` with the position. */
export function parts({ json, bin }, unit = 1) {
  const meshes = new Map(), hash = (...x) => { const h = crypto.createHash('sha1'); x.forEach(v => h.update(v)); return h.digest('hex').slice(0, 16); };
  const raw = i => { const a = json.accessors[i], v = json.bufferViews[a.bufferView], from = (v.byteOffset || 0) + (a.byteOffset || 0); return bin.subarray(from, Math.min(from + a.count * (v.byteStride || 48), (v.byteOffset || 0) + v.byteLength)); };
  const mesh = i => {
    if (meshes.has(i)) return meshes.get(i); const ps = json.meshes[i].primitives, lo = [1 / 0, 1 / 0, 1 / 0], hi = [-1 / 0, -1 / 0, -1 / 0]; let tris = 0; const seen = [];
    for (const p of ps) { const a = json.accessors[p.attributes.POSITION]; a.min.forEach((v, k) => lo[k] = Math.min(lo[k], v)); a.max.forEach((v, k) => hi[k] = Math.max(hi[k], v)); tris += (p.indices == null ? a.count : json.accessors[p.indices].count) / 3; seen.push(raw(p.attributes.POSITION)); if (p.indices != null) seen.push(raw(p.indices)); seen.push(JSON.stringify(json.materials?.[p.material] || null)); }
    const m = { lo, hi, tris, shape: hash(...seen), material: json.materials?.[ps[0].material] }; meshes.set(i, m); return m;
  };
  return (json.scenes?.[json.scene || 0]?.nodes || []).map(i => json.nodes[i]).filter(n => n.mesh != null).map(n => {
    const m = mesh(n.mesh), M = matrixOf(n), lo = [1 / 0, 1 / 0, 1 / 0], hi = [-1 / 0, -1 / 0, -1 / 0];
    for (let c = 0; c < 8; c++) { const v = [0, 1, 2].map(k => c >> k & 1 ? m.hi[k] : m.lo[k]), w = [0, 1, 2].map(k => M[k] * v[0] + M[4 + k] * v[1] + M[8 + k] * v[2] + M[12 + k]), z = [w[0], -w[2], w[1]]; z.forEach((x, k) => { lo[k] = Math.min(lo[k], x); hi[k] = Math.max(hi[k], x); }); }
    const pbr = m.material?.pbrMetallicRoughness || {}, min = lo.map(v => round(v / unit)), max = hi.map(v => round(v / unit));
    return { name: n.name, tris: m.tris, min, max, center: min.map((v, k) => round((v + max[k]) / 2)), size: min.map((v, k) => round(max[k] - v)), color: (pbr.baseColorFactor || [1, 1, 1]).slice(0, 3).map(v => Math.round(v * 1000) / 1000), metallic: pbr.metallicFactor ?? 1, roughness: pbr.roughnessFactor ?? 1, shape: m.shape, place: hash(JSON.stringify(M)) };
  });
}
/** The model with the user's changes in it, and its movement as a glTF animation of `seconds`. */
export function finish(file, { edits = {}, animation = null, unit = 1, seconds = 8, fps = 30 } = {}) {
  const { json, bin } = read(file), blobs = [bin]; let end = bin.length; const info = new Map(parts({ json, bin }, unit).map(p => [p.name, p])), scene = json.scenes[json.scene || 0];
  const add = (values, type, minmax) => { const b = Buffer.from(new Float32Array(values).buffer), gap = (4 - end % 4) % 4; blobs.push(Buffer.alloc(gap), b); json.bufferViews.push({ buffer: 0, byteOffset: end + gap, byteLength: b.length }); end += gap + b.length; const n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type]; json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: 5126, count: values.length / n, type, ...(minmax && { min: [values[0]], max: [values[values.length - 1]] }) }); return json.accessors.length - 1; };
  const moves = compile(animation), clip = { name: 'Kiln', samplers: [], channels: [] }; let time = null; const frames = Math.round(seconds * fps), moments = moves.motions.length ? Array.from({ length: frames + 1 }, (_, i) => moves.at(i / fps)) : [];
  scene.nodes = scene.nodes.flatMap(i => {
    const n = json.nodes[i], p = info.get(n.name), e = edits[n.name]; if (!p) return [i]; if (e?.hidden) return []; let top = i;
    if (e && (e.color || e.metallic != null || e.roughness != null)) {
      const m = structuredClone(json.meshes[n.mesh]); for (const q of m.primitives) { const x = structuredClone(json.materials?.[q.material] || {}), pbr = x.pbrMetallicRoughness ||= {}; if (e.color) pbr.baseColorFactor = [...e.color, pbr.baseColorFactor?.[3] ?? 1]; if (e.metallic != null) pbr.metallicFactor = e.metallic; if (e.roughness != null) pbr.roughnessFactor = e.roughness; (json.materials ||= []).push(x); q.material = json.materials.length - 1; }
      json.meshes.push(m); n.mesh = json.meshes.length - 1;
    }
    if (e && (e.move || e.rotate || e.scale)) { json.nodes.push({ name: `${n.name}.edit`, matrix: editMatrix(e, p.center, unit), children: [top] }); top = json.nodes.length - 1; }
    const m = moves.find(n.name); if (m) {
      const at = moments.map(v => pose(m, v, p.center, unit)); json.nodes.push({ name: `${n.name}.motion`, translation: at[0].p, rotation: at[0].q, children: [top] }); top = json.nodes.length - 1; time ??= add(moments.map(v => v.t), 'SCALAR', true);
      for (const [path, k, type] of [['translation', 'p', 'VEC3'], ['rotation', 'q', 'VEC4']]) { clip.samplers.push({ input: time, output: add(at.flatMap(x => x[k]), type), interpolation: 'LINEAR' }); clip.channels.push({ sampler: clip.samplers.length - 1, target: { node: top, path } }); }
    } return [top];
  });
  if (clip.channels.length) json.animations = [clip]; return write({ json, bin: Buffer.concat(blobs) });
}
/** A GLB from plain triangles: `[{name, matrix, pos, nor, groups:[{from, count, material}]}]`. */
export function make(objects) {
  const json = { asset: { version: '2.0', generator: 'Kiln' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [] }, blobs = []; let end = 0; const looks = new Map();
  const view = b => { blobs.push(b); json.bufferViews.push({ buffer: 0, byteOffset: end, byteLength: b.length }); end += b.length; return json.bufferViews.length - 1; };
  const look = m => { const k = JSON.stringify(m); if (!looks.has(k)) { json.materials.push({ name: m.name, doubleSided: true, pbrMetallicRoughness: { baseColorFactor: m.color, metallicFactor: m.metallic, roughnessFactor: m.roughness }, ...(m.color[3] < 1 && { alphaMode: 'BLEND' }), ...(m.emissive?.some(Boolean) && { emissiveFactor: m.emissive.map(v => Math.min(1, v)) }) }); looks.set(k, json.materials.length - 1); } return looks.get(k); };
  for (const o of objects) {
    if (!o.pos.length) continue; const p = view(o.pos), n = view(o.nor), f = new Float32Array(o.pos.buffer.slice(o.pos.byteOffset, o.pos.byteOffset + o.pos.length)), primitives = [];
    for (const g of o.groups) { const min = [1 / 0, 1 / 0, 1 / 0], max = [-1 / 0, -1 / 0, -1 / 0]; for (let i = g.from * 3; i < (g.from + g.count) * 3; i++) { const k = i % 3; if (f[i] < min[k]) min[k] = f[i]; if (f[i] > max[k]) max[k] = f[i]; } json.accessors.push({ bufferView: p, byteOffset: g.from * 12, componentType: 5126, count: g.count, type: 'VEC3', min, max }, { bufferView: n, byteOffset: g.from * 12, componentType: 5126, count: g.count, type: 'VEC3' }); primitives.push({ attributes: { POSITION: json.accessors.length - 2, NORMAL: json.accessors.length - 1 }, material: look(g.material) }); }
    json.meshes.push({ name: o.name, primitives }); json.nodes.push({ name: o.name, mesh: json.meshes.length - 1, matrix: o.matrix }); json.scenes[0].nodes.push(json.nodes.length - 1);
  }
  return write({ json, bin: Buffer.concat(blobs) });
}
/** Every triangle as it lies in the scene, Z-up and in the script's unit: `[{name, tri: [x,y,z ×3, …]}]`. */
export function triangles(file, unit = 1) {
  const { json, bin } = read(file), out = []; const mul = (a, b) => Array.from({ length: 16 }, (_, i) => { const c = i >> 2, r = i & 3; return a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; });
  const nums = i => { const a = json.accessors[i], v = json.bufferViews[a.bufferView], n = { SCALAR: 1, VEC3: 3 }[a.type], [size, get] = { 5126: [4, 'readFloatLE'], 5125: [4, 'readUInt32LE'], 5123: [2, 'readUInt16LE'], 5121: [1, 'readUInt8'] }[a.componentType], step = v.byteStride || size * n, from = (v.byteOffset || 0) + (a.byteOffset || 0), r = new Array(a.count * n); for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) r[k * n + c] = bin[get](from + k * step + c * size); return r; };
  const walk = (i, M) => { const n = json.nodes[i], W = mul(M, matrixOf(n)); if (n.mesh != null) { const tri = [], flip = W[0] * (W[5] * W[10] - W[6] * W[9]) - W[4] * (W[1] * W[10] - W[2] * W[9]) + W[8] * (W[1] * W[6] - W[2] * W[5]) < 0; for (const p of json.meshes[n.mesh].primitives) { const v = nums(p.attributes.POSITION), ix = p.indices == null ? v.map((_, k) => k).slice(0, v.length / 3) : nums(p.indices); for (let k = 0; k + 2 < ix.length; k += 3) for (const j of flip ? [0, 2, 1] : [0, 1, 2]) { const q = ix[k + j] * 3, w = [0, 1, 2].map(r => W[r] * v[q] + W[4 + r] * v[q + 1] + W[8 + r] * v[q + 2] + W[12 + r]); tri.push(w[0] / unit, -w[2] / unit, w[1] / unit); } } out.push({ name: n.name, tri }); } (n.children || []).forEach(c => walk(c, W)); };
  json.scenes[json.scene || 0].nodes.forEach(i => walk(i, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])); return out;
}
export function stl(parts) {
  const n = parts.reduce((k, p) => k + p.tri.length / 9, 0), b = Buffer.alloc(84 + n * 50); b.write('Kiln', 0); b.writeUInt32LE(n, 80); let at = 84;
  for (const { tri: t } of parts) for (let i = 0; i < t.length; i += 9) { const u = [0, 1, 2].map(k => t[i + 3 + k] - t[i + k]), v = [0, 1, 2].map(k => t[i + 6 + k] - t[i + k]), c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...c) || 1; for (const x of c) { b.writeFloatLE(x / l, at); at += 4; } for (let k = 0; k < 9; k++) { b.writeFloatLE(t[i + k], at); at += 4; } at += 2; }
  return b;
}
export function obj(parts) { const o = ['# Kiln']; let n = 0; for (const { name, tri } of parts) { o.push(`o ${name}`); const seen = new Map(), faces = []; for (let i = 0; i < tri.length; i += 3) { const k = `${+tri[i].toFixed(6)} ${+tri[i + 1].toFixed(6)} ${+tri[i + 2].toFixed(6)}`; if (!seen.has(k)) { seen.set(k, ++n); o.push(`v ${k}`); } faces.push(seen.get(k)); } for (let i = 0; i < faces.length; i += 3) o.push(`f ${faces[i]} ${faces[i + 1]} ${faces[i + 2]}`); } return Buffer.from(o.join('\n') + '\n'); }
