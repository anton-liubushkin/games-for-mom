# Castle Fight — Overlay HUD + Camera Zoom/Pan

## Goal

Match HUD (top) and bottom dock overlay the playfield. The map fills the match screen underneath and supports zoom + free 2D pan.

## Decisions

| Topic | Choice |
|---|---|
| Approach | Camera in render (`setTransform`), not CSS transform or native scroll |
| Min zoom | Fit entire map in viewport (current “full width” feel) = zoom `1` |
| Max zoom | `2` (2× fit scale) |
| Zoom input | `+` / `−` keys; trackpad pinch (`wheel` + `ctrlKey`) |
| Pan input | Two-finger trackpad (`wheel` deltaX+deltaY); screen-edge scroll; arrow keys (combinable) |
| Pan axes | Free 2D (diagonal allowed); not axis-locked |
| Clamp | Keep view over the map; no empty void beyond map edges when zoomed |

## Layout

- `#match-screen` is a full-size positioning context.
- `.stage-wrap` + `#game` are `absolute; inset: 0` under chrome.
- `.hud` and `#bottom-dock` are absolutely positioned on top with higher z-index; they keep their own pointer events.

## Camera model

- State: `zoom ∈ [1, 2]`, center `(cx, cy)` in world pixels, viewport size, map size.
- `scale = min(viewW/mapW, viewH/mapH) * zoom`.
- Transform: center the world point `(cx, cy)` in the viewport.
- `screenToWorld` / clamp shared by input and render.

## Non-goals

- Minimap, pinch UI chrome, mouse-drag pan, browser scrollbars.
