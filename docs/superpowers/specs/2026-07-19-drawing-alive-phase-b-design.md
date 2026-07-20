# Drawing Alive — Design (Phase B)

## Goal

Local backend + dual modes in the UI:

- **Layers** (ship now): segment drawing into object layers, animate each layer independently, preserve strokes.
- **Magic**: OpenRouter async video API (`x-ai/grok-imagine-video` by default).

## Modes

| Mode | Backend | Fallback if API down |
|------|---------|----------------------|
| Layers | `POST /api/animate/layers` | Phase A client ink/paper loop |
| Magic | `POST /api/animate/magic` → OpenRouter I2V MP4 | Needs `OPENROUTER_API_KEY` |

## API

- `GET /api/health` → `{ ok, modes: ["layers"], magicReady: false }`
- `POST /api/animate/layers` body: PNG bytes (`multipart` file `image`)  
  → `{ frameCount, layerCount, ms, frames: [pngBase64...] }`
- `POST /api/animate/magic` → `{ videoBase64, model, ms, ... }` via OpenRouter

Static UI served from the same FastAPI process (one port).

## Segmentation (Layers v1)

OpenCV connected components on ink mask (threshold vs paper). No multi‑GB model download; good fit for marker/pen drawings. Swap-in for SAM later without changing the API contract.

## Animation

Per-layer looping transforms with phase offsets; paper static; light grain; ~16 frames.

## Non-goals (this slice)

- Camera upload
- Real I2V weights
- Auth / remote deploy of the API
