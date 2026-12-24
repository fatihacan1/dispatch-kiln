// The sandboxed frame. It has an origin of its own and no network; all it does is start benches and end those that take too long.
let source = '', fonts = {}; const benches = new Map();
addEventListener('message', e => {
  if (e.source !== parent) return; const m = e.data;
  if (m.source) { source = URL.createObjectURL(new Blob([m.source], { type: 'text/javascript' })); fonts = m.fonts; return parent.postMessage({ ready: true }, '*'); }
  if (m.stop) { benches.get(m.stop)?.(); return; } if (!m.job) return;
  const w = new Worker(source), id = m.id, more = []; let t; const end = (r, move = []) => { if (!benches.has(id)) return; clearTimeout(t); [w, ...more].forEach(x => x.terminate()); benches.delete(id); parent.postMessage({ id, ...r }, '*', move); }; benches.set(id, () => end({ error: 'stopped' }));
  t = setTimeout(() => end({ error: `the code did not finish in ${m.job.seconds} seconds; it may loop without an end`, slow: true }), m.job.seconds * 1000);
  w.onmessage = x => { const d = x.data; if (d?.phase === 'help') { if (more.length) return; const ports = []; for (let k = 1; k < Math.min(6, d.n); k++) { const h = new Worker(source), c = new MessageChannel(); more.push(h); h.onerror = e => { e.preventDefault(); c.port2.postMessage({ end: true }); }; h.postMessage({ ...m.job, fonts, share: { k, n: d.n } }, [c.port2]); ports.push(c.port1); } w.postMessage({ hands: true }, ports); return; } if (d?.phase === 'ran') { clearTimeout(t); t = setTimeout(() => end({ error: 'painting the textures took more than 80 seconds; use fewer or simpler parts in one step, or a lower detail', slow: true }), 80000); parent.postMessage({ id, phase: 'ran' }, '*'); } else end(d, d?.glb instanceof ArrayBuffer ? [d.glb] : []); };
  w.onerror = x => { x.preventDefault(); end({ error: `the step ended early: ${x.message || 'it probably ran out of memory'}` }); }; w.postMessage({ ...m.job, fonts });
});
