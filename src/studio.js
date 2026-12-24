// Finds a place where three.js can run: a hidden window of a browser that is already on the computer, or a Kiln page that is open.
// The work itself (web/studio) happens there; this file only hands it out and takes back bytes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const KEY = crypto.randomBytes(18).toString('hex'), IDLE = Number(process.env.KILN_STUDIO_IDLE || 300) * 1000, jobs = new Map(), rooms = new Map(); let base = '', browser = null, starting = null, bad = new Map(), rest = null, wanted = null;
export const at = url => { base = url; };
export const allowed = key => key === KEY;
/** Told when an open page should lend itself. */
export const needPage = f => { wanted = f; };
export function browsers() {
  if (process.env.KILN_BROWSER != null) return process.env.KILN_BROWSER && fs.existsSync(process.env.KILN_BROWSER) ? [process.env.KILN_BROWSER] : [];
  const l = []; if (process.platform === 'win32') { const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean); for (const p of ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe', 'BraveSoftware/Brave-Browser/Application/brave.exe', 'Chromium/Application/chrome.exe', 'Vivaldi/Application/vivaldi.exe']) for (const r of roots) l.push(path.join(r, p)); }
  else if (process.platform === 'darwin') for (const r of ['/Applications', path.join(os.homedir(), 'Applications')]) for (const n of ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium', 'Vivaldi']) l.push(path.join(r, `${n}.app/Contents/MacOS/${n}`));
  else for (const d of (process.env.PATH || '').split(':')) for (const n of ['google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge-stable', 'microsoft-edge', 'brave-browser']) l.push(path.join(d, n));
  return [...new Set(l)].filter(f => { try { return fs.statSync(f).isFile(); } catch { return false; } });
}
/** `own`: a browser is here; `page`: an open page helps out; `none`. */
export const state = () => browsers().some(b => !broken(b)) ? 'own' : [...rooms.values()].some(r => r.kind === 'page') ? 'page' : 'none';
// One that would not start is tried again after ten minutes.
function broken(b) { return Date.now() - (bad.get(b) || -1e9) < 600e3; }
export const pageKey = () => KEY;

function launch(exe) {
  return new Promise((ok, no) => {
    leftovers(); const home = fs.mkdtempSync(path.join(os.tmpdir(), `kiln-studio-${process.pid}-`)), host = new URL(base).host;
    // The pipe on 3 and 4 is never used to say anything: when Kiln ends, however it ends, it closes and the browser goes with it.
    const p = spawn(exe, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${home}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-domain-reliability', '--metrics-recording-only', '--disable-breakpad', '--mute-audio', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', '--force-color-profile=srgb', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--enable-unsafe-swiftshader', '--window-size=900,700', `http://${host}/studio.html?key=${KEY}`], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true });
    for (const s of p.stdio) s?.on?.('error', () => {}); p.stdio[4]?.resume(); const me = { p, home, exe }; browser = me; let up = false; const late = setTimeout(() => { p.kill(); fail(new Error('the browser did not start in 25 seconds')); }, 25000), fail = e => { clearTimeout(late); off(); no(e); }, off = arrive(r => { if (r.kind === 'own') { up = true; clearTimeout(late); off(); ok(r); } });
    p.on('error', fail); p.on('exit', () => { if (browser === me) browser = null; for (const r of [...rooms.values()]) if (r.kind === 'own') leave(r, 'the studio ended while it worked; the step may need too much memory'); if (!up) fail(new Error('the browser closed at once')); sweep(home); });
  });
}
/** A Kiln that was killed could not tidy up; the folder's name says whose it was. */
function leftovers() { for (const d of fs.readdirSync(os.tmpdir())) { const pid = /^kiln-studio-(\d+)-\w+$/.exec(d)?.[1]; if (!pid || +pid === process.pid) continue; try { process.kill(+pid, 0); } catch (e) { if (e.code === 'ESRCH') sweep(path.join(os.tmpdir(), d)); } } }
const sweep = (d, n = 0) => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 2 }); } catch { if (n < 5) setTimeout(() => sweep(d, n + 1), 700 * (n + 1)).unref(); } };
const arrivals = new Set(), arrive = f => { arrivals.add(f); return () => arrivals.delete(f); };
export function stop() { clearTimeout(rest); browser?.p.kill(); }
process.on('exit', stop);

/** A studio page has come; `send(name, value)` reaches it. Returns what to do when it goes. */
export function join({ kind, me }, send) { const r = { kind, me, send, busy: 0 }; rooms.set(me, r); arrivals.forEach(f => f(r)); return () => leave(r, 'the studio went away while it worked'); }
function leave(r, why) { if (!rooms.delete(r.me)) return; for (const j of [...jobs.values()]) if (j.room === r) j.end(Object.assign(new Error(why), { crash: true })); }
async function room() {
  const own = [...rooms.values()].find(r => r.kind === 'own'); if (own) return own;
  starting ||= (async () => { for (const b of browsers()) if (!broken(b)) try { return await launch(b); } catch (e) { console.error(`Kiln studio: ${b}: ${e.message}`); bad.set(b, Date.now()); } return null; })().finally(() => { starting = null; }); const r = await starting; if (r) return r;
  const page = () => [...rooms.values()].find(r => r.kind === 'page'); if (!page()) { wanted?.(); await new Promise(ok => { const off = arrive(() => { off(); ok(); }); setTimeout(() => { off(); ok(); }, 6000); }); } if (page()) return page();
  throw Object.assign(new Error('three.js steps and true pictures need a browser of the Chrome family (Edge, Chrome, Brave, Chromium) on this computer, or an open Kiln page. Neither is here. Sculta steps work without it.'), { none: true });
}
export const input = id => jobs.get(id)?.input;
export function answered(id, info, bytes) { const j = jobs.get(id); if (!j) return false; j.end(null, { ...info, bytes }); return true; }
async function once(type, job, input, ms) {
  const r = await room(); clearTimeout(rest); r.busy++;
  try { return await new Promise((ok, no) => { const id = crypto.randomUUID(), t = setTimeout(() => { r.send('stop', { id }); end(Object.assign(new Error('the studio did not answer in time'), { crash: true })); if (r.kind === 'own') browser?.p.kill(); }, ms), end = (e, v) => { clearTimeout(t); jobs.delete(id); e ? no(e) : ok(v); }; jobs.set(id, { room: r, input, end }); r.send('work', { id, type, job, input: !!input }); }); }
  finally { r.busy--; clearTimeout(rest); rest = setTimeout(() => { if (![...rooms.values()].some(r => r.kind === 'own' && r.busy)) stop(); }, IDLE); rest.unref(); }
}
/** Hands out one piece of work. A picture is tried again when the studio fell over; a step is not, it may be what felled it. */
export async function work(type, job, input = null, ms = 110000) { try { return await once(type, job, input, ms); } catch (e) { if (!e.crash || type === 'step') throw e; return once(type, job, input, ms); } }
