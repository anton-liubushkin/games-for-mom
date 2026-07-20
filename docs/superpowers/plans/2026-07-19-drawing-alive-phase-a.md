# Drawing Alive Phase A Implementation Plan

> **For agentic workers:** Phase A implemented in-repo; this plan documents what was built and the Phase B handoff.

**Goal:** Browser-only draw → short looping animation without ML.

**Architecture:** Static folder `drawing-alive/`; `draw.js` for input, `animate.js` for ink separation + looping transforms, `app.js` for UI.

**Tech Stack:** Vanilla HTML/CSS/JS modules, canvas 2D, Node tests for pure animation helpers.

## Global Constraints

- No server / no model downloads in Phase A
- Preserve stroke pixels (transform only)
- Seamless loop (periodic transforms)
- Russian UI copy

## Tasks

- [x] Scaffold `drawing-alive/` + README + root README entry
- [x] Drawing surface (brush, eraser, color, size, clear)
- [x] Animate pipeline + preview loop + frame strip
- [x] Unit tests for loop seam + ink separation
- [x] Phase B: FastAPI layers mode + Magic stub + UI mode switch
