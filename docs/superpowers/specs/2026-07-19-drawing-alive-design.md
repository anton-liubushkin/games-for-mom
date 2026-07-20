# Drawing Alive — Design (Phase A)

## Goal

Browser-only prototype: draw on a canvas, press a button, get a short seamless looping animation that keeps the child's strokes intact (no generative redraw).

## Non-goals (Phase A)

- Phone camera / photo upload
- Server or local ML models
- Multi-object semantic segmentation
- Story-length video

## UX

1. Drawing surface (brush, eraser, clear, color, size)
2. Primary action: **Оживить**
3. Loop preview (1–2 s, ~10–12 fps feel)
4. Optional strip of generated frames

## Pipeline (client)

1. **Capture** — export drawing `ImageData`
2. **Separate** — threshold ink vs paper (no ML)
3. **Animate** — apply looping transforms to ink layer (float, squash/stretch, slight rotate/wiggle)
4. **Style** — low fps pacing + light grain
5. **Present** — `requestAnimationFrame` loop + frame thumbnails

## Architecture

```
drawing-alive/
  index.html
  css/styles.css
  js/draw.js      # pen/eraser input
  js/animate.js   # ink separation + frame transforms (pure logic)
  js/app.js       # UI wiring
```

Phase B later: same UI, swap/extend `animate.js` with calls to a local backend.

## Success criteria

- Empty drawing → clear message, no crash
- Non-empty drawing → seamless loop in under ~300 ms on a laptop
- Strokes remain recognizable (pixel identity preserved, only transformed)
