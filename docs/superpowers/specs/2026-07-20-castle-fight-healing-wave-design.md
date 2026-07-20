# Healing Wave — ballistic ally chain

## Scope

Elf Sorceress (`h07B`) / Wizard (`h00W`) `healing_wave` only.

## Map fields

| Unit | Cast gate | Wave data |
|------|-----------|-----------|
| Sorceress | `A0A7` (Ahea): acdn 8, amcs 50, **aran 500** | `A0A8` (AChv): Ocl1=150, Ocl2=2, Ocl3=0.4, **aran 900** |
| Wizard | `A00X`: acdn 12, amcs 70, aran 500 | `A00Y`: Ocl1=300, Ocl2=6, Ocl3=0.2, aran 900 |

Runtime: `castRange=500`, `bounceRange=900`, heal/targets/falloff from Ocl*.

## Behavior

Same hop pipeline as Chain Lightning / mbounce: missile → effect on impact → nearest valid next target within bounce range. Allies with `hp < maxHp` only. Visual: `spell_orb`.

## Audit — not chain-heal

- **Heal Spray** (Pandaren Sagepaw): wired separately — parallel `spell_orb` missiles (`A0GP`/`A0HI` ANhs: Ncs3 count, aare splash, amsp speed, aran castRange). Each ally healed at most once per cast.
- Nature's Touch / Rejuvenation / Faerie heal / Replenishment: single-target (or HoT).
