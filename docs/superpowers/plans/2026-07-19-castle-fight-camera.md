# Castle Fight Camera Implementation Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox syntax.

**Goal:** Overlay HUD/dock on the map; add zoom (1–2) and free 2D pan.

**Architecture:** Pure `js/camera.js` math + CSS overlay layout; `render.js` applies camera transform; `main.js` wires wheel/keys/edge pan.

**Tech Stack:** Vanilla JS, Canvas 2D, node:test.

## Tasks

- [x] Task 1: `camera.js` + `tests/camera.test.mjs` (fit scale, clamp, zoom anchor, pan, screenToWorld)
- [x] Task 2: Overlay layout in `index.html` / `styles.css`
- [x] Task 3: Wire resize, render transform, inputs in `main.js`; update `render.js` clear/transform
- [x] Task 4: `npm test` green
