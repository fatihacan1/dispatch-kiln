import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const SCULTA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../node_modules/sculta-3d/bin/sculta.mjs');
export const SPEC = topic => topic === 'three' ? Promise.resolve(THREE) : topic === 'sculta' || !topic ? sculta() : sculta(topic);
const sculta = topic => new Promise(r => execFile(process.execPath, [SCULTA, 'spec', ...(/^[a-z]+$/.test(topic || '') ? ['--topic', topic] : [])], { windowsHide: true }, (e, out, err) => r(out || err)));

export const HELP = port => `Kiln: 3D models that the user watches take shape, part by part. Base http://127.0.0.1:${port}, no token, JSON in and out.

WHICH WAY? You choose, for each job; the best looking result wins. The user watches live in all of them.
- three.js ("lang":"three")  the default for anything that should look good: machines, products, furniture, buildings, showpieces. Rounded edges,
                             real materials with wear and dirt, drawn labels, glass, light. Read GET /api/spec/three first.
- Sculta (no "lang")         quick, light, exact solids and 3D print, where beauty is not the point. GET /api/spec. Can wear the same materials.
- Blender                    characters, faces, cloth, sculpting, if the user has it: work with your Blender tools, the user watches at /#blender.
Three.js and Sculta steps can be mixed in one scene, in any order.

HOW TO WORK
1. POST /api/scenes {"title":"Vault door"} -> {id}. The user can open it at once (Dispatch shows "Show live" in the chat).
2. POST /api/scenes/<id>/step {"title":"Door","lang":"three","code":"add('door', cyl(1, 0.2, {axis:'-y'}), mat.turnedSteel())"}
   One step for each thing a person would name, sent as soon as it is written: every step appears live. Titles in the user's language.
   Later steps can use the parts of earlier ones. -> {changed:[{name,min,max}], removed, triangles, bytes, log, warnings}
   Refused code changes nothing; the error names the line. {"n":3,...} writes step 3 anew. DELETE /api/scenes/<id>/step?n=3 takes it out.
   Read "warnings": parts that touch nothing, parts nobody can see, names used twice.
3. POST /api/scenes/<id>/look {"to":"C:/.../look.png"} writes a picture: the model as the user sees it, from four sides. Also one view:
   "view": hero front back right left top iso, or "turn":-25,"tilt":10 in degrees, and closer: "part":"wheel*" or "zoom":2; "t":3.5 is a moment
   of the movement. "renderer" in the answer says what drew it; if it says sculta, it is not what the user sees.
4. POST /api/scenes/<id>/animate moves parts, when that makes sense:
   {"vars":{"a":"200*t"},"seconds":8,"motions":[{"parts":["wheel_*"],"rotate":{"y":"a"}},{"parts":["piston"],"move":{"x":"0.3*sin(a*pi/180)"}}]}
   Formulas of t (seconds) and your vars, in order. rotate is in degrees, about the part's own middle or "pivot":[x,y,z]; move is in the
   scene's unit. "on":"door" lets a part ride on another: a wheel turns while the door it sits on swings. A part has one motion, the last that
   names it. sin cos tan asin acos atan atan2 sqrt abs min max floor mod clamp smooth(x,from,to) pi; sin and cos take radians. "seconds" is
   the length of the exported loop: let it end as it began. Empty motions stop it.
5. POST /api/scenes/<id>/done when finished. Always. Its "warnings" look at the whole model.
6. POST /api/scenes/<id>/save {"to":"C:/.../model.glb"} also .stl and .obj. The GLB carries textures and movement; the answer gives its size.

TOWARDS A BEAUTIFUL MODEL (suggestions)
- Think of the real thing first: how is it built, what holds what, what do hands touch, where does it wear? Build that.
- Big shapes, then a picture; then the parts that make it work; then screws, seams, handles, cables, labels, feet. A showpiece has 30 or more parts.
- Look after every few steps and judge it like a stranger: outline, contrast between neighbours, scale of the details, anything floating or cut off.
  Take close-ups too ("part"). Write weak steps anew ("n"); two or three rounds are normal.
- Few materials, clearly different: rough next to polished, one accent. Very dark colours hide all shape; dark iron is about 0.1, not 0.02.

GET /api/spec/three          three.js steps: everything in scope, all materials.
GET /api/spec                the Sculta-Pipe language; /api/spec/curves, deform, scene, uv, remesh for more.
GET /api/scenes              all scenes; GET /api/scenes/<id> one: steps with code, parts, and "edits".
                             "edits" are the user's own changes by hand (move, rotate, scale, color, hidden). Keep them; do not undo them.
POST /api/scenes/<id>/edit   {"part":"boiler","color":[0.1,0.3,0.2]} or {"part":"boiler","reset":true}
POST /api/scenes/<id>/to-blender   brings a model into the open Blender. The Blender view needs the "MCP for Blender" add-on; it shows colours, not textures.
DELETE /api/scenes/<id>      only when the user asks.

SCULTA IN SHORT: Z is up; X, Y, Z in metres unless the first step says units("mm"). name = shape | op | op. Names with _ stay hidden helpers.
Make cutters longer than what they cut. Two inst() calls of one prototype share a name and the first silently disappears: always give inst(..., name="wheel").
Give every visible part mat("steel", color=(r,g,b), metallic=0..1, roughness=0..1), colors 0..1 linear. For real materials add to the step
"materials":{"wheel_*":{"use":"castIron","wear":0.5},"rim":"brass"}: the names are those of mat in /api/spec/three, the textures are laid on by themselves.
`;

