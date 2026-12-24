// Bundles the page, the studio and its bench into public/. The results are kept in git: whoever installs Kiln builds nothing.
import { build } from 'esbuild';
const one = (from, to, format) => build({ entryPoints: [from], outfile: `public/${to}.js`, bundle: true, minify: true, legalComments: 'none', format, logLevel: 'warning', banner: { js: '/* Kiln, MIT. With three.js, three-mesh-bvh, three-bvh-csg, acorn and opentype.js, all MIT. */' } });
await Promise.all([one('web/app.js', 'app', 'esm'), one('web/studio/studio.js', 'studio', 'esm'), one('web/studio/frame.js', 'frame', 'iife'), one('web/studio/worker.js', 'worker', 'iife')]);
