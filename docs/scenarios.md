# How Kiln copes: scenarios and decisions

## The shape of it

Every way of working ends in one GLB per scene. The page, the pictures, the exports and Blender all read that file, so they all see the same model.

- **Sculta steps** run in the Sculta program, as before.
- **three.js steps** run in the *studio*: a small Kiln page (`/studio.html`) that nobody looks at. It runs the step, bakes the textures, and returns a GLB. The server never runs step code, and the page the user watches never does either: it only loads the finished GLB.
- **The studio lives in a hidden browser** that is already on the computer (Edge is part of Windows; Chrome, Chromium, Brave or Edge elsewhere). Kiln starts it when it is needed and closes it after a few idle minutes. Nothing is downloaded.
- `/look` is drawn by the same studio with the same room (light, floor, camera, shaders: `web/room.js`) as the page.

## Scenarios

| What happens | What Kiln does |
| --- | --- |
| Fresh computer, no Blender | Nothing changes. Blender only feeds its own view. |
| No internet | Everything is served from this folder: three.js is in the built files in `public/`, Sculta in `node_modules`. The hidden browser may only reach Kiln's own address. |
| No page open while an agent works | The hidden browser does the work. No open page is needed for steps, pictures or exports. |
| No Chromium browser on the computer | An open Kiln page lends itself as the studio (an invisible frame). With no page open either, three.js steps answer with what is missing, and Sculta steps go on working. |
| No studio at all, and a picture is asked | Sculta's own simple renderer draws the Sculta steps. The answer says `"renderer":"sculta"` and that it is not what the user sees. |
| No graphics card | The browser draws in software: the same picture, slower. |
| Panel: narrow, in a frame | One layout for narrow, as before. The view lowers its own effort (contact shadows, then resolution) when frames get slow. Pictures always use full effort. |
| WebGL missing in the page | The page shows the studio's picture of the model, renewed after each step. |
| WebGL context lost | The room is built again when the browser gives the context back. |
| Endless loop in a step | The step runs in a worker, which is ended after 20 s. Nothing in the scene changes. |
| Huge geometry | Limits per step, checked before baking; the error names the numbers. |
| The studio crashes or hangs | The step is refused, the browser is ended, and the next step starts a fresh one. |
| Old scenes | A step without `lang` is a Sculta step. Old scenes open from their saved GLB; nothing is built again. |
| Kiln is updated | Every three.js step keeps its finished GLB, so a model does not change until its step is written anew. |

## Step code is not trusted

The code is written by an agent, which may have read something bad. It runs in a worker, inside a frame with `sandbox="allow-scripts"` (an origin of its own: no cookies, no storage, no way to the page around it), under a content security policy that begins at `default-src 'none'`. So there is no network, not even to Kiln's own API, and no files. The frame may not go to another address, because the page around it only allows this one. The hidden browser has an empty profile of its own and can resolve no host name. What comes back is treated as data: sizes, names and the GLB's structure are checked by the server.

## Size and time

- Nothing new is installed for the user; three.js is bundled at build time. No browser is downloaded.
- A large step is painted by up to four workers at once. A detailed step takes about 2 to 5 seconds.
- The hidden browser starts with the first three.js step or picture, not with Kiln.

## Licences

Sculta is GPL-3.0-or-later and stays a separate program that Kiln starts. three.js, three-bvh-csg and three-mesh-bvh are MIT, acorn is MIT; they are bundled.
