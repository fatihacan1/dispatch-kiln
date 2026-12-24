// From a recipe to textures: a part is laid flat, every texel knows where on the part it lies, how near an edge is and how much light
// gets there, and the recipe says what is seen at that spot. The maps are ordinary glTF maps, so they look the same everywhere.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { clamp, ramp, seeded } from './noise.js';

const SRGB = Float32Array.from({ length: 8193 }, (_, i) => { const v = i / 8191; return (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255; });
/** Vertices that lie on the same spot get the same number. */
export function weld(pos, eps) {
  const n = pos.length / 3, id = new Uint32Array(n), size = 1 << Math.ceil(Math.log2(n * 2 + 2)), table = new Int32Array(size).fill(-1), keys = new Int32Array(n * 3); let next = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.round(pos[i * 3] / eps), b = Math.round(pos[i * 3 + 1] / eps), c = Math.round(pos[i * 3 + 2] / eps); let h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & (size - 1);
    for (;;) { const e = table[h]; if (e < 0) { table[h] = next; keys[next * 3] = a; keys[next * 3 + 1] = b; keys[next * 3 + 2] = c; id[i] = next++; break; } if (keys[e * 3] === a && keys[e * 3 + 1] === b && keys[e * 3 + 2] === c) { id[i] = e; break; } h = (h + 1) & (size - 1); }
  } return { id, count: next };
}
/** Every corner of a mesh written out: positions, corner by corner. */
export function corners(g) { const p = g.attributes.position, ix = g.index, n = ix ? ix.count : p.count, out = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const k = ix ? ix.getX(i) : i; out[i * 3] = p.getX(k); out[i * 3 + 1] = p.getY(k); out[i * 3 + 2] = p.getZ(k); } return out; }
const spread = pos => { const lo = [1 / 0, 1 / 0, 1 / 0], hi = [-1 / 0, -1 / 0, -1 / 0]; for (let i = 0; i < pos.length; i++) { const k = i % 3; if (pos[i] < lo[k]) lo[k] = pos[i]; if (pos[i] > hi[k]) hi[k] = pos[i]; } return { lo, hi, diag: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1e-6 }; };
function faces(pos) {
  const n = pos.length / 9, nor = new Float32Array(n * 3), area = new Float32Array(n);
  for (let t = 0; t < n; t++) { const o = t * 9, ax = pos[o + 3] - pos[o], ay = pos[o + 4] - pos[o + 1], az = pos[o + 5] - pos[o + 2], bx = pos[o + 6] - pos[o], by = pos[o + 7] - pos[o + 1], bz = pos[o + 8] - pos[o + 2], x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, l = Math.hypot(x, y, z); area[t] = l / 2; if (l > 0) { nor[t * 3] = x / l; nor[t * 3 + 1] = y / l; nor[t * 3 + 2] = z / l; } }
  return { nor, area };
}
/** Which triangles meet at each edge. */
function edges(id, count) {
  const n = id.length, m = new Map(), out = []; for (let c = 0; c < n; c++) { const t = c / 3 | 0, a = id[c], b = id[c % 3 === 2 ? c - 2 : c + 1]; if (a === b) continue; const k = a < b ? a * count + b : b * count + a, e = m.get(k); if (e) { if (e.t2 < 0) e.t2 = t; else e.more = true; } else { const x = { c, t1: t, t2: -1, more: false }; m.set(k, x); out.push(x); } } return out;
}

