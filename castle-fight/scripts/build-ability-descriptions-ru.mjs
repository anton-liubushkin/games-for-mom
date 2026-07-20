/**
 * Build per-rawDescription Russian ability text.
 * Descriptions are keyed by the exact English CFDE `rawDescription`,
 * so owners that share an ability id but different numbers stay distinct
 * (e.g. Zombie Rot 8/250 vs Suffocated Zombie Rot 12/290).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** @type {Array<[RegExp, (m: RegExpMatchArray) => string]>} */
const RULES = [
  [
    /^Damages organic enemies in (\d+) range, dealing (\d+) damage per second$/,
    (m) => `Наносит органическим врагам ${m[2]} урона в секунду в радиусе ${m[1]}.`,
  ],
  [
    /^Infects organic enemies in (\d+) range with a plague, dealing (\d+) damage per second$/,
    (m) =>
      `Заражает органических врагов в радиусе ${m[1]} чумой, нанося ${m[2]} урона в секунду.`,
  ],
  [
    /^(\d+)% chance on each attack to deal (\d+) times the normal damage$/,
    (m) =>
      `${m[1]}% шанс при каждой атаке нанести урон в ${m[2]} раза больше обычного.`,
  ],
  [
    /^(\d+)% chance on each attack to hit for ([\d.]+) times of the normal damage$/,
    (m) =>
      `${m[1]}% шанс при каждой атаке нанести урон в ${m[2]} раза больше обычного.`,
  ],
  [
    /^(\d+)% chance on each attack to hit for ([\d.]+) times of the normal damage\. Can also crit against buildings!$/,
    (m) =>
      `${m[1]}% шанс при каждой атаке нанести урон в ${m[2]} раза больше обычного. Может срабатывать и по зданиям!`,
  ],
  [/^Has (\d+)% chance to deal 2x damage$/, (m) => `${m[1]}% шанс нанести двойной урон.`],
  [
    /^Has (\d+)% chance to deal double damage on hit$/,
    (m) => `${m[1]}% шанс нанести двойной урон при попадании.`,
  ],
  [
    /^Each hit deals (\d+)% of the normal damage to all enemies in (\d+) range in front of this unit$/,
    (m) =>
      `Каждый удар наносит ${m[1]}% обычного урона всем врагам в радиусе ${m[2]} перед этим юнитом.`,
  ],
  [
    /^Each hit deals (\d+)% of the normal damage to all enemies in (\d+) range in front of this unit\. Can also hit buildings!$/,
    (m) =>
      `Каждый удар наносит ${m[1]}% обычного урона всем врагам в радиусе ${m[2]} перед этим юнитом. Также может попадать по зданиям!`,
  ],
  [
    /^This unit's attacks hit all units in a (\d+) AoE around its target\. Units farther away from the target receive less damage$/,
    (m) =>
      `Атаки этого юнита поражают всех юнитов в области ${m[1]} вокруг цели. Юниты дальше от цели получают меньше урона.`,
  ],
  [
    /^This tower's attacks damage units in a (\d+) AoE\. Deals more damage at the center\.$/,
    (m) =>
      `Атаки этой башни наносят урон юнитам в области ${m[1]}. Ближе к центру урон выше.`,
  ],
  [
    /^This unit's attacks hit all units in (\d+) range around its target Armor: Fortified \(5\) Hitpoints: 1250$/,
    (m) => `Атаки этого юнита поражают всех юнитов в радиусе ${m[1]} вокруг цели.`,
  ],
  [
    /^Spell damage taken is reduced by (\d+)%\.?$/,
    (m) => `Получаемый магический урон уменьшен на ${m[1]}%.`,
  ],
  [
    /^Spell damage done to this unit is reduced by (\d+)%$/,
    (m) => `Магический урон по этому юниту уменьшен на ${m[1]}%.`,
  ],
  [
    /^Reduces Spell Damage by (\d+)%$/,
    (m) => `Уменьшает получаемый магический урон на ${m[1]}%.`,
  ],
  [
    /^Takes (\d+)% less damage from spells\.$/,
    (m) => `Получает на ${m[1]}% меньше урона от заклинаний.`,
  ],
  [/^Spell damage reduced by (\d+)%$/, (m) => `Магический урон уменьшен на ${m[1]}%.`],
  [/^(\d+)% spell damage reduction$/, (m) => `Снижение магического урона на ${m[1]}%.`],
  [/^Has (\d+)% spell resistance\.$/, (m) => `Имеет ${m[1]}% сопротивления магии.`],
  [
    /^Dryad receives (\d+)% less damage from spells$/,
    (m) => `Дриада получает на ${m[1]}% меньше урона от заклинаний.`,
  ],
  [
    /^Keeper of the Grove receives (\d+)% less damage from spells$/,
    (m) => `Хранитель рощи получает на ${m[1]}% меньше урона от заклинаний.`,
  ],
  [
    /^Spell damage taken is reduced by (\d+)% and the unit is immune to hex, mind control and instant death\.$/,
    (m) =>
      `Получаемый магический урон уменьшен на ${m[1]}%, и юнит невосприимчив к превращению, контролю разума и мгновенной смерти.`,
  ],
  [
    /^(\d+)% chance on each attack to stun for ([\d.]+) seconds and deal (\d+) extra damage$/,
    (m) =>
      `${m[1]}% шанс при каждой атаке оглушить цель на ${m[2]} секунды и нанести ${m[3]} дополнительного урона.`,
  ],
  [
    /^Has (\d+)% chance to stun enemy for ([\d.]+) seconds? and deal (\d+) additional damage$/,
    (m) =>
      `${m[1]}% шанс оглушить врага на ${m[2]} секунды и нанести ${m[3]} дополнительного урона.`,
  ],
  [/^(\d+)% chance to evade an attack$/, (m) => `${m[1]}% шанс уклониться от атаки.`],
  [/^Can evade attacks \((\d+)%\)$/, (m) => `Может уклоняться от атак (${m[1]}%).`],
  [
    /^This unit's attacks can hit up to (\d+) enemies, dealing (\d+)% less damage on each bounce$/,
    (m) =>
      `Атаки этого юнита могут попасть по ${m[1]} врагам, нанося на ${m[2]}% меньше урона с каждым отскоком.`,
  ],
  [
    /^Each attack burns up to (\d+) mana dealing the same amount of damage$/,
    (m) => `Каждая атака выжигает до ${m[1]} маны, нанося столько же урона.`,
  ],
  [
    /^Each attack burns up to (\d+) mana dealing (\d+)% of the burned mana as damage$/,
    (m) =>
      `Каждая атака выжигает до ${m[1]} маны, нанося ${m[2]}% сожжённой маны в виде урона.`,
  ],
  [
    /^The attacks of this unit decrease damage by (\d+)% for (\d+) seconds$/,
    (m) =>
      `Атаки этого юнита уменьшают урон цели на ${m[1]}% на ${m[2]} секунд.`,
  ],
  [
    /^This unit can't attack flying enemies\.?$/,
    () => `Этот юнит не может атаковать летающих врагов.`,
  ],
  [/^This unit can attack flying enemies$/, () => `Этот юнит может атаковать летающих врагов.`],
  [/^This unit is flying$/, () => `Этот юнит летающий.`],
  [
    /^This unit is immune to certain negative effects$/,
    () => `Этот юнит невосприимчив к некоторым негативным эффектам.`,
  ],
  [
    /^Decreases the armor of all enemies in (\d+) range by (\d+)$/,
    (m) => `Уменьшает броню всех врагов в радиусе ${m[1]} на ${m[2]}.`,
  ],
  [
    /^Adds (\d+) damage to each attack and makes the attack hit all enemies in (\d+) range from the target\. Farther targets get less damage$/,
    (m) =>
      `Добавляет ${m[1]} урона к каждой атаке и заставляет атаку поражать всех врагов в радиусе ${m[2]} от цели. Более дальние цели получают меньше урона.`,
  ],
  [
    /^Reduces attack and movement speed by (\d+)% and deals (\d+) dmg\/sec during (\d+) seconds$/,
    (m) =>
      `Снижает скорость атаки и передвижения на ${m[1]}% и наносит ${m[2]} урона в секунду в течение ${m[3]} секунд.`,
  ],
  [
    /^Attacks that directly target this unit have a (\d+)% chance to do no damage\.$/,
    (m) =>
      `Атаки, нацеленные непосредственно на этого юнита, с вероятностью ${m[1]}% не наносят урона.`,
  ],
  [
    /^Increases attackspeed of allied units in (\d+) range by (\d+)%$/,
    (m) =>
      `Увеличивает скорость атаки союзных юнитов в радиусе ${m[1]} на ${m[2]}%.`,
  ],
  [
    /^Deals up to (\d+) damage to enemies in (\d+) range\. Targets farther away take less damage$/,
    (m) =>
      `Наносит до ${m[1]} урона врагам в радиусе ${m[2]}. Более дальние цели получают меньше урона.`,
  ],
  [
    /^Deals (\d+) damage to nearby enemies in (\d+) range\. Targets further away take less damage$/,
    (m) =>
      `Наносит ${m[1]} урона ближайшим врагам в радиусе ${m[2]}. Более дальние цели получают меньше урона.`,
  ],
  [
    /^Upon death, deals up to (\d+) damage to enemies in (\d+) range\. Targets further away take less damage$/,
    (m) =>
      `При смерти наносит до ${m[1]} урона врагам в радиусе ${m[2]}. Более дальние цели получают меньше урона.`,
  ],
  [
    /^Deals (\d+) additional spell damage on each attack to all enemies in a line$/,
    (m) =>
      `Каждая атака дополнительно наносит ${m[1]} магического урона всем врагам по линии.`,
  ],
  [
    /^This unit's attacks hit all units in ([\d.]+) range behind its target$/,
    (m) => `Атаки этого юнита поражают всех юнитов в радиусе ${m[1]} за целью.`,
  ],
  [
    /^This unit's attacks hits all units in (\d+) range behind its target Armor: Fortified \(5\) Hitpoints: 1350$/,
    (m) => `Атаки этого юнита поражают всех юнитов в радиусе ${m[1]} за целью.`,
  ],
  [
    /^Each attack onto the same target deals (\d+) damage more than the one before\. If the target dies, it explodes dealing (\d+) spell damage to enemies in (\d+) AoE and half of the damage to units in (\d+) AoE$/,
    (m) =>
      `Каждая атака по одной и той же цели наносит на ${m[1]} урона больше предыдущей. Если цель умирает, она взрывается, нанося ${m[2]} магического урона врагам в области ${m[3]} и половину урона юнитам в области ${m[4]}.`,
  ],
  [
    /^Each attack will deal up to (\d+) additional siege damage, reduced proportionally to the elemental's current HP\.$/,
    (m) =>
      `Каждая атака дополнительно наносит до ${m[1]} осадного урона; урон уменьшается пропорционально текущему здоровью элементаля.`,
  ],
  [
    /^Regular attacks are replaced with lightning that hits up to (\d+) targets for (\d+) spell damage, reduced by 50% on buildings\.$/,
    (m) =>
      `Обычные атаки заменяются молнией, поражающей до ${m[1]} целей на ${m[2]} магического урона (по зданиям — на 50% меньше).`,
  ],
  [
    /^Every attack has a (\d+)% chance to deal (\d+) spell damage to ground targets around this unit, reduced by 50% for far away enemies\.$/,
    (m) =>
      `Каждая атака с вероятностью ${m[1]}% наносит ${m[2]} магического урона наземным целям вокруг этого юнита; дальним врагам — на 50% меньше.`,
  ],
  [
    /^Stuns all ground units in (\d+) range for ([\d.]+) seconds, dealing (\d+) damage to them$/,
    (m) =>
      `Оглушает всех наземных юнитов в радиусе ${m[1]} на ${m[2]} секунды, нанося им ${m[3]} урона.`,
  ],
  [
    /^Grants a (\d+)% chance on each attack to hit all enemies in (\d+) range for (\d+) damage and all units in (\d+) for half of the damage$/,
    (m) =>
      `${m[1]}% шанс при каждой атаке нанести ${m[3]} урона всем врагам в радиусе ${m[2]} и половину урона всем юнитам в радиусе ${m[4]}.`,
  ],
  [
    /^Grants a (\d+)% chance on each attack to hit all enemies in (\d+) range for (\d+) damage$/,
    (m) =>
      `${m[1]}% шанс при каждой атаке нанести ${m[3]} урона всем врагам в радиусе ${m[2]}.`,
  ],
  [
    /^(\d+)% chance to deal (\d+) damage in (\d+) AoE$/,
    (m) => `${m[1]}% шанс нанести ${m[2]} урона в области ${m[3]}.`,
  ],
  [
    /^Has (\d+)% chance to dispell positive buffs from enemies in (\d+) AoE on hit$/,
    (m) =>
      `${m[1]}% шанс при попадании развеять положительные эффекты с врагов в области ${m[2]}.`,
  ],
  [
    /^Has (\d+)% chance to dispell positive buff from target on hit$/,
    (m) => `${m[1]}% шанс при попадании развеять положительный эффект с цели.`,
  ],
  [
    /^After (\d+) attacks this unit splits into (\d+) identical copies\.$/,
    (m) => `После ${m[1]} атак этот юнит разделяется на ${m[2]} одинаковые копии.`,
  ],
  [
    /^Splits upon death into (\d+) hydras, which will split again upon death$/,
    (m) => `При смерти разделяется на ${m[1]} гидр, которые снова разделятся при смерти.`,
  ],
  [/^Spawn (\d+) Giant Spider on death$/, (m) => `При смерти появляется ${m[1]} гигантский паук.`],
  [
    /^Spawn (\d+) Forest Spiders on death$/,
    (m) => `При смерти появляются ${m[1]} лесных паука.`,
  ],
  [
    /^Creates cloud of sand to dim enemy vision in (\d+) rng, affected units miss (\d+)% of their attacks\.$/,
    (m) =>
      `Создаёт облако песка, затемняющее обзор врагов в радиусе ${m[1]}; поражённые юниты промахиваются в ${m[2]}% атак.`,
  ],
  [
    /^Creates cloud of sand to dim enemy vision in (\d+) area, affected units miss (\d+)% of their attacks\.$/,
    (m) =>
      `Создаёт облако песка, затемняющее обзор врагов в области ${m[1]}; поражённые юниты промахиваются в ${m[2]}% атак.`,
  ],
  [
    /^(\d+)% of melee damage dealt to the \w+ is returned back to the attacker\.$/,
    (m) =>
      `${m[1]}% урона ближнего боя, нанесённого этому юниту, возвращается атакующему.`,
  ],
  [
    /^Increases the damage of all friendly units in (\d+) range by (\d+)%\. Lasts (\d+) seconds$/,
    (m) =>
      `Увеличивает урон всех союзных юнитов в радиусе ${m[1]} на ${m[2]}%. Длится ${m[3]} секунд.`,
  ],
  [
    /^Deals (\d+) damage per second to all enemies in (\d+) range$/,
    (m) => `Наносит ${m[1]} урона в секунду всем врагам в радиусе ${m[2]}.`,
  ],
  [
    /^All friendly units in (\d+) range gain a damage shield that reflects (\d+)% melee damage$/,
    (m) =>
      `Все союзные юниты в радиусе ${m[1]} получают щит, отражающий ${m[2]}% урона ближнего боя.`,
  ],
  [
    /^Curses target enemy to miss (\d+)% of his attacks for (\d+) seconds$/,
    (m) =>
      `Проклинает выбранного врага: он промахивается в ${m[1]}% атак в течение ${m[2]} секунд.`,
  ],
  [
    /^(\d+)% chance on each attack to take control of the attacked unit$/,
    (m) =>
      `${m[1]}% шанс при каждой атаке перехватить контроль над атакованным юнитом.`,
  ],
  [
    /^Slows target by (\d+)% on hit for (\d+) seconds\.$/,
    (m) => `При попадании замедляет цель на ${m[1]}% на ${m[2]} секунды.`,
  ],
  [
    /^Deals (\d+)x damage to flying units\.$/,
    (m) => `Наносит летающим юнитам урон, увеличенный в ${m[1]} раза.`,
  ],
  [
    /^Each bloodfiend is spawned with different random abilities and a random armor type\.$/,
    () =>
      `Каждый кровавый бес появляется со случайным набором способностей и случайным типом брони.`,
  ],
  [
    /^Grants a (\d+)% chance on each attack to release a carrion swarm that deals (\d+) damage to all enemies in a cone$/,
    (m) =>
      `${m[1]}% шанс при каждой атаке выпустить рой гнилой плоти, наносящий ${m[2]} урона всем врагам в конусе.`,
  ],
  [
    /^Allied melee units in (\d+) range gain (\d+)% life steal$/,
    (m) =>
      `Союзные юниты ближнего боя в радиусе ${m[1]} получают ${m[2]}% похищения жизни.`,
  ],
];

