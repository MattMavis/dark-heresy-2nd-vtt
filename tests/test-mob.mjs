// Mob tokens: size bands, wound pool, damage rules, snapshot round-trip. Collective names.
import { check, done } from './harness.mjs';
import { assignTargets, chooseWeapon } from '../src/module/rules/npc-groups.mjs';
import { MOB, applyMobHit, freeCells, parseSpecials, poolOf, restoreToken, shouldBreak, sizeForCount, soakedDamage, writeBackItem } from '../src/module/rules/mob.mjs';
import { BIG_NOUNS, COLLECTIVE_NOUNS, SMALL_NOUNS, collectiveName, nounPool, pluralize } from '../src/module/rules/group-names.mjs';

check('size bands from living count', [2, 4, 5, 9, 10, 25].map(sizeForCount), [1, 1, 2, 2, 3, 3]);
check('a mob of one auto-breaks, two does not', [shouldBreak(1), shouldBreak(2)], [true, false]);

const body = (value, max = 10) => ({ token: { name: 'T', delta: { system: { wounds: {} } } }, wounds: { value, max } });
check('pool sums current and max wounds', poolOf([body(4), body(10, 12)]), { value: 14, max: 22 });

const noRoll = async () => { throw new Error('no roll expected'); };
let r = await applyMobHit([body(3), body(10), body(10)], 99, [], noRoll);
check('one hit kills at most one body, excess lost', [r.killed, r.members.length, r.members[0].wounds.value], [1, 2, 10]);

r = await applyMobHit([body(10), body(10)], 4, [], noRoll);
check('a non-lethal hit wounds only the front body', r.members.map((m) => m.wounds.value), [6, 10]);

r = await applyMobHit([body(3), body(3), body(3), body(3), body(20)], 5, parseSpecials('Blast:3;'), noRoll);
check('Blast 3 kills up to three front bodies', [r.killed, r.members.length, r.label], [3, 2, 'Blast 3']);

r = await applyMobHit([body(3), body(3), body(3), body(3), body(3), body(3)], 5, parseSpecials('Spray:0;'), async () => 4);
check('Spray touches 1d5 bodies', [r.killed, r.label], [4, 'Spray 1d5 = 4']);

r = await applyMobHit([body(3), body(3)], 5, parseSpecials('Flame:0;'), async () => 5);
check('spread is capped by the living count', r.killed, 2);

const member = { token: { _id: 'x', name: 'Trooper', x: 0, y: 0, delta: { system: { wounds: { value: 9 } }, items: [] } }, wounds: { value: 4, max: 9 } };
const back = restoreToken(member, 300, 200);
check('snapshot round-trip keeps the wounds and drops the id', [back.delta.system.wounds.value, back._id, back.x, back.y, back.name], [4, undefined, 300, 200, 'Trooper']);
check('restoring does not mutate the snapshot', member.token.delta.system.wounds.value, 9);

const cells = freeCells({ x: 5, y: 5, w: 3, h: 3 }, 3, [[4, 4]]);
check('break places bodies in free squares around the mob', [cells.length, cells.some(([x, y]) => x >= 5 && x < 8 && y >= 5 && y < 8), cells.some(([x, y]) => x === 4 && y === 4)], [3, false, false]);

check('the size table is the single source for hit modifiers', MOB.sizes.map((s) => s.hitModifier), [20, 10, 0]);

check('pluralisation', ['Stormtrooper', 'Cultist', 'Mutie', 'Mercenary', 'Boss', 'Guardsman', 'Militia', 'Thrush', 'Staff', 'Heretic (Minor)', 'Tech Priest'].map(pluralize),
    ['Stormtroopers', 'Cultists', 'Muties', 'Mercenaries', 'Bosses', 'Guardsmen', 'Militia', 'Thrushes', 'Staff', 'Heretics', 'Tech Priests']);
