# simple overlay — design system

Discovery answers (2026-12-21): Windows hardware-monitor overlay. Transparent click-through
window, Tauri + Rust + React, live drag-and-drop canvas editor. Editor feel: clean, light and dark,
inspired by Windows 11 Settings and Raycast. Presets: pill, compact bar, Afterburner classic,
gauges, minimal corner.

## Subject
The world is instrument panels: oscilloscopes, cockpit gauges, telemetry readouts. The editor
is the quiet bench, the overlay is the instrument. The editor never competes with the overlay
preview, which is the one loud thing on screen.

## Color (editor chrome)
| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#ECEFF2` | `#15181C` | window background, behind panels |
| `--panel` | `#FFFFFF` | `#1D2126` | nav, inspector, cards |
| `--ink` | `#14181D` | `#E8EBEF` | primary text |
| `--ink-2` | `#5A636E` | `#9AA3AE` | secondary text |
| `--line` | `#D6DBE1` | `#2C3238` | hairlines, field borders |
| `--accent` | `#0B7A6E` | `#3CC2AE` | coolant teal: selection, primary action, focus |

The accent is coolant teal rather than the default Windows blue: it reads as cooling and
telemetry, and it stays distinct from the warm reds and oranges people pick for temperature
readouts. Status colors (good `#1E8E4E`, warn `#C77700`, hot `#C8372D`) are only for sensor state.

## Type
- **Bahnschrift** (ships with Windows; a DIN-style instrument face) for every number, page title
  and overlay preset default. It's the signature of the app.
- **Segoe UI Variable** for UI text: native to the Win11 feel the user asked for.
- Tabular numerals everywhere values change, so readouts don't jitter.
- Scale: 12 / 13 / 15 / 20 / 28. Sentence case. No all-caps labels.

## Layout
```
+------+-----------------------------------------+-------------+
| nav  |  toolbar: layout ▾  presets  ...  [On]  |  inspector  |
|      |-----------------------------------------|             |
|      |                                         |  selected   |
|      |      16:9 stage, fake game scene        |  widget     |
|      |      with the real overlay on it        |  props      |
|      |                                         |             |
+------+-----------------------------------------+-------------+
```
Left-aligned everything. The stage is the hero, dark scene even in light theme (it's a game).
Radii by hierarchy: 10 on panels, 7 on fields and buttons, 4 on chips. One shadow, only on
floating menus and dialogs.

## Overlay data marks (from the dataviz skill)
- One series per graph, 2px line, area fill at 22% of the line color, no legend.
- Values and labels use the text inks; the colored mark carries identity.
- Gauges: 270° arc, track at 18% of the mark color, rounded ends.
- Text-only presets get a 1px dark outline so they read over bright scenes.

## Motion
Only in answer to an action: selection outline, menu open (120 ms), dialog (160 ms).
Nothing animates on its own. `prefers-reduced-motion` disables all of it.
