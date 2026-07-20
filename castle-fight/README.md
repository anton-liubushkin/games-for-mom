# Castle Fight (Browser MVP)

Браузерная копия духа [Castle Fight](https://castlefight.cfd/) — стратегия непрямого управления: строй здания, юниты сами идут по линиям и бьют замок противника.

## Scope

- 1 игрок vs AI, **выбор расы** на старте (все 14 рас CFDE)
- ИИ играет за **случайную** расу (может совпасть с игроком)
- 2 линии, один раунд
- Ростеры из CFDE API + bounty/HP из map extract; Human — curated `data/human.json`
- Золото и дерево; mana, способности, трупы, башни
- Пауза производства и улучшения; туман войны; камера zoom/pan
- Canvas-графика, характеры AI

Не в scope: онлайн, items/perks, sync/caging.

## Data snapshot

Авторитетный источник баланса — распакованная карта **CFDE Beta 9.04**
(`data/cfde-map-extract.json`, скрипт `scripts/extract-cfde-map.mjs`):
размер террейна **133×65**, bounty по всем object id (все расы), `BoneDecayTime`
и прочий `war3mapMisc.txt`. При добавлении новых рас парсить `.w3x` заново
не нужно — смотри `bountyById` / `objectsById`.

`data/human.json` — curated Human roster. Остальные расы: `data/<race>.json`
(генерация `node scripts/fetch-races.mjs`), индекс `data/races.json`.
Иконки — `assets/icons/` с `castlefight.cfd/warcraft3_icons/`.

Дополнительные источники интерпретации:

- [Gryphon Rider h016](https://castlefight.cfd/api/meta/unit/h016) — точные
  шанс, урон, число целей и затухание Chain Lightning; API не содержит радиус
  скачка, поэтому используется явно помеченный оригинальный радиус Warcraft III
  500 world units из
  [Chain Lightning](https://liquipedia.net/warcraft/Chain_Lightning).
- [Marksman h05C](https://castlefight.cfd/api/meta/unit/h05C) — две air-only
  строки атаки (800/69 DPS и 500/28 DPS). По правилам
  [Warcraft III Attack Index](https://liquipedia.net/warcraft/Attack_Index)
  первая подходящая атака всегда приоритетна; вторая реализована как
  data-driven fallback, а не одновременный дополнительный выстрел. Для
  отсутствующих damage/cooldown второго профиля runtime сохраняет точные 28 DPS
  как 28 среднего урона за 1 секунду и помечает это приближением.

## Локализация

Интерфейс использует `data/locales/ru.json`.
Исходные поля `name` и `rawDescription` в race JSON сохраняются на английском для парсинга и сверки с CFDE.

## Runtime approximations

- Mana regeneration задаётся у каждого mana-bearing entry. Для платных
  заклинаний: `primaryManaCost / (primaryCooldown × 1.25)`; для Prayer и прочих
  автоматических заклинаний без mana cost — `0`, поскольку mana не ограничивает
  частоту их применения.
- Экономика матча берётся из `*.economy`: старт **250 gold / 125 lumber**
  (дефолт CFDE Beta 9.04), пассивный gold-инком каждые 10 с по формуле
  [castlefight.cfd/guides/income](https://castlefight.cfd/guides/income)
  (доля от стоимости зданий + progressive tax). Без зданий инком = 0; lumber —
  разовый refund с pure-gold построек, не пассивный тик.
- **Auras vs damage AoE:** tip «in N range» / object `aare` for `type: "aura"`
  are true radii → `scaledAuraRadius` = `N × COMBAT_RANGE_SCALE`. Splash / Rot /
  Immolation footprints stay diameters → `scaledAoeRadius` = `(N / 2) × scale`.
- **Non-stat auras:** `bright_aura_of_grace` (map-wide revive proc) and
  `call_to_arms` (extra spawn chance) are `type: "aura"` in data but resolve via
  dedicated game hooks, not `calculateAuraBonuses`.
- **Aura stacking:** same positive/negative stat from multiple sources keeps the
  strongest value (no stack), except Coral Statue unit heal when
  `healthRegenStacks: true`.

## Run

```bash
cd castle-fight
npm test
npm run serve
# http://127.0.0.1:8010/
```

## Controls

1. На старте выбери расу и нажми «Играть».
2. HUD: золото, дерево, HP замков, расы и характер AI.
3. Выбери здание на панели — сетка и призрак привяжутся к клеткам.
4. ЛКМ ставит здание, если хватает золота и дерева.
5. Кликни по своему зданию — HP/mana, производство, улучшения.
6. Клик по замку — найм защитников.
7. ПКМ / Esc / клик вне зоны — отмена размещения.
8. `+`/`−` и pinch — зум; трекпад / края / стрелки — пан.
