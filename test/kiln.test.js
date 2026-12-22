import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.KILN_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-test-'));
const m = await import('../src/motion.js'), glb = await import('../src/glb.js'), s = await import('../src/scenes.js');
const near = (a, b, e = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < e, `${a} is not ${b}`));
test('formulas', () => {
  const f = (x, v = {}) => m.formula(x)(v); assert.equal(f('1+2*3'), 7); assert.equal(f('-2**2'), -4); assert.equal(f('(1-4)/2'), -1.5); assert.equal(f('10-3-2'), 5); assert.equal(f('max(1, a)*2', { a: 4 }), 8); assert.equal(f('-7 % 5'), 3); assert.equal(f(3), 3);
  for (const x of ['process.exit()', 'constructor', 'toString(1)', '1+', '(1', 'a b', '']) assert.throws(() => f(x), undefined, x);
});
test('a part turns about its pivot', () => { const c = m.compile({ vars: { a: '90*t' }, motions: [{ parts: ['w_*'], rotate: { z: 'a' }, pivot: [1, 0, 0] }] }); const p = m.pose(c.find('w_1'), c.at(1), [9, 9, 9]); near(p.p, m.up([1, -1, 0])); assert.equal(c.find('x'), null); });
test('an edit keeps the middle in place', () => { const M = m.editMatrix({ rotate: [0, 0, 90], scale: [2, 1, 1] }, [1, 2, 3]), c = m.up([1, 2, 3]); near([0, 1, 2].map(k => M[k] * c[0] + M[4 + k] * c[1] + M[8 + k] * c[2] + M[12 + k]), c); const p = m.up([2, 2, 3]); near([0, 1, 2].map(k => M[k] * p[0] + M[4 + k] * p[1] + M[8 + k] * p[2] + M[12 + k]), m.up([1, 4, 3])); });
test('a scene grows step by step', async () => {
  const { id } = s.create({ title: 'Çark' }); assert.equal(s.live().id, id); const a = await s.step(id, { title: 'Base', code: 'units("mm")\nbase = box(40, 20, 10)' }); assert.deepEqual(a.changed[0], { name: 'base', min: [-20, -10, -5], max: [20, 10, 5] });
  const b = await s.step(id, { title: 'Wheels', code: '_w = cyl(5, 2, axis=y)\nwheels = inst(_w, at=[(-10,11,0),(10,11,0)], name="wheel")' }); assert.deepEqual(b.changed.map(p => p.name).sort(), ['wheel_0', 'wheel_1']); assert.equal(b.warnings, undefined);
  const c = await s.step(id, { title: 'More', code: 'more = inst(_w, at=[(0,-11,0)], name="wheel")' }); assert.match(c.warnings[0], /wheel_/);
  await s.drop(id, 3); await assert.rejects(s.step(id, { title: 'Bad', code: 'x = nonsense(1)' }), /nonsense/); assert.equal(s.get(id).steps.length, 2);
  await s.step(id, { n: 1, code: 'units("mm")\nbase = box(50, 20, 10)' }); assert.equal(s.get(id).steps[0].title, 'Base'); assert.deepEqual(s.get(id).steps[1].parts, ['wheel_0', 'wheel_1']);
  assert.throws(() => s.animate(id, { motions: [{ parts: ['nothing'] }] }), /no part/); assert.equal(s.animate(id, { seconds: 2, motions: [{ parts: ['wheel_*'], rotate: { y: '360*t' } }] }).moving, 2);
  s.edit(id, { part: 'base', move: [1, 0, 0], hidden: true }); assert.deepEqual(s.edit(id, { part: 'base', reset: true, move: [2, 0, 0] }).edits.base, { move: [2, 0, 0] }); s.edit(id, { part: 'base', reset: true });
  s.edit(id, { part: 'base', move: [0, 0, 5], color: [1, 0, 0] }); const { json } = glb.read(await s.out(id, 'glb')); assert.equal(json.animations[0].channels.length, 4); assert.ok(json.nodes.some(n => n.name === 'base.edit' && Math.abs(n.matrix[13] - 0.005) < 1e-9));
  const t = glb.triangles(await s.out(id, 'glb'), 0.001), base = t.find(p => p.name === 'base').tri; near([Math.min(...base.filter((_, i) => i % 3 === 2)), Math.max(...base.filter((_, i) => i % 3 === 0))], [0, 25], 1e-3); for (const k of ['stl', 'obj', 'png']) assert.ok((await s.out(id, k)).length > 500, k); s.done(id); assert.equal(s.live(), null); s.remove(id); assert.equal(s.list().length, 0);
});
test('triangles from Blender become a GLB', () => { const f = a => Buffer.from(new Float32Array(a).buffer), look = c => ({ name: 'a', color: [...c, 1], metallic: 0, roughness: 0.5, emissive: [0, 0, 0] }); const b = glb.make([{ name: 'T', matrix: [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 2, 0, 1], pos: f([0, 0, 0, 1, 0, 0, 0, 1, 0]), nor: f([0, 0, 1, 0, 0, 1, 0, 0, 1]), groups: [{ from: 0, count: 3, material: look([1, 0, 0]) }] }]); const [p] = glb.parts(glb.read(b)); near(p.min, [0, 0, 2]); near(p.max, [1, 1, 2]); assert.equal(p.tris, 1); });
test.after(() => fs.rmSync(process.env.KILN_DATA, { recursive: true, force: true }));
