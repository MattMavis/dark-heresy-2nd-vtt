// Mob tokens: size bands, wound pool, damage rules, snapshot round-trip. Collective names.
import { check, done } from './harness.mjs';
import { MOB, applyMobHit, freeCells, parseSpecials, poolOf, restoreToken, shouldBreak, sizeForCount } from '../src/module/rules/mob.mjs';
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
done();
