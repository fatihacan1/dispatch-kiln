// How parts move. Agents write short formulas of t (seconds); the page plays them and the server bakes them into an exported GLB,
// so both use this file. Everything here is Z-up, the way Sculta and Blender count.
const FN = { sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2, sqrt: Math.sqrt, abs: Math.abs, min: Math.min, max: Math.max, floor: Math.floor, mod: (a, b) => ((a % b) + b) % b, clamp: (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), smooth: (x, a = 0, b = 1) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); } };
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** A formula as a function of its variables. Its own small parser: nothing an agent writes is run as JavaScript. */
export function formula(src) {
  if (typeof src === 'number') return () => src;
  const text = String(src), tokens = text.match(/\d+\.?\d*(?:e[-+]?\d+)?|\.\d+|[a-z_]\w*|\*\*|[-+*/%(),^]|\S/gi) || []; let i = 0;
  const fail = what => { throw new Error(`"${text}": ${what}`); };
  const eat = x => tokens[i] === x && (i++, true);
  const sum = () => { let a = product(); for (;;) { if (eat('+')) { const l = a, r = product(); a = v => l(v) + r(v); } else if (eat('-')) { const l = a, r = product(); a = v => l(v) - r(v); } else return a; } };
  const product = () => { let a = sign(); for (;;) { if (eat('*')) { const l = a, r = sign(); a = v => l(v) * r(v); } else if (eat('/')) { const l = a, r = sign(); a = v => l(v) / r(v); } else if (eat('%')) { const l = a, r = sign(); a = v => FN.mod(l(v), r(v)); } else return a; } };
  const sign = () => { if (eat('-')) { const a = sign(); return v => -a(v); } if (eat('+')) return sign(); return power(); };
  const power = () => { const a = atom(); if (eat('**') || eat('^')) { const b = sign(); return v => a(v) ** b(v); } return a; };
  const atom = () => {
    const x = tokens[i++]; if (x === undefined) fail('it ends too early');
    if (/^[\d.]/.test(x)) { const n = Number(x); return () => n; }
    if (x === '(') { const a = sum(); if (!eat(')')) fail('a ) is missing'); return a; }
    if (!/^[a-z_]/i.test(x)) fail(`"${x}" is not expected here`);
    if (eat('(')) {
      if (!own(FN, x)) fail(`there is no function ${x}; use ${Object.keys(FN).join(', ')}`);
      const f = FN[x], args = []; if (!eat(')')) { do args.push(sum()); while (eat(',')); if (!eat(')')) fail('a ) is missing'); }
      return v => f(...args.map(a => a(v)));
    }
    if (x === 'pi') return () => Math.PI;
    return v => { if (!own(v, x)) fail(`${x} is not known; t, pi and your vars are`); return v[x]; };
  };
  const all = sum(); if (i < tokens.length) fail(`"${tokens[i]}" is not expected here`); return all;
}

export const glob = p => new RegExp(`^${String(p).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
const axis = o => ['x', 'y', 'z'].map(k => formula(o?.[k] ?? 0));

/** `{vars, motions:[{parts, pivot, rotate:{x,y,z} in degrees, move:{x,y,z}, on}]}` ready to be asked for any moment. */
export function compile(animation) {
  const vars = Object.entries(animation?.vars || {}).map(([k, f]) => [k, formula(f)]);
  const motions = (animation?.motions || []).map(m => ({ parts: [m.parts].flat().map(glob), pivot: Array.isArray(m.pivot) ? m.pivot.map(Number) : null, rotate: axis(m.rotate), move: axis(m.move), on: m.on ? String(m.on) : null }));
  return {
    find: name => motions.findLast(m => m.parts.some(p => p.test(name))) || null,
    at: t => { const v = { t }; for (const [k, f] of vars) v[k] = f(v); return v; },
    motions,
  };
}
const rad = Math.PI / 180;
/** Turned about X, then Y, then Z, as rot(rx,ry,rz) does. */
export function quat([x, y, z]) {
  const [a, b, c] = [x, y, z].map(d => d * rad / 2), [sa, ca, sb, cb, sc, cc] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b), Math.sin(c), Math.cos(c)];
  return [sa * cb * cc - ca * sb * sc, ca * sb * cc + sa * cb * sc, ca * cb * sc - sa * sb * cc, ca * cb * cc + sa * sb * sc];
}
export function turn([x, y, z, w], [a, b, c]) { const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a); return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx]; }
/** Z-up to the Y-up of glTF. */
export const up = ([x, y, z]) => [x, z, -y];
/** Where a part is at that moment, as glTF wants it: `{p, q}`. `unit` turns the script's unit into metres. */
export function pose(motion, vars, center, unit = 1) {
  const q = quat(motion.rotate.map(f => f(vars))), mv = motion.move.map(f => f(vars)), c = motion.pivot || center, r = turn(q, c);
  const [qx, qy, qz] = up(q); return { p: up(c.map((v, i) => (v + mv[i] - r[i]) * unit)), q: [qx, qy, qz, q[3]] };
}
/** The same for a part by its name, with what it rides on: the wheel turns, and swings with the door it sits on. */
export function stand(moves, name, vars, centers, unit = 1, deep = 0) {
  const m = moves.find(name); if (!m) return { p: [0, 0, 0], q: [0, 0, 0, 1] }; const own = pose(m, vars, centers(name), unit); if (!m.on || m.on === name) return own; if (deep > 8) throw new Error(`"on" goes round in a circle at ${name}`);
  const b = stand(moves, m.on, vars, centers, unit, deep + 1), [x, y, z, w] = b.q, [a, c, d, e] = own.q, t = turn(b.q, own.p); return { p: t.map((v, i) => v + b.p[i]), q: [w * a + x * e + y * d - z * c, w * c - x * d + y * e + z * a, w * d + x * c - y * a + z * e, w * e - x * a - y * c - z * d] };
}
/** What the user changed by hand, as a glTF matrix (column by column) about the part's own middle. */
export function editMatrix(e, center, unit = 1) {
  const q = quat(e.rotate || [0, 0, 0]), s = e.scale || [1, 1, 1], mv = e.move || [0, 0, 0];
  const [x, y, z, w] = [...up(q), q[3]], [sx, sy, sz] = [s[0], s[2], s[1]], c = up(center.map(v => v * unit)), m = up(mv.map(v => v * unit));
  const col = [[(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx], [2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy], [2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz]];
  const t = [0, 1, 2].map(i => c[i] + m[i] - col[0][i] * c[0] - col[1][i] * c[1] - col[2][i] * c[2]);
  return [...col[0], 0, ...col[1], 0, ...col[2], 0, ...t, 1];
}
