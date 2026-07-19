# Castle Fight (Browser MVP)

Браузерная копия духа [Castle Fight](https://castlefight.cfd/) — стратегия непрямого управления: строй здания, юниты сами идут по линиям и бьют замок противника.

## MVP scope

- 1 игрок vs AI, оба **Human**
- 2 линии, один раунд
- Почти полный Human build menu (замороженный snapshot)
- Gold + lumber, упрощённый income
- Простая canvas-графика
- Характеры AI (случайный выбор)

Не в MVP: онлайн, другие расы, items/perks, sync/caging.

## Data snapshot

`data/human.json` — frozen snapshot от **2026-07-19**, источник: [Compendium](https://castlefight.cfd/compendium) + публичный changelog DE. Точный live API рас недоступен снаружи; цифры best-effort для играбельного зеркала.

## Run

```bash
cd castle-fight
npm test
npm run serve
# http://127.0.0.1:8010/
```

## Controls

1. Выбери здание на панели  
2. Появится сетка — призрак примагничивается к клетке  
3. ЛКМ — поставить (если хватает ресурсов)  
4. ПКМ / Esc / клик вне своей зоны — отмена  