/** Exact English → Russian for multi-owner ability texts not covered by RULES. */
const MANUAL = {
  "Sends chaotic forces into a random enemy unit. These forces have one of the following effects on the target unit: -The unit explodes (no bounty) -The unit dies (you gain bounty) -The unit transforms into a Mutation that fights for you -The unit is hexed or banished -The unit receives 500 damage -The unit gets 400 bonus health and +25 damage and is fully healed -The unit is stunned for 6 seconds and receives 200 spell damage -Nothing happens at all":
    "Направляет силы хаоса в случайного вражеского юнита. Возможен один из эффектов: юнит взрывается (без награды); юнит умирает (вы получаете награду); юнит превращается в Мутацию, сражающуюся за вас; юнит превращён или изгнан; юнит получает 500 урона; юнит получает +400 здоровья и +25 урона и полностью исцеляется; юнит оглушён на 6 секунд и получает 200 магического урона; ничего не происходит.",

  "Whenever this unit takes any damage from a melee attacker it has a 15% chance to retaliate, dealing 25 spell damage and stunning the enemy for 2s.":
    "Когда этот юнит получает урон от атаки ближнего боя, с вероятностью 15% он отвечает, нанося 25 магического урона и оглушая врага на 2 секунды.",

  "Whenever this unit takes any damage from a melee attacker it has a 30% chance to retaliate, dealing 50 spell damage and stunning the enemy for 4s.":
    "Когда этот юнит получает урон от атаки ближнего боя, с вероятностью 30% он отвечает, нанося 50 магического урона и оглушая врага на 4 секунды.",

  "Flying enemies around this unit have their attack and movement speed reduced by 20% until they leave the area.":
    "Летающие враги вокруг этого юнита получают −20% к скорости атаки и передвижения, пока не покинут область.",

  "Flying enemies around this unit have their attack and movement speed reduced by 35% until they leave the area.":
    "Летающие враги вокруг этого юнита получают −35% к скорости атаки и передвижения, пока не покинут область.",

  "20% chance on each attack to stun for 0.5 seconds and deal 125 extra damage.":
    "20% шанс при каждой атаке оглушить цель на 0.5 секунды и нанести 125 дополнительного урона.",

  "Casts a healing wave onto an ally that hits up to 2 targets. Heals 150 hitpoints on the first target and 40% less on each bounce":
    "Применяет волну исцеления к союзнику: до 2 целей. Первая цель восстанавливает 150 здоровья, каждая следующая — на 40% меньше.",

  "Casts a healing wave onto an ally that hits up to 6 targets. Heals 300 hitpoints on the first target and 20% less on each bounce":
    "Применяет волну исцеления к союзнику: до 6 целей. Первая цель восстанавливает 300 здоровья, каждая следующая — на 20% меньше.",

  "Has a 25% chance on each attack to cast a chainlighting that hits up to 7 enemies, dealing 150 damage to the first one and 30% less per bounce":
    "25% шанс при каждой атаке вызвать цепную молнию по до 7 врагам: 150 урона первой цели и на 30% меньше с каждым отскоком.",

  "Has a 30% chance on each attack to cast a chainlighting that hits up to 7 enemies, dealing 230 damage to the first one and 20% less per bounce":
    "30% шанс при каждой атаке вызвать цепную молнию по до 7 врагам: 230 урона первой цели и на 20% меньше с каждым отскоком.",

  "Upon death, the Goblin Rocketeer explodes and deals up to 325 damage to enemies in 320 range. Targets farther away take less damage.":
    "При смерти Гоблин-ракетчик взрывается и наносит до 325 урона врагам в радиусе 320. Более дальние цели получают меньше урона.",

  "Upon death, Shredder deals up to 50 damage to enemies in 300 range. Targets farther away take less damage. Each time the Shredder gets hit by a negative special building the explosion damage gets doubled and the ranged gets increased slightly. Maximum is at 4 hits.":
    "При смерти Шреддер наносит до 50 урона врагам в радиусе 300. Более дальние цели получают меньше урона. Каждый раз, когда Шреддер получает удар от негативного особого здания, урон взрыва удваивается, а радиус немного увеличивается. Максимум — после 4 попаданий.",

  "Suicides, dealing 275 damage to ground enemies in 150 range and 125 damage to enemies in 300 range. Buildings receive only 75% of the damage":
    "Самоуничтожается, нанося 275 урона наземным врагам в радиусе 150 и 125 урона врагам в радиусе 300. Здания получают только 75% урона.",

  "Upon death, Lunatic Goblin deals up to 150 damage to enemies in 280 range. Targets farther away take less damage. Stacks with the suicide damage.":
    "При смерти Безумный гоблин наносит до 150 урона врагам в радиусе 280. Более дальние цели получают меньше урона. Складывается с уроном самоубийства.",

  "Deals 4 damage per second and slows attack and movementspeed by 35%. Lasts 2 seconds":
    "Наносит 4 урона в секунду и замедляет скорость атаки и передвижения на 35%. Длится 2 секунды.",

  "Deals 4 damage per second and slows attack and movementspeed by 35%. Lasts 5 seconds":
    "Наносит 4 урона в секунду и замедляет скорость атаки и передвижения на 35%. Длится 5 секунд.",

  "Has 20% chance to increase its attack speed and get 30% additional damage on being hit":
    "20% шанс при получении урона повысить свою скорость атаки и получить +30% дополнительного урона.",

  "Has 15% chance to increase its attack speed and get 20% additional damage on being hit":
    "15% шанс при получении урона повысить свою скорость атаки и получить +20% дополнительного урона.",

  "Immobilizes enemy units. Lasts 12 seconds":
    "Обездвиживает вражеских юнитов. Длится 12 секунд.",

  "Immobilizes enemy units. Lasts 10 seconds":
    "Обездвиживает вражеских юнитов. Длится 10 секунд.",

  "Heals 75 hp and adds 2 armor to target":
    "Исцеляет цель на 75 здоровья и даёт +2 брони.",

  "Heals 150 hp and adds 3 armor to target":
    "Исцеляет цель на 150 здоровья и даёт +3 брони.",

  "Heals 400 hp over 10 seconds": "Исцеляет 400 здоровья за 10 секунд.",

  "Heals 200 hp over 10 seconds": "Исцеляет 200 здоровья за 10 секунд.",

  "Shoots at 7 targets simultaneously": "Стреляет сразу по 7 целям.",

  "Shoots at 3 targets simultaneously": "Стреляет сразу по 3 целям.",

  "The assassin cloaks whenever possible, gaining +30% movement speed. While cloaked, they wait until a viable target appears before attempting a backstab.\\r\\nTargets are prioritized in this order:\\r\\n 1. Units that can be killed in one hit\\r\\n 2. Units with mana\\r\\n\\r\\nA successful backstab deals +150 bonus damage.":
    "Убийца становится невидимым при первой возможности и получает +30% к скорости передвижения. В невидимости ждёт подходящую цель для удара в спину. Приоритет целей: 1) юниты, которых можно убить одним ударом; 2) юниты с маной. Успешный удар в спину наносит +150 дополнительного урона.",

  "The assassin cloaks whenever possible, gaining +45% movement speed. While cloaked, they wait until a viable target appears before attempting a backstab.\\r\\nTargets are prioritized in this order:\\r\\n 1. Units that can be killed in one hit\\r\\n 2. Units with mana\\r\\n\\r\\nA successful backstab deals +300 bonus damage.":
    "Убийца становится невидимым при первой возможности и получает +45% к скорости передвижения. В невидимости ждёт подходящую цель для удара в спину. Приоритет целей: 1) юниты, которых можно убить одним ударом; 2) юниты с маной. Успешный удар в спину наносит +300 дополнительного урона.",

  "On attack, reduces the armor of the attacked unit by 4 for 1.5 seconds":
    "При атаке снижает броню цели на 4 на 1.5 секунды.",

  "On attack, reduces the armor of the attacked unit by 7 for 1.5 seconds":
    "При атаке снижает броню цели на 7 на 1.5 секунды.",

  "Every time this units kills an enemy it is healed by 14%.":
    "Каждый раз, когда этот юнит убивает врага, он исцеляется на 14%.",

  "Every time this units kills an enemy it is healed by 20%.":
    "Каждый раз, когда этот юнит убивает врага, он исцеляется на 20%.",

  "Each attack against ground units has a 10% chance to freeze the target to the ground for 7 seconds, dealing 15 damage per second":
    "Каждая атака по наземным юнитам с вероятностью 10% замораживает цель на месте на 7 секунд, нанося 15 урона в секунду.",

  "Each attack against ground units has a 5% chance to freeze the target to the ground for 7 seconds, dealing 15 damage per second":
    "Каждая атака по наземным юнитам с вероятностью 5% замораживает цель на месте на 7 секунд, нанося 15 урона в секунду.",

  "Each attack against ground units and buildings has a 20% chance to freeze the target to the ground for 12.5 seconds, dealing 30 damage per second":
    "Каждая атака по наземным юнитам и зданиям с вероятностью 20% замораживает цель на месте на 12.5 секунды, нанося 30 урона в секунду.",

  "Each attack against ground units and buildings has a 10% chance to freeze the target to the ground for 7 seconds, dealing 15 damage per second":
    "Каждая атака по наземным юнитам и зданиям с вероятностью 10% замораживает цель на месте на 7 секунд, нанося 15 урона в секунду.",

  "Each attack against ground units and buildings has a 10% chance to freeze the target to the ground for 10 seconds, dealing 20 damage per second":
    "Каждая атака по наземным юнитам и зданиям с вероятностью 10% замораживает цель на месте на 10 секунд, нанося 20 урона в секунду.",

  "Casts Frost Armor onto an ally granting a 3.5 armor bonus. All melee units that hit the armored unit will be chilled for 4 seconds. Armor lasts 30 seconds":
    "Накладывает на союзника Ледяную броню (+3.5 брони). Все юниты ближнего боя, ударившие защищённого, охлаждаются на 4 секунды. Броня длится 30 секунд.",

  "Casts Frost Armor onto an ally granting a 7 armor bonus. All melee units that hit the armored unit will be chilled for 6 seconds. Armor lasts 45 seconds":
    "Накладывает на союзника Ледяную броню (+7 брони). Все юниты ближнего боя, ударившие защищённого, охлаждаются на 6 секунд. Броня длится 45 секунд.",

  "Increases an allies armor by 5, its damage by 40% and its hitpoint regeneration by 8 hitpoints per second. The buff lasts 60 seconds.":
    "Увеличивает броню союзника на 5, его урон на 40% и регенерацию здоровья на 8 в секунду. Эффект длится 60 секунд.",

  "Increases an allies armor by 4, its damage by 20% and its hitpoint regeneration by 3 hitpoints per second. The buff lasts 60 seconds.":
    "Увеличивает броню союзника на 4, его урон на 20% и регенерацию здоровья на 3 в секунду. Эффект длится 60 секунд.",

  "Whenever this unit kills an enemy it goes into a rampage, gaining 200% attack speed, 25% movement speed, but also takes 10% more damage. Rampage lasts 6 seconds. When losing 25% HP, receives 30 bonus damage.":
    "Когда этот юнит убивает врага, он входит в ярость: +200% скорости атаки, +25% скорости передвижения, но получает на 10% больше урона. Ярость длится 6 секунд. При потере 25% здоровья получает +30 урона.",

  "Whenever this unit kills an enemy it goes into a rampage, gaining 200% attack speed, 25% movement speed, but also takes 10% more damage. Rampage lasts 6 seconds":
    "Когда этот юнит убивает врага, он входит в ярость: +200% скорости атаки, +25% скорости передвижения, но получает на 10% больше урона. Ярость длится 6 секунд.",

  "Conjures 3 missiles that heal allies by 40 hitpoints in a 175 range area of effect.":
    "Создаёт 3 снаряда, исцеляющих союзников на 40 здоровья в области радиуса 175.",

  "Conjures 4 missiles that heal allies by 85 hitpoints in a 175 range area of effect.":
    "Создаёт 4 снаряда, исцеляющих союзников на 85 здоровья в области радиуса 175.",

  "Raises a random type Skeleton from a random corpse.":
    "Поднимает скелета случайного типа из случайного трупа.",

  "Raises a skeleton": "Поднимает скелета.",

  "Units hit by the Plague Bearer get their movement speed reduced by 30% and receive 15 damage per second for 15 seconds":
    "Юниты, поражённые Чумоносцем, получают −30% к скорости передвижения и 15 урона в секунду в течение 15 секунд.",

  "Units hit by the Zombie get their movement speed reduced by 15% and receive 8 damage per second for 10 seconds":
    "Юниты, поражённые Зомби, получают −15% к скорости передвижения и 8 урона в секунду в течение 10 секунд.",

  "Regains 70% of its attack damage":
    "Восстанавливает здоровье в размере 70% от урона своей атаки.",

  "Regains 100% of its attack damage and permanently decreases armor by 2 with every attack with a maximum of 10.":
    "Восстанавливает здоровье в размере 100% от урона своей атаки и навсегда снижает броню цели на 2 с каждой атакой (максимум 10).",

  "Returns 10% of received melee damage to the attacker":
    "Возвращает атакующему 10% полученного урона ближнего боя.",

  "Each hit deals a portion of the normal damage to nearby enemies":
    "Каждый удар наносит часть обычного урона ближайшим врагам.",

  "Chance on each attack to stun the target":
    "Шанс при каждой атаке оглушить цель.",

  "Chance on each attack to deal bonus damage":
    "Шанс при каждой атаке нанести дополнительный урон.",

  "Chance to evade an attack": "Шанс уклониться от атаки.",
};

