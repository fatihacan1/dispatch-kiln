<p align="center"><img src="public/favicon.svg" width="112" height="112" alt="Kiln"></p>

<h1 align="center">Kiln</h1>

<p align="center"><b>Watch 3D models take shape, part by part, while an agent builds them.</b></p>

<p align="center">A tool of <a href="https://github.com/fatihacan1/dispatch-app">Dispatch</a> · Node · Sculta + three.js · local page on port 3290</p>

![A steam locomotive in Kiln](docs/kiln.png)

Ask an agent for a model. Each part appears the moment it is written, with the line of code that made it.

- **Built live.** The agent sends one step at a time (chassis, wheels, boiler). Click a step to see it made again.
- **Yours to change.** Click a part to move, turn, resize, recolor or hide it. The agent sees your changes and keeps them.
- **It moves.** Wheels, rods, doors and gears follow short formulas. The exported GLB carries the movement.
- **Blender, live.** The scene of an open Blender shows here as it changes, and a Kiln model can be sent into Blender.
- **Export** as GLB, STL or OBJ.

Good for machines, vehicles, furniture, buildings, products and 3D prints. Not for faces, animals or cloth.

```
npm install
npm run kiln        # http://127.0.0.1:3290
```

Keys: `G` move, `R` rotate, `S` scale, `H` hide, `F` fit, `Ctrl+Z` take back, `Ctrl+Y` do again, `Space` pause the movement, `Esc` let go.

## In Dispatch

Kiln has its own button on the left rail. While an agent builds something, the chat offers **Show live**, which opens the model beside the conversation. Agents read `GET /help`.

## Blender

Live view needs the [MCP for Blender](https://github.com/ahujasid/blender-mcp) add-on running in Blender (port 9876). Kiln only reads the scene there. Colors come over, image textures do not.

## How it is made

`src/` is the service: `scenes.js` (steps, versions, edits), `glb.js` (reading and writing models), `motion.js` (movement, shared with the page), `blender.js`. The page is `web/app.js`; `npm run build` bundles it into `public/app.js`. `npm test` runs the tests. Models are kept in `data/`.

## License

MIT, see [LICENSE](LICENSE). Solid modeling is done by [Sculta](https://github.com/wrong-nebula/sculta) (GPL-3.0-or-later), which npm installs separately and Kiln runs as its own program. three.js is MIT; the fonts are under the SIL Open Font License.
