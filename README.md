<p align="center"><img src="public/favicon.svg" width="112" height="112" alt="Kiln"></p>

<h1 align="center">Kiln</h1>

<p align="center"><b>Watch 3D models take shape, part by part, while an agent builds them.</b></p>

<p align="center">A tool of <a href="https://github.com/fatihacan1/dispatch-app">Dispatch</a> · Node · Sculta + three.js · local page on port 3290</p>

![An agent builds a steam locomotive in Kiln, part by part, beside the chat in Dispatch](docs/kiln.gif)

Ask an agent for a model. Each part is laid block by block the moment it is written, with the line of code that made it.

- **Built live.** The agent sends one step at a time (chassis, wheels, boiler). Click a step to see it made again.
- **Yours to change.** Click a part to move, turn, resize, recolor or hide it. The agent sees your changes and keeps them.
- **It moves.** Wheels, rods, doors and gears follow short formulas. The exported GLB carries the movement.
- **Connects to Blender.** Watch an open Blender scene here live, and send Kiln models into it. [How](#works-with-blender)
- **Export** as GLB with textures and movement, or as STL or OBJ.

## Three ways to model

The agent picks the way that gives the best result; you watch it live in all of them.

| Way | For |
| --- | --- |
| **three.js** | Anything that should look good: machines, products, furniture, buildings. Cast iron, worn paint, brass, glass, wood, drawn labels, dirt in the corners. |
| **Sculta** | Quick, light, exact solids and 3D print. Its parts can wear the same materials. |
| **Blender** | Characters, faces, cloth and sculpting, if you have Blender. |

three.js and Sculta come with Kiln and can be mixed in one model. Textures are drawn by code and baked into the GLB, so it looks the same on a web page.

```
npm install
npm run kiln        # http://127.0.0.1:3290
```

three.js steps and pictures use a browser of the Chrome family that is already on the computer (Edge, Chrome, Brave, Chromium), hidden and only while needed. Without one, an open Kiln page does that work.

Keys: `G` move, `R` rotate, `S` scale, `H` hide, `F` fit, `Ctrl+Z` take back, `Ctrl+Y` do again, `Space` pause the movement, `Esc` let go.

## Works with Blender

Kiln is also the live monitor for Blender. When an agent models in Blender, the scene shows in the same Kiln panel beside the chat, object by object, as it is made.

![A desk lamp being modeled in Blender, live in Kiln](docs/blender.png)

1. Open **Blender** in Kiln's list.
2. If the add-on is missing, press the install button once. It is [MCP for Blender](https://github.com/ahujasid/blender-mcp), put in the same place Dispatch puts it, so installing it in either one is enough.
3. Press **Open Blender**. The scene appears by itself.

It works the other way too: **Send to Blender** puts a Kiln model into the open Blender scene. Colors come over to Kiln, image textures do not. Blender is optional; without it Kiln builds models on its own.

## In Dispatch

Kiln has its own button on the left rail. While an agent builds something, the chat offers **Show live**, which opens the model beside the conversation. Agents read `GET /help`.

## How it is made

`src/` is the service: `scenes.js` (steps, versions, edits), `glb.js` (reading and writing models), `motion.js` (movement, shared with the page), `check.js` (floating and hidden parts), `studio.js` (the hidden browser), `blender.js`. The page is `web/app.js`; its light and camera are in `web/room.js`, shared with the pictures. `web/studio/` runs three.js steps and bakes their materials, in a sandbox without network or files. `npm run build` bundles all of it into `public/`. How Kiln copes when something is missing: [docs/scenarios.md](docs/scenarios.md). `npm test` runs the tests. Models are kept in `data/`.

## License

MIT, see [LICENSE](LICENSE). Solid modeling is done by [Sculta](https://github.com/wrong-nebula/sculta) (GPL-3.0-or-later), which npm installs separately and Kiln runs as its own program. three.js, three-bvh-csg, three-mesh-bvh and acorn are MIT; the fonts are under the SIL Open Font License.