function translateByRules(en) {
  const text = en.trim();
  for (const [re, fn] of RULES) {
    const m = text.match(re);
    if (m) return fn(m);
  }
  return null;
}

function collectRawDescriptions() {
  const index = JSON.parse(readFileSync(join(root, "data/races.json"), "utf8"));
  /** @type {Map<string, { id: string, owners: Set<string> }>} */
  const byEn = new Map();
  for (const race of index.races) {
    const data = JSON.parse(readFileSync(join(root, "data", race.file), "utf8"));
    for (const group of ["buildings", "upgrades", "units"]) {
      for (const owner of data[group] ?? []) {
        for (const ability of owner.abilities ?? []) {
          const en = String(ability.rawDescription || "").trim();
          if (!en) continue;
          if (!byEn.has(en)) {
            byEn.set(en, { id: ability.id, owners: new Set() });
          }
          byEn.get(en).owners.add(owner.id);
        }
      }
    }
  }
  return byEn;
}

function main() {
  const localePath = join(root, "data/locales/ru.json");
  const locale = JSON.parse(readFileSync(localePath, "utf8"));
  const byEn = collectRawDescriptions();

  /** @type {Record<string, Set<string>>} */
  const variantsById = {};
  for (const [en, meta] of byEn) {
    if (!variantsById[meta.id]) variantsById[meta.id] = new Set();
    variantsById[meta.id].add(en);
  }

  /** @type {Record<string, string>} */
  const abilityDescriptions = {};
  const missing = [];

  const previous = locale.abilityDescriptions ?? {};

  for (const [en, meta] of byEn) {
    const fromManual = MANUAL[en];
    const fromRules = translateByRules(en);
    // Prefer a previous per-raw translation over a collapsed per-id description.
    const fromPrevious =
      typeof previous[en] === "string" && previous[en].trim()
        ? previous[en]
        : null;
    const singleReuse =
      variantsById[meta.id].size === 1
        ? locale.abilities?.[meta.id]?.description
        : null;

    const ru = fromManual || fromRules || fromPrevious || singleReuse || null;
    if (!ru) {
      missing.push({ id: meta.id, en });
      continue;
    }
    abilityDescriptions[en] = ru;
  }

  if (missing.length) {
    console.error("Missing translations:", missing.length);
    for (const row of missing.slice(0, 40)) {
      console.error(`- ${row.id}: ${JSON.stringify(row.en)}`);
    }
    process.exit(1);
  }

  // Drop collapsed per-id descriptions; names stay on abilities[id].
  for (const entry of Object.values(locale.abilities ?? {})) {
    if (entry && typeof entry === "object") delete entry.description;
  }

  // Keep names for abilities that exist in race data but not yet in catalog.
  if (!locale.abilities) locale.abilities = {};
  if (!locale.abilities.suicide) {
    locale.abilities.suicide = { name: "Самоубийство" };
  }

  locale.abilityDescriptions = abilityDescriptions;
  writeFileSync(localePath, `${JSON.stringify(locale, null, 2)}\n`);

  // Spot-check Rot variants.
  const rot8 =
    abilityDescriptions[
      "Damages organic enemies in 250 range, dealing 8 damage per second"
    ];
  const rot12 =
    abilityDescriptions[
      "Damages organic enemies in 290 range, dealing 12 damage per second"
    ];
  if (!rot8?.includes("8") || !rot8?.includes("250")) {
    throw new Error(`Bad rot/250 translation: ${rot8}`);
  }
  if (!rot12?.includes("12") || !rot12?.includes("290")) {
    throw new Error(`Bad rot/290 translation: ${rot12}`);
  }
  if (rot8 === rot12) {
    throw new Error("Rot variants must differ");
  }

  console.log(
    `Wrote ${Object.keys(abilityDescriptions).length} abilityDescriptions; dropped per-id description fields.`,
  );
  console.log("rot n00B:", rot8);
  console.log("rot n01K:", rot12);
}

main();