/** Normals that keep flat faces flat and round ones round: corners take the mean of the faces around them within `angle`, weighted by area. */
export function smooth(g, angle = 38) {
  const pos = corners(g), box = spread(pos), { id, count } = weld(pos, box.diag * 1e-6), { nor, area } = faces(pos), at = new Uint32Array(count + 1), n = id.length; for (let i = 0; i < n; i++) at[id[i] + 1]++; for (let i = 0; i < count; i++) at[i + 1] += at[i]; const fill = at.slice(), around = new Uint32Array(n); for (let i = 0; i < n; i++) around[fill[id[i]]++] = i;
  const out = new Float32Array(n * 3), cos = Math.cos(angle * Math.PI / 180);
  for (let i = 0; i < n; i++) { const t = i / 3 | 0, x0 = nor[t * 3], y0 = nor[t * 3 + 1], z0 = nor[t * 3 + 2]; let x = 0, y = 0, z = 0; for (let k = at[id[i]]; k < at[id[i] + 1]; k++) { const u = around[k] / 3 | 0, a = nor[u * 3], b = nor[u * 3 + 1], c = nor[u * 3 + 2]; if (a * x0 + b * y0 + c * z0 >= cos) { const w = area[u]; x += a * w; y += b * w; z += c * w; } } const l = Math.hypot(x, y, z) || 1; out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l; }
  const r = new THREE.BufferGeometry(); r.setAttribute('position', new THREE.BufferAttribute(pos, 3)); r.setAttribute('normal', new THREE.BufferAttribute(out, 3)); if (g.attributes.uv) { const u = g.attributes.uv, ix = g.index, uv = new Float32Array(n * 2); for (let i = 0; i < n; i++) { const k = ix ? ix.getX(i) : i; uv[i * 2] = u.getX(k); uv[i * 2 + 1] = u.getY(k); } r.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); } return r;
}

/** The part cut into pieces that are flat enough and laid side by side. Each piece looks along one axis. */
function unwrap(pos, faceNor, area, list) {
  const n = area.length, dir = new Int8Array(n), bias = [1, 0.985, 0.97];
  for (let t = 0; t < n; t++) { let best = -1; for (let k = 0; k < 3; k++) { const v = faceNor[t * 3 + k], a = Math.abs(v) * bias[k]; if (a > best) { best = a; dir[t] = k * 2 + (v < 0 ? 1 : 0); } } }
  const up = new Int32Array(n), find = x => { while (up[x] !== x) x = up[x] = up[up[x]]; return x; };
  const pairs = list.filter(e => e.t2 >= 0); const along = (t, d) => faceNor[t * 3 + (d >> 1)] * (d & 1 ? -1 : 1);
  for (let pass = 0; ; pass++) {
    for (let i = 0; i < n; i++) up[i] = i; for (const e of pairs) if (dir[e.t1] === dir[e.t2]) up[find(e.t1)] = find(e.t2); if (pass === 3) break;
    // Slivers join a neighbour they almost face the same way as.
    const size = new Float64Array(n); let whole = 0; for (let i = 0; i < n; i++) { size[find(i)] += area[i]; whole += area[i]; } for (const e of pairs) { const a = find(e.t1), b = find(e.t2); if (a === b) continue; const [s, l] = size[a] < size[b] ? [e.t1, e.t2] : [e.t2, e.t1]; if (size[find(s)] < Math.max(size[find(l)] * 0.12, whole * 0.002) && along(s, dir[l]) > 0.45) dir[s] = dir[l]; }
  }
  const charts = new Map(), of = new Int32Array(n);
  for (let t = 0; t < n; t++) { const r = find(t); let c = charts.get(r); if (!c) charts.set(r, c = { i: charts.size, d: dir[t], lo: [1 / 0, 1 / 0], hi: [-1 / 0, -1 / 0] }); of[t] = c.i; for (let k = 0; k < 3; k++) { const [u, v] = flat(pos, t * 9 + k * 3, c.d); if (u < c.lo[0]) c.lo[0] = u; if (u > c.hi[0]) c.hi[0] = u; if (v < c.lo[1]) c.lo[1] = v; if (v > c.hi[1]) c.hi[1] = v; } }
  return { of, charts: [...charts.values()] };
}
// Seen from outside: u to the right, v downwards, as glTF counts.
const AX = [[1, 1, 2, -1], [1, -1, 2, -1], [0, -1, 2, -1], [0, 1, 2, -1], [0, 1, 1, -1], [0, 1, 1, 1]];
const flat = (pos, o, d) => { const a = AX[d]; return [pos[o + a[0]] * a[1], pos[o + a[2]] * a[3]]; };
function pack(charts, scale, W, H, gap) {
  let x = gap, y = gap, row = 0; for (const c of charts) { const w = Math.ceil((c.hi[0] - c.lo[0]) * scale * c.k) + 1, h = Math.ceil((c.hi[1] - c.lo[1]) * scale * c.k) + 1; if (w + gap * 2 > W) return false; if (x + w + gap > W) { x = gap; y += row + gap; row = 0; } if (y + h + gap > H) return false; c.x = x; c.y = y; x += w + gap; if (h > row) row = h; } return true;
}

