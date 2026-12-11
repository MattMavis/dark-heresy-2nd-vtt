// NPC combat groups: planning, turn entries, per-member turn automation, target assignment.
import { check, done } from './harness.mjs';
import { aggregateFireLines } from '../src/module/rules/fire-lines.mjs';
import { assignTargets, chooseWeapon, isEnemy, planGroups, turnEntries } from '../src/module/rules/npc-groups.mjs';

const npc = (id, actorId, extra = {}) => ({ id, actorId, hasPlayerOwner: false, actor: { type: 'npc' }, groupId: null, ...extra });
const pc = (id) => ({ id, actorId: 'pc' + id, hasPlayerOwner: true, actor: { type: 'acolyte' }, groupId: null });

let plan = planGroups([npc('a', 'x'), npc('b', 'x'), npc('c', 'y')], []);
check('two NPCs of one actor form a group, a unique NPC stays alone', [plan.create.map((p) => p.ids), plan.assign.size], [[['a', 'b']], 0]);

plan = planGroups([npc('a', 'x'), pc('p'), pc('q')], []);
check('players and a lone NPC are never grouped', [plan.create.length, plan.assign.size], [0, 0]);

plan = planGroups([npc('a', 'x', { groupId: 'G' }), npc('b', 'x')], [{ id: 'G', auto: 'x' }]);
check('a late member joins the existing group', [plan.assign.get('b'), plan.dissolve], ['G', []]);

plan = planGroups([npc('a', 'x', { groupId: 'G' })], [{ id: 'G', auto: 'x' }]);
check('a group below two members dissolves', [plan.dissolve, plan.assign.get('a')], [['G'], null]);

plan = planGroups([npc('a', 'x', { groupId: 'G' }), npc('b', 'x', { groupId: 'G', override: 'none' }), npc('c', 'x', { groupId: 'G' })], [{ id: 'G', auto: 'x' }]);
check('remove-from-group sticks against auto-grouping', [plan.assign.get('b'), plan.dissolve], [null, []]);

plan = planGroups([npc('a', 'x', { groupId: 'G' }), npc('b', 'x', { groupId: 'G' }), npc('k', 'z', { override: 'G' })], [{ id: 'G', auto: 'x' }]);
check('a different actor merged by hand joins the group', plan.assign.get('k'), 'G');

plan = planGroups([npc('a', 'x', { groupId: 'G' }), npc('b', 'x', { groupId: 'G' }), npc('c', 'x', { groupId: 'G', override: 'H' }), npc('h', 'w', { groupId: 'H', override: 'H' })], [{ id: 'G', auto: 'x' }, { id: 'H', auto: null }]);
check('a manual move out of an auto group dissolves nothing while two remain', plan.assign.get('c'), 'H');

const m = (id, gid, isDefeated = false) => ({ id, isDefeated, group: gid ? { id: gid } : undefined });
let turns = turnEntries([m('a', 'G'), m('b', 'G'), m('c'), m('d', 'G')]);
check('turns hold one entry per group plus ungrouped combatants', turns.map((t) => t.id), ['a', 'c']);

turns = turnEntries([m('a', 'G', true), m('b', 'G'), m('c')]);
check('the representative is the first non-defeated member', turns.map((t) => t.id), ['b', 'c']);

turns = turnEntries([m('a', 'G', true), m('b', 'G', true)]);
check('an all-defeated group keeps one defeated entry for the turn skipper', [turns.length, turns[0].isDefeated], [1, true]);

// Per-turn automation is keyed on turnCombatants; run the real method against stubbed settings.
globalThis.Combat = class {};
globalThis.foundry = { utils: { mergeObject: (a, b) => ({ ...a, ...b }) } };
globalThis.game = { system: { id: 'dh' }, settings: { get: () => true } };
const { DarkHeresyCombat } = await import('../src/module/documents/combat.mjs');
const combat = new DarkHeresyCombat();
const ma = { id: 'a', isDefeated: false }; const mb = { id: 'b', isDefeated: true }; const mc = { id: 'c', isDefeated: false };
const grp = { members: new Set([ma, mb, mc]) };
ma.group = mb.group = mc.group = grp;
combat.turns = [ma];
check('a group turn processes every living member, not just the representative', combat.turnCombatants(0).map((x) => x.id), ['a', 'c']);
const solo = { id: 's', isDefeated: false };
combat.turns = [solo];
check('an ungrouped turn processes just that combatant', combat.turnCombatants(0).map((x) => x.id), ['s']);

