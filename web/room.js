// The room a model stands in: light, floor, backdrop, camera and the way a picture is made. The page the user watches and the studio that
// draws pictures for the agent both use this file, so both see the same thing.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export const VIEWS = { hero: [0.62, 0.24], iso: [0.62, 0.5], front: [0, 0.001], back: [Math.PI, 0.001], right: [Math.PI / 2, 0.001], left: [-Math.PI / 2, 0.001], top: [0, Math.PI / 2 - 0.001] };
/** Large soft lamps around a dark room: metal needs something to reflect, and dark metal needs it most. */
function lamps(gl) {
  const s = new THREE.Scene(), pane = (w, h, at, power, color = '#ffffff') => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide })); m.position.set(...at); m.lookAt(0, 0, 0); s.add(m); };
  s.add(new THREE.Mesh(new THREE.SphereGeometry(30, 48, 32), new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying vec3 p; void main(){ float y = normalize(p).y; vec3 c = mix(vec3(.1,.1,.105), vec3(.34,.36,.4), smoothstep(-.15, .9, y)); c = mix(c, vec3(.075,.068,.062), smoothstep(.05, -.5, y)); gl_FragColor = vec4(c, 1.); }' })));
  pane(11, 7, [-5, 13, 7], 6.5, '#fff6ea'); pane(3, 13, [14, 3, 5], 6, '#eaf1ff'); pane(1.4, 13, [-14, 2, 5], 8, '#fff0dc'); pane(9, 2.2, [2, 6, 15], 3.2); pane(5, 9, [10, 4, -12], 2.8, '#dfe9ff'); pane(4, 9, [-11, 4, -11], 2.6, '#ffe9cf'); pane(16, 5, [0, -10, 8], 0.35);
  const g = new THREE.PMREMGenerator(gl), t = g.fromScene(s, 0.008).texture; g.dispose(); s.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); return t;
}
/** One broken pixel would spread over the whole picture through the glow, so it takes the colour of a neighbour instead. */
const GUARD = { uniforms: { tDiffuse: { value: null } }, vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: `varying vec2 u; uniform sampler2D tDiffuse; bool ok(vec4 c){ uvec4 b = floatBitsToUint(c) & 0x7f800000u; return all(notEqual(b, uvec4(0x7f800000u))); }
void main(){ vec4 c = texture2D(tDiffuse, u); if(!ok(c)){ vec2 p = 1. / vec2(textureSize(tDiffuse, 0)); c = vec4(0., 0., 0., 1.); for(int i = 1; i < 6; i++){ vec4 a = texture2D(tDiffuse, u + vec2(float(i), 0.) * p), b = texture2D(tDiffuse, u - vec2(0., float(i)) * p); if(ok(a)){ c = a; break; } if(ok(b)){ c = b; break; } } } float m = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(m > 5. ? c.rgb * 5. / m : c.rgb, 1.); }` };
export class Room {
  /** `effort`: 2 everything, 1 without contact shadows and glow, 0 coarse as well. */
  constructor(canvas, { stage = '#111113', effort = 2, keep = false } = {}) {
    this.canvas = canvas; this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: keep, powerPreference: 'high-performance' }); const gl = this.gl; gl.shadowMap.enabled = true; gl.shadowMap.type = THREE.PCFShadowMap; gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 1.08;
    this.world = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(32, 1, 0.01, 1000); this.effort = effort; this.w = this.h = 0; this.dpr = 1; const world = this.world, c = new THREE.Color(stage);
    this.sun = new THREE.DirectionalLight(0xfff1dc, 2.3); this.sun.castShadow = true; this.sun.shadow.mapSize.set(4096, 4096); this.sun.shadow.radius = 5; this.rim = new THREE.DirectionalLight(0xdfe8ff, 0.8); this.fill = new THREE.DirectionalLight(0xffffff, 0.35); world.add(this.sun, this.sun.target, this.rim, this.rim.target, this.fill, this.fill.target);
    // Behind the model it is a little lighter, so that a dark one still has an outline.
    this.backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { stage: { value: c }, shape: { value: 1 } }, vertexShader: 'varying vec2 u; void main(){ u = position.xy; gl_Position = vec4(position.xy, 1., 1.); }', fragmentShader: 'varying vec2 u; uniform vec3 stage; uniform float shape; float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); } void main(){ float d = length((u - vec2(0., .06)) * vec2(min(shape, 1.35), 1.)); vec3 c = stage * 2.1 * (1. + 3.4 * exp(-d * d * 1.7)); gl_FragColor = vec4(c + (h(gl_FragCoord.xy) - .5) * .0016, 1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' })); this.backdrop.frustumCulled = false; this.backdrop.renderOrder = -10; this.backdrop.userData.flat = true; world.add(this.backdrop);
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.42 })); this.floor.rotation.x = -Math.PI / 2; this.floor.receiveShadow = true; world.add(this.floor);
    // The floor is a field of small square tiles. While the agent thinks, a ripple runs outward under the model.
    const field = this.field = { at: { value: new THREE.Vector2() }, r: { value: 1 }, t: { value: 0 }, busy: { value: 0 }, heat: { value: new THREE.Vector3(0.914, 0.725, 0.286) } };
    const tiles = this.tiles = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: field, vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }', fragmentShader: `varying vec3 vW; uniform vec2 at; uniform float r, t, busy; uniform vec3 heat; float hash(vec2 c){ return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){ vec2 p = (vW.xz - at) / r / .1, c = floor(p), f = abs(fract(p) - .5), w = fwidth(p); vec2 b = 1. - smoothstep(vec2(.16) - w * .5, vec2(.16) + w * .5, f); float d = length((c + .5) * .1), n = hash(c), far = smoothstep(2.3, .7, d), wave = mod(t, 3.2), ring = smoothstep(.55, 0., abs(d - wave)) * smoothstep(3.2, 1.2, wave); ring = floor(ring * (.55 + n * .6) * 4. + .5) / 4.; float a = b.x * b.y * clamp(1.4 - max(w.x, w.y), 0., 1.) * (far * .075 + ring * busy * .6); gl_FragColor = vec4(mix(vec3(.96), heat, ring * busy), a); }` })); tiles.rotation.x = -Math.PI / 2; tiles.renderOrder = -1; tiles.userData.flat = true; world.add(tiles);
    this.light();
  }
  light() { this.world.environment?.dispose(); this.world.environment = lamps(this.gl); this.world.environmentIntensity = 0.95; }
  /** After the browser took the graphics memory away and gave it back. */
  restore() { this.chain?.dispose?.(); this.composer = null; this.light(); }
  size(w, h, dpr = 1) { this.w = w; this.h = h; this.dpr = this.effort ? dpr : Math.min(1, dpr); this.gl.setPixelRatio(this.dpr); this.gl.setSize(w, h, false); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); this.backdrop.material.uniforms.shape.value = w / h; if (this.composer) { this.composer.setPixelRatio(this.dpr); this.composer.setSize(w, h); } }
  /** Floor, lamps and shadows for a model of radius `r` about `at`, standing at height `low`. */
  fit(at, r, low) {
    this.r = r; this.floor.position.y = low - r * 0.002; this.floor.scale.setScalar(r * 14); this.tiles.position.set(at.x, low - r * 0.003, at.z); this.tiles.scale.setScalar(r * 8); this.field.at.value.set(at.x, at.z); this.field.r.value = r; const put = (l, x, y, z) => { l.position.copy(at).add(new THREE.Vector3(x, y, z).multiplyScalar(r * 2)); l.target.position.copy(at); }; put(this.rim, -1.2, 0.9, -1.6); put(this.sun, 0.75, 1.55, 1.35); put(this.fill, -1.3, 0.35, 1.2);
    const s = this.sun.shadow; Object.assign(s.camera, { left: -r * 1.3, right: r * 1.3, top: r * 1.3, bottom: -r * 1.3, near: r * 0.1, far: r * 8 }); s.camera.updateProjectionMatrix(); s.normalBias = r * 0.003; this.cam.near = r / 100; this.cam.far = r * 60; this.cam.updateProjectionMatrix();
    this.ao?.updateGtaoMaterial({ radius: r * 0.09, distanceExponent: 1.4, thickness: r * 0.12, scale: 1.15, samples: 16, distanceFallOff: 1, screenSpaceRadius: false });
  }
  /** The camera looks at `at` from a side; everything within radius `r` is in the picture. */
  aim(at, r, turn, tilt, close = 1) { const c = this.cam, half = Math.atan(Math.tan(c.fov * Math.PI / 360) * Math.min(1, c.aspect)), d = r / Math.sin(half) * (c.aspect < 1 ? 0.94 : 0.8) / close; c.position.set(Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)).multiplyScalar(d).add(at); c.lookAt(at); c.near = Math.min(this.r / 100, d / 50); c.updateProjectionMatrix(); }
  /** As near as it gets with all of `box` in the picture. */
  frame(box, turn, tilt, close = 1) {
    const c = this.cam, at = box.getCenter(new THREE.Vector3()), out = new THREE.Vector3(Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)); c.position.copy(out).add(at); c.up.set(0, 1, 0); c.lookAt(at); c.updateMatrixWorld(true); const q = c.quaternion.clone().invert(), v = Math.tan(c.fov * Math.PI / 360) * 0.88, h = v * c.aspect, l = [];
    for (let i = 0; i < 8; i++) l.push(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(at).applyQuaternion(q)); let d = 1e-6, x = 0, y = 0; for (let n = 0; n < 24; n++) { d = Math.max(...l.map(p => Math.max(Math.abs(p.x - x) / h, Math.abs(p.y - y) / v) + p.z)); const X = l.map(p => p.x / (d - p.z)), Y = l.map(p => p.y / (d - p.z)); x += (Math.max(...X) + Math.min(...X)) / 2 * d - x; y += (Math.max(...Y) + Math.min(...Y)) / 2 * d - y; }
    d = Math.max(...l.map(p => Math.max(Math.abs(p.x - x) / h, Math.abs(p.y - y) / v) + p.z)); c.position.copy(at).addScaledVector(out, d / close).add(new THREE.Vector3(x, y, 0).applyQuaternion(c.quaternion)); c.near = Math.min(this.r / 100, d / close / 60); c.updateProjectionMatrix(); c.updateMatrixWorld(true);
  }
  #chain() {
    const { gl, world, cam, w, h } = this, t = new THREE.WebGLRenderTarget(w * this.dpr, h * this.dpr, { type: THREE.HalfFloatType, samples: 4 }), k = new EffectComposer(gl, t); k.setPixelRatio(this.dpr); k.setSize(w, h); k.addPass(new RenderPass(world, cam)); k.addPass(new ShaderPass(GUARD)); this.ao = new GTAOPass(world, cam, w, h); this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, radiusExponent: 1.4, rings: 2, samples: 16 }); this.ao.blendIntensity = 0.85; const hide = this.ao._overrideVisibility.bind(this.ao); this.ao._overrideVisibility = () => { hide(); world.traverse(o => { if (o.userData.flat && o.visible) { this.ao._visibilityCache.push(o); o.visible = false; } }); }; k.addPass(this.ao); k.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), 0.09, 0.5, 1.9)); k.addPass(new OutputPass()); this.composer = k; if (this.r) this.fit(this.sun.target.position.clone(), this.r, this.floor.position.y + this.r * 0.002);
  }
  /** `simple` while something is on screen that only the plain way can show (a part being laid, handles). */
  render(simple = false) { if (!this.w || !this.h) return; if (this.effort < 2 || simple) { this.gl.setRenderTarget(null); this.gl.render(this.world, this.cam); return; } if (!this.composer) this.#chain(); this.composer.render(); }
}
/** Sharp from the side as well, and shadows on everything. */
export function settle(node, gl) { const most = Math.min(8, gl.capabilities.getMaxAnisotropy()); node.traverse(m => { if (!m.isMesh) return; m.castShadow = !(m.material.transmission > 0.5); m.receiveShadow = true; for (const v of Object.values(m.material)) if (v?.isTexture) v.anisotropy = most; }); }
