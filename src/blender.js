// A live look into the open Blender. It speaks to the "MCP for Blender" add-on (the one Dispatch's own Blender tool uses) and only reads:
// selection, mode and the .blend stay as they are.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { make } from './glb.js';

const PORT = Number(process.env.KILN_BLENDER_PORT || process.env.DISPATCH_BLENDER_PORT || 9876);
export function run(code, ms = 30000) {
  return new Promise((resolve, reject) => {
    const s = net.connect(PORT, '127.0.0.1'); let got = ''; s.setEncoding('utf8'); s.setTimeout(ms, () => s.destroy(new Error('Blender did not answer; it may be busy')));
    s.on('connect', () => s.write(JSON.stringify({ type: 'execute_code', params: { code } }))); s.on('error', e => reject(e.code === 'ECONNREFUSED' ? Object.assign(new Error('Blender is not open, or its MCP add-on is not running'), { offline: true }) : e)); s.on('close', () => reject(new Error('Blender closed the connection')));
    s.on('data', d => { got += d; let j; try { j = JSON.parse(got); } catch { return; } s.destroy(); if (j.status === 'error') reject(new Error(j.message || 'Blender error')); else resolve(String(j.result?.result ?? '')); });
  });
}
// Every visible object that has a surface; the triangles of one whose fingerprint is known are not sent again.
const DUMP = `
import bpy, json, hashlib, numpy as np
known = json.loads(KNOWN); out = []; blob = open(FILE, "wb"); at = 0; total = 0
dg = bpy.context.evaluated_depsgraph_get()
def look(m):
    r = {"name": m.name if m else "none", "color": [0.8,0.8,0.8,1.0], "metallic": 0.0, "roughness": 0.5, "emissive": [0,0,0]}
    if not m: return r
    r["color"] = [float(v) for v in m.diffuse_color]; r["metallic"] = float(m.metallic); r["roughness"] = float(m.roughness)
    n = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None) if m.node_tree else None
    if n:
        i = n.inputs
        if not i["Base Color"].is_linked: r["color"][:3] = [float(v) for v in i["Base Color"].default_value[:3]]
        if not i["Metallic"].is_linked: r["metallic"] = float(i["Metallic"].default_value)
        if not i["Roughness"].is_linked: r["roughness"] = float(i["Roughness"].default_value)
        if "Alpha" in i and not i["Alpha"].is_linked: r["color"][3] = float(i["Alpha"].default_value)
        if "Emission Color" in i and not i["Emission Color"].is_linked: r["emissive"] = [float(v) * min(1.0, float(i["Emission Strength"].default_value)) for v in i["Emission Color"].default_value[:3]]
    return r
for o in bpy.context.scene.objects:
    if o.type not in {"MESH","CURVE","SURFACE","FONT","META"} or not o.visible_get(): continue
    e = o.evaluated_get(dg)
    try: m = e.to_mesh()
    except RuntimeError: continue
    if m is None: continue
    m.calc_loop_triangles(); n = len(m.loop_triangles); row = {"name": o.name, "matrix": [list(r) for r in e.matrix_world], "tris": n}
    total += n
    if n and total <= LIMIT:
        co = np.empty(len(m.vertices)*3, np.float32); m.vertices.foreach_get("co", co)
        vi = np.empty(n*3, np.int32); m.loop_triangles.foreach_get("vertices", vi); li = np.empty(n*3, np.int32); m.loop_triangles.foreach_get("loops", li)
        mi = np.empty(n, np.int32); m.loop_triangles.foreach_get("material_index", mi)
        no = np.empty(len(m.loops)*3, np.float32); m.corner_normals.foreach_get("vector", no)
        looks = [look(s.material) for s in e.material_slots] or [look(None)]; mi = np.clip(mi, 0, len(looks)-1)
        h = hashlib.sha1(); [h.update(x.tobytes()) for x in (co, vi, no, mi)]; h.update(json.dumps(looks).encode()); row["hash"] = h.hexdigest()
        if known.get(o.name) != row["hash"]:
            order = np.argsort(mi, kind="stable"); vi = vi.reshape(-1,3)[order].ravel(); li = li.reshape(-1,3)[order].ravel(); mi = mi[order]
            p = co.reshape(-1,3)[vi].astype(np.float32).tobytes(); q = no.reshape(-1,3)[li].astype(np.float32).tobytes(); blob.write(p); blob.write(q)
            row["at"] = at; row["bytes"] = len(p); at += len(p)*2
            ids, first, count = np.unique(mi, return_index=True, return_counts=True); row["groups"] = [{"from": int(f)*3, "count": int(c)*3, "material": looks[int(i)]} for i, f, c in zip(ids, first, count)]
        out.append(row)
    elif n: out.append({**row, "skipped": True})
    e.to_mesh_clear()
blob.close(); print("KILN" + json.dumps({"file": bpy.path.basename(bpy.data.filepath), "objects": out}))
`;
const kept = new Map(); let turn = 0;
/** The open Blender scene as a GLB, and whether anything in it differs from the last look. */
export async function look() {
  const file = path.join(os.tmpdir(), `kiln-blender-${process.pid}-${turn++ % 4}.bin`), known = Object.fromEntries([...kept].map(([k, v]) => [k, v.hash]));
  const said = await run(`KNOWN = ${JSON.stringify(JSON.stringify(known))}\nFILE = ${JSON.stringify(file)}\nLIMIT = 3000000\n${DUMP}`); const line = said.split('\n').find(l => l.startsWith('KILN')); if (!line) throw new Error('Blender gave no answer Kiln understands'); const v = JSON.parse(line.slice(4));
  const bytes = v.objects.some(o => o.at != null) ? fs.readFileSync(file) : Buffer.alloc(0); fs.rmSync(file, { force: true }); let changed = false; const here = new Set(), skipped = [];
  for (const o of v.objects) {
    if (o.skipped) { skipped.push(o.name); continue } here.add(o.name); const M = o.matrix, matrix = [0, 1, 2, 3].flatMap(c => [M[0][c], M[2][c], -M[1][c], M[3][c]]), was = kept.get(o.name);
    if (o.at != null) { kept.set(o.name, { name: o.name, hash: o.hash, matrix, pos: Buffer.from(bytes.subarray(o.at, o.at + o.bytes)), nor: Buffer.from(bytes.subarray(o.at + o.bytes, o.at + o.bytes * 2)), groups: o.groups }); changed = true; }
    else if (was && JSON.stringify(was.matrix) !== JSON.stringify(matrix)) { was.matrix = matrix; changed = true; }
  }
  for (const k of [...kept.keys()]) if (!here.has(k)) { kept.delete(k); changed = true; }
  return { changed, file: v.file, skipped, glb: () => make([...kept.values()]) };
}
export const bring = file => run(`bpy.ops.import_scene.gltf(filepath=${JSON.stringify(file)})\nprint("ok")`, 120000);

