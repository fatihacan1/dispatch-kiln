import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const SCULTA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../node_modules/sculta-3d/bin/sculta.mjs');
export const SPEC = topic => new Promise(r => execFile(process.execPath, [SCULTA, 'spec', ...(/^[a-z]+$/.test(topic || '') ? ['--topic', topic] : [])], { windowsHide: true }, (e, out, err) => r(out || err)));
export const HELP = port => `Kiln: 3D models that the user watches take shape, part by part. Base http://127.0.0.1:${port}, no token, JSON in and out.
Good for machines, vehicles, furniture, buildings, products and 3D prints. For faces, animals, cloth or image textures use Blender.

HOW TO WORK
1. POST /api/scenes {"title":"Steam locomotive"} -> {id}. The user can open it at once (Dispatch shows "Show live" in the chat).
2. POST /api/scenes/<id>/step {"title":"Boiler","code":"boiler = cyl(0.8, 4, axis=x, at=(0,0,2)) | mat(...)"}
   One step for each thing a person would name (6 to 15 of them), sent as soon as it is written: every step appears live. Titles in the
   user's language. Later steps can use the names of earlier ones. -> {changed:[{name,min,max}], removed, warnings}
   Refused code changes nothing; the error says why. {"n":3,...} writes step 3 anew. DELETE /api/scenes/<id>/step?n=3 takes it out.
   READ "warnings": two inst() calls of one prototype share a name and the first silently disappears. Always give inst(..., name="wheel").
3. POST /api/scenes/<id>/look {"to":"C:/.../look.png"} writes a picture from four sides
   (or "view": front back right left top iso). Look at it before you say it is finished.
4. POST /api/scenes/<id>/animate moves parts, when that makes sense:
   {"vars":{"a":"200*t"},"seconds":8,"motions":[{"parts":["wheel_*"],"rotate":{"y":"a"}},{"parts":["piston"],"move":{"x":"0.3*sin(a*pi/180)"}}]}
   Formulas of t (seconds) and your vars, in order. rotate is in degrees, about the part's own middle or "pivot":[x,y,z]; move is in the
   script's unit. sin cos tan asin acos atan atan2 sqrt abs min max floor mod clamp smooth pi; sin and cos take radians. The part that
   should turn on its own needs its own name. "seconds" is the length of the exported loop. Empty motions stop it.
5. POST /api/scenes/<id>/done when finished. Always.
6. POST /api/scenes/<id>/save {"to":"C:/.../model.glb"} also .stl and .obj. The GLB carries the movement.

GET /api/spec                the Sculta-Pipe language. Read it before the first step. /api/spec/curves, deform, scene, uv, remesh for more.
GET /api/scenes              all scenes; GET /api/scenes/<id> one: steps with code, parts, and "edits".
                             "edits" are the user's own changes by hand (move, rotate, scale, color, hidden). Keep them; do not undo them.
POST /api/scenes/<id>/edit   {"part":"boiler","color":[0.1,0.3,0.2]} or {"part":"boiler","reset":true}
DELETE /api/scenes/<id>      only when the user asks.

BLENDER
The scene "blender" mirrors the open Blender live: work in Blender with your Blender tools, and the user watches at /#blender. It needs the
"MCP for Blender" add-on. Colors come over, image textures do not. POST /api/scenes/<id>/to-blender brings a Kiln model into the open Blender.

SCULTA IN SHORT: Z is up; X, Y, Z in metres unless the first step says units("mm"). name = shape | op | op. Names with _ stay hidden helpers.
Make cutters longer than what they cut. Give every visible part mat("steel", color=(r,g,b), metallic=0..1, roughness=0..1), colors 0..1 linear.
Detail comes from many small honest parts: bolts, rims, seams, handles, bevels.
`;
