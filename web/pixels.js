// Everything drawn on the pixel grid: the tool icons and Kiln's own mark while it is being laid.
const box = (x, y, w, h = w) => { const l = []; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) l.push([x + i, y + j]); return l; };
const rows = (y, ...s) => s.flatMap((r, j) => [...r].flatMap((c, i) => c === '#' ? [[i, y + j]] : []));
const flip = l => l.map(([x, y]) => [15 - x, y]), turn = l => l.map(([x, y]) => [y, x]), down = l => l.map(([x, y]) => [x, 15 - y]);
// A cube seen from a corner, two pixels across for each one down.
const lid = [[7, 1], [8, 1], [5, 2], [6, 2], [9, 2], [10, 2], [3, 3], [4, 3], [11, 3], [12, 3], [1, 4], [2, 4], [13, 4], [14, 4], [3, 5], [4, 5], [11, 5], [12, 5], [5, 6], [6, 6], [9, 6], [10, 6], [7, 7], [8, 7]];
const cube = [...lid, ...box(1, 4, 1, 8), ...box(14, 4, 1, 8), ...box(7, 8, 2, 7), ...[[2, 11], [3, 12], [4, 12], [5, 13], [6, 13]].flatMap(p => [p, [15 - p[0], p[1]]])];
const lidFull = [[7, 2, 2], [5, 3, 6], [3, 4, 10], [5, 5, 6], [7, 6, 2]].flatMap(([x, y, w]) => box(x, y, w, 1)), left = [[2, 5, 6], [3, 6, 6], [4, 6, 6], [5, 7, 6], [6, 7, 6]].flatMap(([x, y, h]) => box(x, y, 1, h));
const back = rows(3, '......####......', '....##....##....', '...#........#...', '...#.........#..', '..#..........#..', '..#..........#..', '..#..........#..', '..#..........#..', '...#........#...', '...#........#...', '....##....##....', '......####......').filter(([x, y]) => !(x < 7 && y < 7)), hook = rows(3, '....#...........', '...##...........', '..########......', '...##.....##....', '....#.......#...', '............#...', '............#...', '............#...', '...........#....', '.....######.....');
const arrow = rows(1, '.......##.......', '......####......', '.....##..##.....'), arrows = [...arrow, ...down(arrow), ...turn(arrow), ...turn(down(arrow))];
const ICONS = {
  replay: [...box(3, 4, 2, 8), ...rows(4, '...........##...', '.........####...', '.......######...', '.....########...', '.....########...', '.......######...', '.........####...', '...........##...')], undo: hook, redo: flip(hook),
  play: rows(3, '....##..........', '....####........', '....######......', '....########....', '....#########...', '....########....', '....######......', '....####........', '....##..........'), pause: [...box(4, 3, 3, 10), ...box(9, 3, 3, 10)],
  save: [...box(7, 2, 2, 8), ...rows(7, '....##....##....', '.....##..##.....', '......####......', '.......##.......'), ...box(2, 11, 1, 3), ...box(13, 11, 1, 3), ...box(2, 13, 12, 1)],
  send: [...box(1, 7, 8, 2), ...rows(4, '......##........', '.......##.......', '........##......', '.........##.....', '.........##.....', '........##......', '.......##.......', '......##........'), ...box(9, 2, 5, 1), ...box(13, 2, 1, 12), ...box(9, 13, 5, 1)],
  fit: [...box(2, 2, 4, 1), ...box(2, 2, 1, 4), ...flip([...box(2, 2, 4, 1), ...box(2, 2, 1, 4)]), ...down([...box(2, 2, 4, 1), ...box(2, 2, 1, 4)]), ...down(flip([...box(2, 2, 4, 1), ...box(2, 2, 1, 4)])), ...box(6, 6, 4)],
  front: [...cube, ...left], right: [...cube, ...flip(left)], top: [...cube, ...lidFull], wire: [...cube, ...box(7, 1, 2, 1), ...rows(8, '.......##.......', '.....##..##.....', '...##......##...').filter(([x]) => x < 7 || x > 8)],
  move: [...arrows, ...box(7, 3, 2, 10), ...box(3, 7, 10, 2)], turn: [...back, ...rows(2, '..#.............', '..#..#..........', '..#.##..........', '..####..........', '..#####.........')].map(([x, y]) => [15 - x, y]).concat(box(7, 7, 2)), size: [...box(2, 8, 6, 1), ...box(2, 13, 6, 1), ...box(2, 8, 1, 6), ...box(7, 8, 1, 6), ...rows(2, '........######..', '............##..', '...........#.#..', '..........#..#..', '.........#...#..', '.............#..')],
  eye: rows(4, '.....######.....', '...##......##...', '..#....##....#..', '.#....####....#.', '.#....####....#.', '..#....##....#..', '...##......##...', '.....######.....'), close: rows(4, '...##......##...', '....##....##....', '.....##..##.....', '......####......', '......####......', '.....##..##.....', '....##....##....', '...##......##...'),
};
const seen = new Map();
export function icon(name) { if (!seen.has(name)) { const l = [...new Set(ICONS[name].map(p => p.join()))].map(p => p.split(',')); seen.set(name, l.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join('')); } return `<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><path d="${seen.get(name)}"/></svg>`; }

// The mark: a fired block below, a glowing one above. It is laid pixel by pixel, from the bottom, in steps.
const hash = (x, y) => { const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return v - Math.floor(v); };
const lower = [[7, 1, 2], [7, 13, 2], [8, 1, 4], [8, 11, 4], [9, 1, 6], [9, 9, 6], [10, 1, 14], [11, 3, 10], [12, 5, 6], [13, 7, 2]], upper = [[0, 7, 2], [1, 5, 6], [2, 3, 10], [3, 1, 14], [4, 1, 14], [5, 1, 14], [6, 3, 10], [7, 5, 6], [8, 7, 2]];
const lay = (l, from, to, tone) => { const p = l.flatMap(([y, x, w]) => box(x, y + 1, w, 1)), lo = Math.max(...p.map(q => q[1])), hi = Math.min(...p.map(q => q[1])); return p.map(([x, y]) => ({ x, y, tone, at: from + (to - from) * Math.min(1, (lo - y) / (lo - hi) * 0.75 + hash(x, y) * 0.25) })); };
const MARK = [...lay(lower, 0, 11, '#fff7eb'), ...lay(upper, 11, 22, '#f3b83e')], LONG = 40;
export function mark(canvas, n = 30) { canvas.width = canvas.height = 16; const c = canvas.getContext('2d'); for (const p of MARK) { const old = n - p.at; if (old < 0 || n > 31 + (15 - p.y) * 0.45 + hash(p.y, p.x) * 2) continue; c.fillStyle = old < 1 ? '#ffffff' : old < 3 ? '#ffd87a' : old < 5 && p.tone !== '#f3b83e' ? '#e9b949' : p.tone; c.fillRect(p.x, p.y, 1, 1); } }
const live = new Set(); let clock = null, beat = 0;
/** Lays the mark over and over while `on`; stands finished otherwise. */
export function laying(canvas, on, calm) { if (calm) { mark(canvas); return; } if (on === live.has(canvas)) return; if (on) live.add(canvas); else { live.delete(canvas); mark(canvas); } if (live.size && !clock) { beat = 0; clock = setInterval(() => { if (document.hidden) return; beat = (beat + 1) % LONG; live.forEach(c => mark(c, beat)); }, 70); } if (!live.size) { clearInterval(clock); clock = null; } }
