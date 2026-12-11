// Group NPC initiative: one roll per NPC actor, shared by its tokens. Foundry is stubbed; `super`
// is observed through a Combat base class that records the ids it was handed.
import { check, done } from './harness.mjs';

const calls = [];
let setting = true;
let rolls = 0;
const messages = [];
globalThis.Combat = class { async rollInitiative(ids) { calls.push([].concat(ids)); return this; } };
globalThis.foundry = { utils: { mergeObject: (a, b) => ({ ...a, ...b }) } };
globalThis.ChatMessage = { getSpeaker: () => ({}), implementation: { create: async (m) => messages.push(...m) } };
globalThis.game = { system: { id: 'dh' }, settings: { settings: new Map([['core.rollMode', {}]]), get: (ns, key) => (key === 'groupNpcInitiative' ? setting : 'publicroll') } };
const { DarkHeresyCombat } = await import('../src/module/documents/combat.mjs');

const mk = (id, actorId, { type = 'npc', player = false, initiative = null } = {}) => ({
    id, actorId, name: 'n', initiative, hasPlayerOwner: player, isOwner: true, actor: { type },
    getInitiativeRoll: () => ({ evaluate: async () => {}, total: 10 + ++rolls, toMessage: async () => ({}) }),
});
const make = (items) => {
    const c = new DarkHeresyCombat();
    c.combatants = Object.assign(new Map(items.map((x) => [x.id, x])), { find: (f) => items.find(f) });
    c.updateEmbeddedDocuments = async (kind, u) => {
        if (kind === 'CombatantGroup') { for (const x of u) { groupInit.set(x._id, x.initiative); groupKeys.push(...Object.keys(x)); } return; }
        for (const x of u) c.combatants.get(x._id).initiative = x.initiative;
    };
    return c;
};
const groupInit = new Map();
const groupKeys = [];
const reset = () => { calls.length = 0; messages.length = 0; rolls = 0; setting = true; groupInit.clear(); groupKeys.length = 0; };

reset();
let list = [mk('a', 'g'), mk('b', 'g'), mk('c', 'h')];
await make(list).rollInitiative(['a', 'b', 'c']);
check('tokens of one actor share a roll, other actors roll separately', list.map((c) => c.initiative), [11, 11, 12]);
check('one chat message per group', messages.length, 2);

reset();
list = [mk('a', 'g', { initiative: 7 }), mk('b', 'g')];
await make(list).rollInitiative(['b']);
check('a late token reuses the group value without rolling', [list[1].initiative, rolls, messages.length], [7, 0, 0]);

reset();
list = [mk('p', 'x', { type: 'acolyte', player: true }), mk('q', 'x', { type: 'acolyte', player: true }), mk('a', 'g')];
await make(list).rollInitiative(['p', 'q', 'a']);
check('players go to super untouched', [calls, list[2].initiative], [[['p', 'q']], 11]);

reset();
{
    const g = { id: 'G1', members: new Set() };
    list = [mk('a', 'g'), mk('b', 'h')];
    list.forEach((c) => { c.group = g; g.members.add(c); });
    await make(list).rollInitiative(['a']);
    check('rolling initiative leaves the group name alone', [...new Set(groupKeys)].sort(), ['_id', 'initiative']);
    check('a manual group of different actors shares one roll and stores it on the group', [list.map((c) => c.initiative), groupInit.get('G1'), messages.length], [[11, 11], 11, 1]);
}

reset(); setting = false;
list = [mk('a', 'g'), mk('b', 'g')];
await make(list).rollInitiative(['a', 'b']);
check('setting off passes everything to super', [calls, rolls], [[['a', 'b']], 0]);

done();