/** `recipe(p, o)` for every texel. Returns the geometry with its new UVs and the pixels of each map. */
export function bake(g, recipe, { unit = 1, scale = 1, density = 400, most = 2048, seed = 1, bump = true, turned = false, around = null, light = null } = {}) {
  const pos = corners(g), box = spread(pos), { id, count } = weld(pos, box.diag * 2e-6), { nor: fn, area } = faces(pos), list = edges(id, count), { of, charts } = unwrap(pos, fn, area, list), nTri = area.length;
  const nAt = g.attributes.normal, ix = g.index, nor = new Float32Array(pos.length); for (let i = 0; i < pos.length / 3; i++) { const k = ix ? ix.getX(i) : i; nor[i * 3] = nAt.getX(k); nor[i * 3 + 1] = nAt.getY(k); nor[i * 3 + 2] = nAt.getZ(k); }
  // What looks straight down is hardly ever seen.
  for (const c of charts) c.k = c.d === 5 ? 0.5 : 1; charts.sort((a, b) => (b.hi[1] - b.lo[1]) * b.k - (a.hi[1] - a.lo[1]) * a.k);
  const gap = 6, want = charts.reduce((s, c) => s + ((c.hi[0] - c.lo[0]) * c.k * density + gap) * ((c.hi[1] - c.lo[1]) * c.k * density + gap), 0); let W = 32, H = 32; while (W * H * 0.8 < want && (W < most || H < most)) { if (W <= H) W *= 2; else H *= 2; }
  let lo = 0, hi = density * 1.6; while (!pack(charts, lo, W, H, gap)) { if (W >= 4096) throw new Error('this part has too many small pieces to be painted; use fewer, larger ones or a plain material (wear: 0)'); if (W <= H) W *= 2; else H *= 2; } for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (pack(charts, m, W, H, gap)) lo = m; else hi = m; } pack(charts, lo, W, H, gap); const S = lo, N = W * H, byChart = []; for (const c of charts) byChart[c.i] = c;

  // The corners in the picture, and the mesh with one vertex for each place in it.
  const uv = new Float32Array(nTri * 6); for (let t = 0; t < nTri; t++) { const c = byChart[of[t]], s = S * c.k; for (let k = 0; k < 3; k++) { const [u, v] = flat(pos, t * 9 + k * 3, c.d); uv[t * 6 + k * 2] = c.x + 0.5 + (u - c.lo[0]) * s; uv[t * 6 + k * 2 + 1] = c.y + 0.5 + (v - c.lo[1]) * s; } }
  const tri = new Int32Array(N).fill(-1), inside = new Uint8Array(N), P = new Float32Array(N * 3), Q = new Float32Array(N * 3);
  for (let t = 0; t < nTri; t++) {
    const a = t * 6, x0 = uv[a], y0 = uv[a + 1], x1 = uv[a + 2], y1 = uv[a + 3], x2 = uv[a + 4], y2 = uv[a + 5], det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (Math.abs(det) < 1e-9) continue; const pad = 2;
    const X0 = Math.max(0, Math.floor(Math.min(x0, x1, x2) - pad)), X1 = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2) + pad)), Y0 = Math.max(0, Math.floor(Math.min(y0, y1, y2) - pad)), Y1 = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2) + pad));
    const e1 = Math.abs(det) / (Math.hypot(x2 - x1, y2 - y1) || 1), e2 = Math.abs(det) / (Math.hypot(x2 - x0, y2 - y0) || 1), e3 = Math.abs(det) / (Math.hypot(x1 - x0, y1 - y0) || 1);
    for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
      const px = x + 0.5, py = y + 0.5, b = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) / det, c = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / det, A = 1 - b - c, i = y * W + x, inn = A >= -1e-4 && b >= -1e-4 && c >= -1e-4; if (inside[i] || (!inn && (tri[i] >= 0 || A * e1 < -pad || b * e2 < -pad || c * e3 < -pad))) continue;
      tri[i] = t; inside[i] = inn ? 1 : 0; const o = t * 9; for (let k = 0; k < 3; k++) { P[i * 3 + k] = A * pos[o + k] + b * pos[o + 3 + k] + c * pos[o + 6 + k]; Q[i * 3 + k] = A * nor[o + k] + b * nor[o + 3 + k] + c * nor[o + 6 + k]; }
    }
  }

  // Edges that stand out get worn, edges that lie deep collect dirt.
  const reach = clamp(box.diag * 0.022, box.diag * 0.004, 0.012 * scale / unit), sharp = []; for (const e of list) { if (e.t2 < 0 || e.more) continue; const a = e.t1 * 3, b = e.t2 * 3, dot = fn[a] * fn[b] + fn[a + 1] * fn[b + 1] + fn[a + 2] * fn[b + 2]; if (dot > 0.985) continue; let far = -1, best = 0; for (let k = 0; k < 3; k++) { const o = e.t2 * 9 + k * 3, s = (pos[o] - pos[e.c * 3]) * fn[a] + (pos[o + 1] - pos[e.c * 3 + 1]) * fn[a + 1] + (pos[o + 2] - pos[e.c * 3 + 2]) * fn[a + 2]; if (Math.abs(s) > best) { best = Math.abs(s); far = s; } } const c2 = e.c % 3 === 2 ? e.c - 2 : e.c + 1; sharp.push([e.c * 3, c2 * 3, Math.acos(clamp(dot, -1, 1)) * (far < 0 ? 1 : -1)]); }
  const grid = new Map(), key = (a, b, c) => (a + 1024) * 4194304 + (b + 1024) * 2048 + c + 1024; if (box.diag / reach < 1800) sharp.forEach(([a, b], i) => { const l = Math.hypot(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]), n = Math.ceil(l / reach * 1.5) + 1, seen = new Set(); for (let s = 0; s <= n; s++) { const q = [0, 1, 2].map(k => Math.floor((pos[a + k] + (pos[b + k] - pos[a + k]) * s / n - box.lo[k]) / reach)); for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) { const h = key(q[0] + x, q[1] + y, q[2] + z); if (seen.has(h)) continue; seen.add(h); const l = grid.get(h); if (l) l.push(i); else grid.set(h, [i]); } } });
  const edgeAt = (x, y, z, out) => { let up = 0, down = 0; const l = grid.get(key(Math.floor((x - box.lo[0]) / reach), Math.floor((y - box.lo[1]) / reach), Math.floor((z - box.lo[2]) / reach))); if (l) for (let j = 0; j < l.length; j++) { const [a, b, w] = sharp[l[j]], ex = pos[b] - pos[a], ey = pos[b + 1] - pos[a + 1], ez = pos[b + 2] - pos[a + 2], t = clamp(((x - pos[a]) * ex + (y - pos[a + 1]) * ey + (z - pos[a + 2]) * ez) / (ex * ex + ey * ey + ez * ez || 1)), d = Math.hypot(x - pos[a] - ex * t, y - pos[a + 1] - ey * t, z - pos[a + 2] - ez * t) / reach; if (d < 1) { const f = (1 - d) * w; if (f > 0) up += f; else down -= f; } } out.edge = Math.min(1, up / 1.2); out.cave = Math.min(1, down / 1.2); };

  // How much sky each spot sees, measured on a coarse grid and spread out.
  const step = Math.max(2, Math.ceil(Math.sqrt(N / 26000))), cw = Math.ceil(W / step), ch = Math.ceil(H / step), sky = new Float32Array(cw * ch).fill(-1), rnd = seeded(5), RAYS = 22, bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(light ? corners(light) : pos, 3)); const bvh = new MeshBVH(bg), ray = new THREE.Ray(), far = box.diag * 0.3, dirs = Array.from({ length: RAYS }, (_, i) => { const r = Math.sqrt((i + 0.5) / RAYS), a = i * 2.399963; return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)]; });
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    let at = -1; for (let j = 0; j < step && at < 0; j++) for (let i = 0; i < step; i++) { const X = Math.min(W - 1, x * step + (i + (step >> 1)) % step), Y = Math.min(H - 1, y * step + (j + (step >> 1)) % step); if (inside[Y * W + X]) { at = Y * W + X; break; } } if (at < 0) continue;
    const t = tri[at] * 3, nx = fn[t], ny = fn[t + 1], nz = fn[t + 2], s = nz < 0 ? -1 : 1, a = -1 / (s + nz), b = nx * ny * a, tx = [1 + s * nx * nx * a, s * b, -s * nx], ty = [b, s + ny * ny * a, -ny], turn = rnd() * 6.283, ct = Math.cos(turn), st = Math.sin(turn); let free = 0; ray.origin.set(P[at * 3] + nx * box.diag * 4e-4, P[at * 3 + 1] + ny * box.diag * 4e-4, P[at * 3 + 2] + nz * box.diag * 4e-4);
    for (const [u, v, w] of dirs) { const p = u * ct - v * st, q = u * st + v * ct; ray.direction.set(tx[0] * p + ty[0] * q + nx * w, tx[1] * p + ty[1] * q + ny * w, tx[2] * p + ty[2] * q + nz * w); const h = bvh.raycastFirst(ray, THREE.DoubleSide, 0, far); free += h ? h.distance / far * 0.7 : 1; } sky[y * cw + x] = free / RAYS;
  }
  const skyAt = (x, y) => { const u = x / step - 0.5, v = y / step - 0.5, X = Math.floor(u), Y = Math.floor(v); let s = 0, w = 0; for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const a = X + i, b = Y + j; if (a < 0 || b < 0 || a >= cw || b >= ch) continue; const q = sky[b * cw + a]; if (q < 0) continue; const k = (i ? u - X : 1 - u + X) * (j ? v - Y : 1 - v + Y) + 1e-4; s += q * k; w += k; } return w ? s / w : 1; };

  // The recipe, spot by spot.
  const color = new Uint8ClampedArray(N * 4), orm = new Uint8ClampedArray(N * 4), height = bump ? new Float32Array(N) : null, brush = turned ? new Uint8ClampedArray(N * 4) : null, p = { x: 0, y: 0, z: 0, X: 0, Y: 0, Z: 0, nx: 0, ny: 0, nz: 0, edge: 0, cave: 0, ao: 1, seed, k: unit / scale, px: 1 }, o = {}, mean = [0, 0, 0, 0], srgb = v => SRGB[v * 8191 + 0.5 | 0], k = unit / scale;
  for (let i = 0; i < N; i++) {
    const t = tri[i], j = i * 4; color[j + 3] = orm[j + 3] = 255; if (brush) brush[j + 3] = 255; if (t < 0) continue; const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], l = Math.hypot(Q[i * 3], Q[i * 3 + 1], Q[i * 3 + 2]) || 1;
    p.x = x; p.y = y; p.z = z; p.X = x * k + seed * 3.7; p.Y = y * k + seed * 1.3; p.Z = z * k; p.nx = Q[i * 3] / l; p.ny = Q[i * 3 + 1] / l; p.nz = Q[i * 3 + 2] / l; p.px = k / (S * byChart[of[t]].k); edgeAt(x, y, z, p); p.ao = skyAt(i % W, i / W | 0);
    o.r = o.g = o.b = 0.5; o.metal = 0; o.rough = 0.5; o.h = 0; o.ao = 1; recipe(p, o, around);
    color[j] = srgb(clamp(o.r)); color[j + 1] = srgb(clamp(o.g)); color[j + 2] = srgb(clamp(o.b)); orm[j] = clamp(p.ao * 1.12 * o.ao) * 255; orm[j + 1] = clamp(o.rough, 0.03) * 255; orm[j + 2] = clamp(o.metal) * 255; if (height) height[i] = o.h * scale / unit;
    if (inside[i]) { mean[0] += clamp(o.r); mean[1] += clamp(o.g); mean[2] += clamp(o.b); mean[3]++; }
    if (brush) { const c = byChart[of[t]], a = AX[c.d], q = [0, 0, 0]; if (around) { const A = around.axis, x1 = x - around.at[0], y1 = y - around.at[1], z1 = z - around.at[2]; q[0] = A[1] * z1 - A[2] * y1; q[1] = A[2] * x1 - A[0] * z1; q[2] = A[0] * y1 - A[1] * x1; } else q[turned] = 1; let u = q[a[0]] * a[1], v = -q[a[2]] * a[3]; const l = Math.hypot(u, v); if (l < 1e-9) { u = 1; v = 0; } else { u /= l; v /= l; } brush[j] = (u * 0.5 + 0.5) * 255; brush[j + 1] = (v * 0.5 + 0.5) * 255; brush[j + 2] = l < 1e-9 ? 0 : 255; }
  }
  // Around every piece its own colours go on for a while: smaller versions of the picture and JPEG both look a little beyond the edge.
  { let front = [], m = mean.slice(0, 3).map(v => srgb(v / (mean[3] || 1))); const done = new Uint8Array(N); for (let i = 0; i < N; i++) if (tri[i] >= 0) { done[i] = 1; const x = i % W; if ((x > 0 && tri[i - 1] < 0) || (x < W - 1 && tri[i + 1] < 0) || (i >= W && tri[i - W] < 0) || (i < N - W && tri[i + W] < 0)) front.push(i); }
    for (let n = 0; n < 12 && front.length; n++) { const next = []; for (const i of front) { const x = i % W; for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) { if (j < 0 || j >= N || done[j]) continue; done[j] = 1; next.push(j); for (const a of brush ? [color, orm, brush] : [color, orm]) for (let k = 0; k < 3; k++) a[j * 4 + k] = a[i * 4 + k]; } } front = next; }
    for (let i = 0; i < N; i++) if (!done[i]) { const j = i * 4; color[j] = m[0]; color[j + 1] = m[1]; color[j + 2] = m[2]; orm[j] = 230; orm[j + 1] = 140; if (brush) { brush[j] = 255; brush[j + 1] = 128; brush[j + 2] = 255; } } }
  let normal = null; if (height) {
    normal = new Uint8ClampedArray(N * 4); for (let i = 0; i < N; i++) { const j = i * 4, t = tri[i]; normal[j] = normal[j + 1] = 128; normal[j + 2] = normal[j + 3] = 255; if (t < 0) continue; const s = S * byChart[of[t]].k, x = i % W, l = x > 0 && tri[i - 1] >= 0 ? i - 1 : i, r = x < W - 1 && tri[i + 1] >= 0 ? i + 1 : i, a = i >= W && tri[i - W] >= 0 ? i - W : i, b = i < N - W && tri[i + W] >= 0 ? i + W : i; const du = r === l ? 0 : (height[r] - height[l]) / (r - l) * s, dv = a === b ? 0 : (height[b] - height[a]) / ((b - a) / W) * s, m = 1 / Math.hypot(du, dv, 1); normal[j] = (-du * m * 0.5 + 0.5) * 255; normal[j + 1] = (dv * m * 0.5 + 0.5) * 255; normal[j + 2] = (m * 0.5 + 0.5) * 255; }
  }

  const table = new Map(), index = new Uint32Array(nTri * 3), vp = [], vn = [], vt = []; for (let i = 0; i < nTri * 3; i++) { const h = `${id[i]},${of[i / 3 | 0]},${Math.round(nor[i * 3] * 500)},${Math.round(nor[i * 3 + 1] * 500)},${Math.round(nor[i * 3 + 2] * 500)}`; let v = table.get(h); if (v == null) { table.set(h, v = vp.length / 3); vp.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); vn.push(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]); vt.push(uv[i * 2] / W, uv[i * 2 + 1] / H); } index[i] = v; }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.Float32BufferAttribute(vp, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(vn, 3)); out.setAttribute('uv', new THREE.Float32BufferAttribute(vt, 2)); out.setIndex(vp.length / 3 < 65536 ? new THREE.BufferAttribute(new Uint16Array(index), 1) : new THREE.BufferAttribute(index, 1));
  return { geometry: out, W, H, color, orm, normal, brush, mean: mean.slice(0, 3).map(v => v / (mean[3] || 1)), charts: charts.length };
}
export function picture(px, W, H, color = false, most = 0, quality = 0.72) {
  let c = new OffscreenCanvas(W, H); c.getContext('2d').putImageData(new ImageData(px, W, H), 0, 0); if (most && Math.max(W, H) > most) { const k = most / Math.max(W, H), s = new OffscreenCanvas(Math.max(8, W * k), Math.max(8, H * k)), x = s.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, s.width, s.height); c = s; }
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; if (color) t.colorSpace = THREE.SRGBColorSpace; t.userData.mimeType = 'image/jpeg'; c.quality = color ? 0.82 : quality; return t;
}
