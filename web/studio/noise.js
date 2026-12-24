// Noise in space: a texture made of it has no seams, whatever the unwrapping looks like.
const PERM = new Uint8Array(1024), VAL = new Float32Array(256); { let s = 11; const r = () => (s = s * 16807 % 2147483647) / 2147483647, o = Array.from({ length: 256 }, (_, i) => i); for (let i = 255; i > 0; i--) { const j = r() * (i + 1) | 0; [o[i], o[j]] = [o[j], o[i]]; } for (let i = 0; i < 1024; i++) PERM[i] = o[i & 255]; for (let i = 0; i < 256; i++) VAL[i] = r(); }
/** 0..1, smooth. */
export function noise(x, y = 0, z = 0) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z); let u = x - X, v = y - Y, w = z - Z; u *= u * (3 - 2 * u); v *= v * (3 - 2 * v); w *= w * (3 - 2 * w);
  const i = X & 255, j = Y & 255, k = Z & 255, A = PERM[i] + j, B = PERM[i + 1] + j, a = PERM[A] + k, b = PERM[B] + k, c = PERM[A + 1] + k, d = PERM[B + 1] + k;
  const p = VAL[PERM[a]], q = VAL[PERM[c]], r = VAL[PERM[a + 1]], s = VAL[PERM[c + 1]], l = p + (VAL[PERM[b]] - p) * u, m = q + (VAL[PERM[d]] - q) * u, n = r + (VAL[PERM[b + 1]] - r) * u, o = s + (VAL[PERM[d + 1]] - s) * u, e = l + (m - l) * v;
  return e + (n + (o - n) * v - e) * w;
}
/** 0..1 around 0.5, with finer and finer detail. */
export function fbm(x, y = 0, z = 0, octaves = 4) { let s = 0, a = 0.5, t = 0; for (let i = 0; i < octaves; i++) { s += a * noise(x, y, z); t += a; x = x * 2.03 + 17.1; y = y * 2.03 + 5.7; z = z * 2.03 + 9.2; a *= 0.5; } return s / t; }
/** Distance to the nearest of scattered points, about 0..1; and a number of its own for that cell. */
export const cell = { d: 0, id: 0 };
export function cells(x, y = 0, z = 0) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z); let best = 9, id = 0;
  for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) { const a = X + i, b = Y + j, c = Z + k, h = PERM[PERM[PERM[a & 255] + (b & 255)] + (c & 255)], dx = a + VAL[h] - x, dy = b + VAL[PERM[h]] - y, dz = c + VAL[PERM[h + 1]] - z, d = dx * dx + dy * dy + dz * dz; if (d < best) { best = d; id = VAL[PERM[h + 7]]; } }
  cell.d = Math.sqrt(best); cell.id = id; return cell.d;
}
export const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x, mix = (a, b, t) => a + (b - a) * t, ramp = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const seeded = (s = 7) => () => (s = s * 16807 % 2147483647) / 2147483647;
