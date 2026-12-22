# Models

## `squirrel_monkey_rigged.glb`

Primary rigged monkey character, loaded by `frontend/src/rigged-monkey-model.js`.

- Derived from "Squirrel monkey" by **Poly by Google** (CC-BY 3.0,
  https://creativecommons.org/licenses/by/3.0/),
  https://poly.pizza/m/8J_6QDW6au1 (source file: `Squirrel monkey by Poly by Google - 8J_6QDW6au1.glb`).
- Modifications: 23-bone quadruped armature, smooth vertex weights, `Idle`
  and `Walk` actions authored in Blender, plus per-player texture tinting and
  playback in `frontend/src/rigged-monkey-model.js`.

## `ps1_japanese_macaque_snow_monkey.glb`

Fallback rigged monkey character, loaded by `frontend/src/rigged-monkey-model.js`.

- Title: PS1 Japanese Macaque (Snow Monkey)
- Author: uosew (https://sketchfab.com/uosew)
- License: CC-BY 4.0 (http://creativecommons.org/licenses/by/4.0/)
- Source: https://sketchfab.com/3d-models/ps1-japanese-macaque-snow-monkey-ab43f905bcc545808ff8b797ff92eda8
- Modifications: per-player texture tinting and idle/walk playback in
  `frontend/src/rigged-monkey-model.js`.

## `fox.glb`

Fallback rigged character used by `frontend/src/rigged-monkey-model.js` when the
monkey model cannot be loaded.

- Source: Khronos glTF Sample Models, Fox (`2.0/Fox/glTF-Binary/Fox.glb`)
- Fox model by PixelMannen (CC0)
- Rigging and animation by tomkranis (CC BY 4.0)
- glTF conversion by AsoboStudio and scurest (CC BY 4.0)
- https://github.com/KhronosGroup/glTF-Sample-Models/tree/main/2.0/Fox