check('the name is "<noun> of <plural>"', collectiveName('Militia', 3, () => 0), 'Knot of Militia');
check('small groups draw from the small list', Array.from({ length: 20 }, (_, i) => nounPool(2 + (i % 3))).every((p) => p === SMALL_NOUNS), true);
check('big groups draw from the big list', [nounPool(10), nounPool(40)].every((p) => p === BIG_NOUNS), true);
check('mid-size groups may draw any noun', nounPool(6), COLLECTIVE_NOUNS);
check('every generated name uses a noun from its band', Array.from({ length: 50 }, () => collectiveName('Cultist', 12).split(' ')[0]).every((n) => BIG_NOUNS.includes(n)), true);
// Best weapon, per-member soak, snapshot ammo write-back.
const w = (id, avg, pen = 0, extra = {}) => ({ id, name: id, isMelee: false, isRanged: true, maxRange: 30, hasAmmo: true, avgDamage: avg, pen, ...extra });
check('the highest average damage wins', chooseWeapon([w('las', 7), w('stubber', 9.5), w('pistol', 5)], 10).weapon.id, 'stubber');
check('penetration breaks a damage tie', chooseWeapon([w('a', 9, 0), w('b', 9, 4)], 10).weapon.id, 'b');
check('an empty gun is not chosen over a loaded one', chooseWeapon([w('big', 20, 0, { hasAmmo: false }), w('small', 5)], 10).weapon.id, 'small');
check('the best melee weapon is used when adjacent', chooseWeapon([w('las', 7), w('axe', 8, 0, { isMelee: true, isRanged: false }), w('knife', 3, 0, { isMelee: true, isRanged: false })], 1).weapon.id, 'axe');
check('a per-volley override wins when the member has it and can use it', chooseWeapon([w('las', 7), w('stubber', 9.5)], 10, 'auto', 'las').weapon.id, 'las');
check('an override the member lacks falls back to the best weapon', chooseWeapon([w('las', 7), w('stubber', 9.5)], 10, 'auto', 'plasma').weapon.id, 'stubber');
check('an override that is out of range falls back to auto', chooseWeapon([w('las', 7, 0, { maxRange: 5 }), w('rifle', 6, 0, { maxRange: 100 })], 40, 'auto', 'las').weapon.id, 'rifle');

check('soak uses armour less penetration plus toughness bonus', [soakedDamage(20, 2, 6, 3), soakedDamage(20, 9, 6, 3), soakedDamage(5, 0, 6, 3), soakedDamage(20, 0, 6, 3, true)], [13, 17, 0, 17]);
const armoured = { token: {}, wounds: { value: 10, max: 10 }, armour: 8, tb: 3 };
const bare = { token: {}, wounds: { value: 10, max: 10 }, armour: 0, tb: 3 };
const soak = (m) => soakedDamage(14, 0, m.armour, m.tb);
let hitR = await applyMobHit([armoured, bare, { ...bare }], soak, [], noRoll);
check('the front body soaks with its own armour', hitR.members.map((m) => m.wounds.value), [7, 10, 10]);
hitR = await applyMobHit([armoured, bare, { ...bare }], soak, parseSpecials('Blast:3;'), noRoll);
check('a blast soaks member by member with each own armour', [hitR.members.map((m) => m.wounds.value), hitR.killed], [[7], 2]);

const crew = { t1: [w('lasgun', 7)], t2: [w('lasgun', 7)], g1: [w('stubber', 12)] };
const mixed = await assignTargets(['t1', 't2', 'g1'], ['T'], async (m, t) => ({ ok: true, distance: 10, weapon: chooseWeapon(crew[m], 10).weapon }), 'focus');
check('a mixed mob fires each member its own weapon', mixed.map((o) => o.weapon.id), ['lasgun', 'lasgun', 'stubber']);

const snap = { token: { delta: { items: [{ _id: 'w1', system: { clip: { value: 30 } } }] } }, wounds: { value: 5, max: 5 } };
writeBackItem(snap, { _id: 'w1', system: { clip: { value: 28 } } });
writeBackItem(snap, { _id: 'w2', system: { clip: { value: 3 } } });
check('ammo write-back updates a known item and adds a missing one', snap.token.delta.items.map((i) => i.system.clip.value), [28, 3]);
const fresh = { token: {}, wounds: { value: 1, max: 1 } };
writeBackItem(fresh, { _id: 'x', system: { clip: { value: 9 } } });
check('write-back creates the delta when the member had none', fresh.token.delta.items.length, 1);

done();
