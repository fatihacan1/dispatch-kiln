import test from 'node:test';
import assert from 'node:assert/strict';
const m = await import('../src/motion.js'), glb = await import('../src/glb.js'), check = await import('../src/check.js');
const cube = (name, [x, y, z], s = 1) => { const p = (a, b, c) => [x + (a - 0.5) * s, y + (b - 0.5) * s, z + (c - 0.5) * s], q = (a, b, c, d) => [...a, ...b, ...c, ...a, ...c, ...d]; return { name, tri: [...q(p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)), ...q(p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)), ...q(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)), ...q(p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)), ...q(p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)), ...q(p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1))] }; };
const near = (a, b, e = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < e, `${a} is not ${b}`));
test('finds what floats and what is hidden', () => {
  const r = check.touch([cube('base', [0, 0, 0]), cube('on', [0, 0, 1]), cube('floats', [0, 0, 2.2]), cube('hidden', [0, 0, 0], 0.3)]); assert.deepEqual(r.loose.map(g => g.names), [['floats']]); assert.ok(Math.abs(r.loose[0].gap - 0.2) < 0.04, String(r.loose[0].gap)); assert.equal(r.loose[0].to, 'on'); assert.deepEqual(r.inside, [{ name: 'hidden', in: 'base' }]);
  assert.match(check.words(r).join('\n'), /floats touches nothing/); assert.deepEqual(check.touch([cube('a', [0, 0, 0]), cube('b', [3, 0, 0])]).loose, [], 'two things may stand on the floor side by side');
  assert.match(check.words({ loose: [], inside: [] }, { dark: { black: 0.8 } }).join(), /nearly black/);
});
test('a part rides on another', () => {
  const c = m.compile({ motions: [{ parts: ['door'], rotate: { z: '90*t' }, pivot: [1, 0, 0] }, { parts: ['wheel'], on: 'door', rotate: { y: '180*t' }, pivot: [0, 0, 0] }] }), at = m.stand(c, 'wheel', c.at(1), () => [0, 0, 0]);
  // a point beside the wheel's middle: first to the other side, then with the door
  const p = m.turn(at.q, m.up([0.5, 0, 0])).map((v, i) => v + at.p[i]); near(p, m.up([1, -1.5, 0]));
  const loop = m.compile({ motions: [{ parts: ['a'], on: 'b' }, { parts: ['b'], on: 'a' }] }); assert.throws(() => m.stand(loop, 'a', loop.at(0), () => [0, 0, 0]), /circle/);
});
test('joining GLBs: the later part wins, nothing is kept twice, nothing points outside', () => {
  const f = a => Buffer.from(new Float32Array(a).buffer), one = (name, x) => ({ name, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1], pos: f([0, 0, 0, 1, 0, 0, 0, 1, 0]), nor: f([0, 0, 1, 0, 0, 1, 0, 0, 1]), groups: [{ from: 0, count: 3, material: { name: 'a', color: [1, 0, 0, 1], metallic: 0, roughness: 0.5 } }] });
  const j = glb.read(glb.join([glb.make([one('a', 0), one('b', 1)]), glb.make([one('b', 5)])])); assert.deepEqual(j.json.nodes.map(n => [n.name, n.matrix[12]]), [['a', 0], ['b', 5]]); assert.equal(j.json.bufferViews.length, 2); assert.equal(j.json.materials.length, 1); assert.equal(glb.read(glb.join([glb.make([one('a', 0)])], { bare: true })).json.materials, undefined);
  const bad = glb.read(glb.make([one('a', 0)])); bad.json.bufferViews[0].byteLength = 1e6; assert.throws(() => glb.join([bad]), /outside/); const far = glb.read(glb.make([one('a', 0)])); far.json.images = [{ uri: 'http://example.com/x.png' }]; far.json.textures = [{ source: 0 }]; far.json.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 }; assert.equal(JSON.stringify(glb.read(glb.join([far])).json).includes('example.com'), false);
});