function program() {
  let chosen; try { chosen = JSON.parse(fs.readFileSync(path.join(process.env.DISPATCH_HOME || path.join(os.homedir(), '.dispatch'), 'tools.json'), 'utf8')).blender?.exe; } catch {}
  const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean), all = [process.env.DISPATCH_BLENDER_EXE, chosen, ...pf.map(p => path.join(p, 'Steam/steamapps/common/Blender/blender.exe')), '/Applications/Blender.app/Contents/MacOS/Blender', '/usr/bin/blender'];
  for (const p of pf) { const d = path.join(p, 'Blender Foundation'); try { all.push(...fs.readdirSync(d).sort().reverse().map(x => path.join(d, x, 'blender.exe'))); } catch {} }
  return all.find(f => f && fs.existsSync(f)) || null;
}
export const installed = () => !!program();
/** The add-on, in any version of Blender here. */
export function addon() {
  const at = { win32: path.join(process.env.APPDATA || '', 'Blender Foundation/Blender'), darwin: path.join(os.homedir(), 'Library/Application Support/Blender') }[process.platform] || path.join(os.homedir(), '.config/blender'); const names = d => { try { return fs.readdirSync(d); } catch { return []; } };
  return names(at).some(v => [path.join(at, v, 'scripts/addons'), ...names(path.join(at, v, 'extensions')).map(r => path.join(at, v, 'extensions', r))].some(d => names(d).some(n => /blender[-_ ]?mcp|mcp[-_ ]?blender/i.test(n))));
}
export function start() { const exe = program(); if (!exe) throw new Error('Blender was not found on this computer'); 
  // Not a child of Kiln: stopping or restarting Kiln must never close a Blender with unsaved work in it.
  if (process.platform === 'win32') spawn('cmd.exe', ['/d', '/s', '/c', `"start "" "${exe}""`], { windowsVerbatimArguments: true, windowsHide: true, stdio: 'ignore' }).unref(); else spawn(exe, { detached: true, stdio: 'ignore' }).unref();
}