const THREE = `THREE.JS STEPS: {"title":"...","lang":"three","code":"..."}
Plain JavaScript, run once, without network, files or a page. Z is up, the front faces -Y, as in Sculta. The unit is metres unless a line in the first step says
units("mm"). Every step runs on its own: variables do not live on, parts do. It has 20 seconds. console.log(...) comes back as "log".

PARTS
add(name, shape, material)             shape: a geometry, a mesh, a group or a list of them. Names are letters, digits, _ ; parts that move apart need names apart.
copies(name, shape, material, places)  the same part many times, name_0, name_1 …; places: [[x,y,z], {at, turn:[rx,ry,rz], scale}, …] or around(…), grid(…)
part("door")                           an earlier part as geometry, also a Sculta one, to cut or measure it; add() under the same name replaces it
bounds("door")                         {min, max, center, size} of a part or a shape
dress("wheel_*", material)             gives earlier parts a new material, also Sculta ones
has("door")                            true when there is such a part

SHAPES, all about their middle, edges softened by themselves (bevel: 0 for none). axis: 'x' '-x' 'y' '-y' 'z' '-z' or [x,y,z], where the front points.
box(x, y, z, {bevel})    cyl(r, h, {axis, r2, hole, bevel, seg, arc})    ball(r)    ring(R, r, {axis, arc})
lathe([[radius, height], …], {axis, seg, arc})        a turned profile; height grows along the axis. The best friend of machines
extrude([[x,y], …] or THREE.Shape, depth, {axis, bevel, round, holes:[[[x,y], …]]})   starts at 0, grows along the axis
tube([[x,y,z], …], r or t => r, {sides, sharp, closed})   pipes and cables       text("WARDEN", {size, depth, axis, spacing})   raised letters
cut(a, b, …)  join(a, b, …)  common(a, b)             solids: take away, unite, keep what both share (closed shapes only)
at(x, [x,y,z])  turn(x, rx, ry, rz)                   move and turn (degrees); they change x itself: use x.clone() for a second one
around(n, r, {axis, at, from, arc})  grid(nx, ny, dx, dy, {at, axis})   places for copies. around() turns each copy: model the one on the right
merge([…])  smooth(shape, angle)
THREE is there too, with RoundedBoxGeometry, ConvexGeometry, ParametricGeometry, SVGLoader, BufferGeometryUtils. Its cylinders and lathes stand along Y.

MATERIALS  mat.castIron({color, wear, dirt, …})
Metal    steel brushedSteel turnedSteel gunmetal blackSteel castIron brass bronze copper gold aluminium chrome galvanized rust
Coated   paint enamel carPaint     Other   plastic rubber wood leather fabric concrete stone marble ceramic     Plain   glass frostedGlass lamp plain
color '#8c1218' or [r,g,b] linear   rough 0..1   wear 0..1 rubbed or chipped edges   dirt 0..1 in corners   rust 0..1   scratches 0..1
grain 'x' 'y' 'z' brushed that way, 'round' turned about an axis (around:{axis:'-y', at:[x,y,z]})   bare colour of the worn metal
detail 1 is normal, 2 to 3 for small things seen close, 0.4 for what is large and dull: it decides the file size
paint, enamel: under. wood: dark, varnish. brass, bronze, copper: patina. glass: thickness, tint. lamp: power (2 to 3 glows). plain: metal, rough
Edges, corners and shade are measured on each part, and the result is baked into ordinary GLB textures.

DRAWN THINGS
const label = draw(1024, 512, (c, w, h) => { c.font = '700 120px Geist'; c.fillText('KASA 01', 60, 200); });    a canvas, clear where nothing is drawn
mat.enamel({ layers: decal({ image: label, at: [x,y,z], facing: '-y', size: [0.4, 0.2], raise: 0.001 }) })     pressed onto the part from one side
mat.custom({ color, rough, paint: (p, o) => { … } })   your own, spot by spot. p: x y z, nx ny nz, edge, cave, ao (1 open, 0 hidden). Set o.r o.g o.b
   (linear), o.metal, o.rough, o.h (height in metres). The same function works as "layers" of any material. Helpers: noise fbm cells ramp mix clamp rnd rgb
new THREE.MeshPhysicalMaterial({ map: texture(label) }) works too, with the UVs of the shape or boxUV(shape, size).

EXAMPLE
const C = [0, 0, 1.2];
add('door', at(lathe([[0,0],[0.9,0],[0.9,0.16],[0.88,0.18],[0.74,0.18],[0.72,0.12],[0,0.12]], {seg: 128, axis: '-y'}), C), mat.turnedSteel({ wear: 0.4 }));
copies('bolt', cyl(0.035, 0.04, { axis: '-y', seg: 6 }), mat.steel({ dirt: 0.4 }), around(12, 0.81, { axis: '-y', at: [0, -0.2, 1.2] }));
`;
