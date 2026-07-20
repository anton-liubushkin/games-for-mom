# Drawing Alive

Нарисуй на листе — получи короткую анимацию.

| Режим | Где считается | Что делает |
|------|----------------|------------|
| **Слои** | локальный FastAPI | сегментация объектов + loop |
| **Magic** | OpenRouter video API | image-to-video (по умолчанию `x-ai/grok-imagine-video`, 1 с, 480×480) |
| fallback | браузер | Phase A ink/paper, если API выключен |

## Setup

```bash
cd drawing-alive
python3 -m venv .venv
source .venv/bin/activate
pip install -r server/requirements.txt

cp .env.example .env
# впиши OPENROUTER_API_KEY=...

npm run serve:api
```

Открой [http://127.0.0.1:8010/](http://127.0.0.1:8010/).

### Env

| Variable | Default | Meaning |
|----------|---------|---------|
| `OPENROUTER_API_KEY` | — | обязателен для Magic |
| `OPENROUTER_VIDEO_MODEL` | `x-ai/grok-imagine-video` | модель OpenRouter |
| `OPENROUTER_VIDEO_DURATION` | `1` | секунды |
| `OPENROUTER_VIDEO_SIZE` | `480x480` | размер кадра |
| `OPENROUTER_INPUT_MAX_SIDE` | `480` | даунскейл рисунка перед отправкой |

## Test

```bash
npm test
npm run test:server
curl -s http://127.0.0.1:8010/api/health
```

## Notes

- Magic может занять 1–3+ минуты (асинхронная генерация + polling на сервере).
- Рисунок уходит в OpenRouter как `data:image/png;base64,...` (first frame).
- Не коммить `.env`.