combat.turns = [{ id: 'g1', group: grp, isDefeated: false }, { id: 'u', isDefeated: false }];
combat.turn = 0;
combat.settings = { skipDefeated: false };
combat.round = 1;
let updated;
combat.update = async (d) => { updated = d; };
combat.getTimeDelta = () => 0;
globalThis.Hooks = { callAll: () => {} };
await combat.nextTurn();
check('next turn advances to the following entry', updated, { round: 1, turn: 1 });
await combat.nextTurn();
combat.turn = 1;
await combat.nextTurn();
check('past the last entry the round advances to turn 0', updated, { round: 2, turn: 0 });

combat.turns = [{ id: 'dead', group: grp, isDefeated: true }, { id: 'u', isDefeated: false }];
combat.turn = 1;
combat.round = 1;
await combat.nextRound();
check('an all-defeated group is skipped at round start', updated, { round: 2, turn: 1 });

// Weapons and target assignment (geometry mocked).
const lasgun = { id: 'las', isMelee: false, isRanged: true, maxRange: 30, hasAmmo: true };
const sword = { id: 'sword', isMelee: true, isRanged: false, maxRange: 0, hasAmmo: true, reach: 0 };
check('an adjacent target gets the melee weapon', chooseWeapon([lasgun, sword], 1).weapon.id, 'sword');
check('a distant target gets the ranged weapon', chooseWeapon([lasgun, sword], 25).weapon.id, 'las');
check('beyond 3x range nothing can fire', chooseWeapon([lasgun], 91).reason, 'out of range');
check('the Extreme band, 3x range, is still in reach', chooseWeapon([lasgun], 90).weapon.id, 'las');
check('an empty ranged weapon is reported', chooseWeapon([{ ...lasgun, hasAmmo: false }], 10).reason, 'out of ammunition');

const geometry = {
    'm1:T1': { ok: true, distance: 5 }, 'm1:T2': { ok: true, distance: 9 },
    'm2:T1': { ok: true, distance: 5 }, 'm2:T2': { ok: true, distance: 9 },
    'm3:T1': { ok: true, distance: 5 }, 'm3:T2': { ok: true, distance: 9 },
    'm4:T1': { ok: false, reason: 'no line of sight' }, 'm4:T2': { ok: true, distance: 40 },
};
const probe = async (mem, t) => geometry[`${mem}:${t}`] ?? { ok: false, reason: 'out of range' };
const out = await assignTargets(['m1', 'm2', 'm3'], ['T1', 'T2'], probe, 'split');
check('split fire spreads by fewest attackers, ties to the nearest', out.map((o) => o.target), ['T1', 'T2', 'T1']);

const focus = await assignTargets(['m1', 'm4'], ['T1'], probe, 'focus');
check('focus fire sends everyone at the one target, and a blocked member is skipped for line of sight', [focus.map((o) => o.target), focus[1].reason, focus[0].reason], [['T1', 'T1'], 'no line of sight', undefined]);

const far = await assignTargets(['m4'], ['T1', 'T2'], probe, 'split');
check('split fire routes a blocked member to the target it can reach', far[0].target, 'T2');

const none = await assignTargets(['m4'], ['T1'], probe, 'split');
check('with only a blocked target the member skips', none[0].reason, 'no line of sight');

// The group modifier is a roll modifier labelled "Group attack".
globalThis.foundry.applications = { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (B) => B } };
globalThis.game.dh = { log() {}, error() {} };
const { WeaponRollData } = await import('../src/module/rolls/roll-data.mjs');
const rd = new WeaponRollData();
rd.modifiers['group-attack'] = -10;
check('the group modifier is labelled and counted among the roll modifiers', [rd.activeModifiers, rd.modifiersToRollData().formula.includes('@group-attack')], [{ 'Group attack': -10 }, true]);
check('isEnemy: a friendly group targets hostiles only, a hostile group targets the players\' side',
    [isEnemy(1, { disposition: -1 }), isEnemy(1, { disposition: 1 }), isEnemy(1, { disposition: -1, hasPlayerOwner: true }), isEnemy(-1, { disposition: 1 }), isEnemy(-1, { disposition: -1 }), isEnemy(-1, { disposition: 0, hasPlayerOwner: true })],
    [true, false, false, true, false, true]);

check('aggregateFireLines: one arrow per shooter-target pair with a count',
    aggregateFireLines([{ from: 'm', to: 'a' }, { from: 'm', to: 'a' }, { from: 'm', to: 'b' }, { from: 'x', to: 'a' }]),
    [{ from: 'm', to: 'a', count: 2 }, { from: 'm', to: 'b', count: 1 }, { from: 'x', to: 'a', count: 1 }]);

done();
