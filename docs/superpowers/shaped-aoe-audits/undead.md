# Undead shaped AoE audit

**Race:** `undead` · **Data:** `castle-fight/data/undead.json` · **Sources:** CFDE `/api/meta/race/Undead`, unit APIs, `cfde-map-extract.json` (objects + ability `A05M`).

**Summary:** After a full roster re-scan (CFDE race API + every ability in `undead.json` + extract `AUcs`/`wave`/`cone` tips), **only one** directional AoE remains: Mighty Necromancer Carrion Swarm. Base necromancer has **no** swarm. No second wave/cone unit on Undead.

---

## Annotated

| Unit | Ability | Shape | Evidence |
|------|---------|-------|----------|
| `u009` Mighty Necromancer | `carrion_swarm` | `wave` + `range: 650`, `lineWidth: 150` | CFDE tip: cone. Extract `A05M` (`AUcs`): `Ucs1`=70, `Ucs3`=650, `aare`=150. **Wired:** `spawnTravelingWave` from caster along attack facing; each unit hit once. |

### Explicit non-matches (checked)

| Unit / building | Why not shaped AoE |
|-----------------|---------------------|
| `u005` necromancer | Only `raise_dead` — **no** Carrion Swarm on CFDE tip or data. |
| `h04B` Temple of Necromancy | Tooltip lists Carrion Swarm for the **trained unit** (`u009`); building itself has no combat swarm ability. |
| `u00D` Lich King | Death and Decay = circle around target; no cone/wave. |
| Extract `A00P` (*"gigantic wave … in a line"*) | Orphan ability in map data — **not** attached to any Undead roster object. |

---

## Left as circle / splash

| Unit / building | Ability | Why |
|-----------------|---------|-----|
| `n00E` Flesh Golem | `pulverize` | Dual-radius splash (150 full / 250 half) — concentric rings. |
| `u000` frostwyrm | `splash_damage` | Target-centered splash ring (225). |
| `u00D` Lich King | `decaying_attack` (Death and Decay) | *"300 AoE around its target"* — circle. |
| `u007` Plague Bearer | `plague_cloud` | Persistent radial plague DoT. |
| `n01K` / `n00B` | `rot` | Radius DoT auras (290 / 250). |
| `u001` Banshee | `fear_aura` | 450-range debuff aura. |
| `h01O` Turret of Souls | `weaken_soul` | Tower armor aura (500). |
| `h01U` / `h05H` | `vampiric_aura` | 900-range ally aura. |
| `h01Q` City of Decay | `decay` | Global DoT. |
| Skeletons / vampires (summons) | — | No directional AoE tips. |

---

## Needs engine wiring (integrator)

| Ability | Why data alone is not enough |
|---------|------------------------------|
| `carrion_swarm` | **Wired:** traveling wave (`range` 650, `lineWidth` 150, `waveSpeed` 900 amsp, damage 70). |
| `pulverize` | Already wired via `applyCleave` non-frontal dual-radius path — circle splash FX. |

---

## Annotated count

**1** (`carrion_swarm`)

## Wiring needs

**0 remaining** for Undead shaped AoE.