const MODULE = 'blender_mcp_addon', FROM = 'https://raw.githubusercontent.com/ahujasid/blender-mcp/main/addon.py'; let adding = null;
/** Puts the add-on where Dispatch puts it, under the same name: whichever of the two installs it, the other finds it there. One that is there is kept. */
export function addAddon() { return adding ||= put().finally(() => { adding = null; }); }
async function put() {
  if (addon()) return { ok: true, had: true, running: await up() }; const exe = program(); if (!exe) throw new Error('Blender was not found on this computer');
  const mac = process.platform === 'darwin', home = mac ? path.join(path.dirname(exe), '../Resources') : path.dirname(exe), version = fs.readdirSync(home).filter(n => /^\d+\.\d+$/.test(n)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0]; if (!version) throw new Error('The version of Blender could not be read');
  const base = { win32: path.join(process.env.APPDATA || '', 'Blender Foundation/Blender'), darwin: path.join(os.homedir(), 'Library/Application Support/Blender') }[process.platform] || path.join(os.homedir(), '.config/blender'), file = path.join(base, version, 'scripts/addons', `${MODULE}.py`);
  const r = await fetch(FROM, { signal: AbortSignal.timeout(30000) }).catch(() => null), text = r?.ok ? await r.text() : ''; if (!/bl_info\s*=/.test(text)) throw new Error('The add-on could not be downloaded');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(`${file}.new`, text); fs.renameSync(`${file}.new`, file); const py = path.join(os.tmpdir(), `kiln-addon-${process.pid}.py`); fs.writeFileSync(py, `import addon_utils, bpy\naddon_utils.enable('${MODULE}', default_set=True, persistent=True)\nbpy.ops.wm.save_userpref()\nprint('KILN enabled')\n`);
  try { const said = await new Promise((ok, no) => { const p = spawn(exe, ['--background', '--python', py], { windowsHide: true }); let t = ''; const late = setTimeout(() => p.kill(), 90000); p.stdout.on('data', d => t += d); p.on('error', no); p.on('close', () => { clearTimeout(late); ok(t); }); }); if (!said.includes('KILN enabled')) { fs.rmSync(file, { force: true }); throw new Error('Blender did not accept the add-on'); } } finally { fs.rmSync(py, { force: true }); }
  return { ok: true, had: false, running: await up() };
}
const up = () => new Promise(r => { if (process.platform !== 'win32') return r(false); const p = spawn('tasklist', ['/FI', 'IMAGENAME eq blender.exe', '/NH'], { windowsHide: true }); let t = ''; p.stdout.on('data', d => t += d); p.on('error', () => r(false)); p.on('close', () => r(/blender\.exe/i.test(t))); });
