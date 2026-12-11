import { SUPPRESSION_MODIFIER, escalate, leaderOf, mergeOwed, moraleDue, moraleOutcome, moraleTarget, statusOf } from './morale.mjs';
import { mobFlag, mobTokenOf, memberActor, saveMembers } from './mob-token.mjs';
import { getDegree, roll1d100 } from '../rolls/roll-helpers.mjs';

const sys = () => game.system.id;
const setting = (k) => game.settings.get(sys(), k);
const esc = (s) => foundry.utils.escapeHTML(String(s));
const groupsOn = () => !!setting('groupNpcInitiative');
export const moraleOn = () => !!setting('moraleEnabled');
const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);

const memberType = (m) => game.actors.get(m.token.actorId)?.system?.type ?? m.token.delta?.system?.type;
export const mobLeaderIndex = (members) => leaderOf(members.map((m) => ({ leader: !!m.leader, type: memberType(m) })))?.index ?? -1;

/** What the morale rules need to know about a group or mob: members, living count, status. */
export function subjectOf({ combat, group = null, token = null, mobMembers = null }) {
    if (token) {
        const flag = mobFlag(token);
        const members = mobMembers ?? flag.members;
        const scene = token.parent;
        const rows = members.map((m) => ({
            id: m.token._id, name: m.token.name, leader: !!m.leader, dead: false, type: memberType(m),
            get actor() { return memberActor(m, scene); },
        }));
        return {
            kind: 'mob', key: combat?.combatants.find((c) => c.tokenId === token.id)?.id, name: flag.name, token, list: rows, living: rows.length,
            actors: () => [token.actor].filter(Boolean),
        };
    }
    const list = [...group.members].map((c) => ({
        id: c.tokenId, name: c.name, leader: !!c.flags?.[sys()]?.leader, dead: c.isDefeated, type: c.actor?.system?.type, actor: c.actor, combatant: c,
    }));
    return {
        kind: 'group', key: group.id, name: group.name, group, list, living: list.filter((m) => !m.dead).length,
        actors: () => list.filter((m) => !m.dead).map((m) => m.actor).filter(Boolean),
    };
}

export function status(subject) {
    const all = new Set();
    for (const a of subject.actors()) for (const s of a.statuses) all.add(s);
    return statusOf(all);
}

export async function setStatus(actors, value) {
    for (const actor of actors) {
        for (const id of ['pinned', 'routed']) {
            if (actor.statuses.has(id) !== (id === value)) await actor.toggleStatusEffect(id, { active: id === value });
        }
    }
}

export function leadership(subject) {
    const lead = leaderOf(subject.list);
    if (!lead?.alive) return null;
    const m = subject.list[lead.index];
    const actor = m.actor;
    if (!actor) return null;
    const ratings = actor.items.filter((i) => i.type === 'trait' && /^fear\b/i.test(i.name)).map((i) => Math.max(1, Number(i.system?.level) || 0));
    return { id: m.id, name: m.name, command: actor.skills?.command?.current ?? 0, fear: Math.max(0, ...ratings) };
}

const statesOf = (combat) => combat.flags?.[sys()]?.morale ?? {};
const stateOf = (combat, key) => statesOf(combat)[key] ?? null;
const putState = (combat, patch) => combat.update({ [`flags.${sys()}.morale`]: patch });

const leaderSnapshot = (subject) => {
    const lead = leaderOf(subject.list);
    return lead ? subject.list[lead.index].id : null;
};

const snapshot = (subject) => ({ start: subject.living, leaderId: leaderSnapshot(subject), leaderDied: false });

export async function post(subject, html, rolls = []) {
    await ChatMessage.implementation.create({ content: `<div class="dh-morale">${html}</div>`, rolls, speaker: { alias: subject.name } });
}

async function runTest(subject, { label, modifier = 0, notes = [], pinOnly = false }) {
    const lead = leadership(subject);
    const wps = subject.list.filter((m) => !m.dead).map((m) => (m.actor ?? subject.token?.actor)?.characteristics?.willpower?.total ?? 0);
    const { base, source } = moraleTarget({ leader: lead, willpowers: wps });
    const target = base + modifier;
    const roll = await roll1d100();
    const n = roll.total;
    const success = n === 1 || (n <= target && n !== 100);
    const dos = success ? 1 + getDegree(target, n) : 0;
    const dof = success ? 0 : 1 + getDegree(n, target);
    const outcome = pinOnly ? (success ? 'pass' : 'pinned') : moraleOutcome(success, dof);
    const result = { pass: 'Holds firm', pinned: 'Pinned', routed: 'Routed: flees on its turns' }[outcome];
    await post(subject, `<h3>${esc(subject.name)}: ${esc(label)}</h3>`
        + `<p>Target ${base} (${esc(source)})${notes.map((x) => `<br>${esc(x)}`).join('')}${modifier ? `<br>Modifier ${signed(modifier)}` : ''} = <strong>${target}</strong></p>`
        + `<p>Rolled <strong>${n}</strong>: ${success ? `success, ${dos} DoS` : `failure, ${dof} DoF`}</p><p><strong>${result}</strong></p>`, [roll]);
    return { outcome, success };
}

async function apply(subject, outcome) {
    const next = escalate(status(subject), outcome);
    await setStatus(subject.actors(), next);
}

/** Record a loss of bodies for a group or mob; a test falls due at 25% lost in a round or the leader dying. */
export async function noteLoss(combat, subject, { leaderKilled = false } = {}) {
    if (!moraleOn() || !subject.key) return;
    const st = stateOf(combat, subject.key) ?? { start: subject.living + 1, leaderId: leaderSnapshot(subject), leaderDied: false };
    const here = subject.list.find((m) => m.id === st.leaderId);
    const leaderDied = !!(st.leaderDied || leaderKilled || (st.leaderId && (!here || here.dead)));
    const r = moraleDue({ start: st.start, living: subject.living, leaderDied, threshold: setting('moraleLossPercent') });
    const patch = { ...st, leaderDied };
    if (r.due) patch.owed = mergeOwed(st.owed, { modifier: r.modifier, leaderDied, lostPct: r.lostPct });
    await putState(combat, { [subject.key]: patch });
}

export async function ensureState(combat, subject) {
    if (moraleOn() && subject.key && !stateOf(combat, subject.key)) await putState(combat, { [subject.key]: snapshot(subject) });
}

export const subjectsOf = (combat) => [
    ...(groupsOn() ? combat.groups.filter((g) => g.members.size).map((group) => subjectOf({ combat, group })) : []),
    ...combat.combatants.filter((c) => c.token && mobFlag(c.token)).map((c) => subjectOf({ combat, token: c.token })),
];

async function snapshotRound(combat) {
    const patch = {};
    for (const s of subjectsOf(combat)) if (s.key) patch[s.key] = { ...snapshot(s), owed: stateOf(combat, s.key)?.owed ?? null };
    if (Object.keys(patch).length) await putState(combat, patch);
}

async function turnStart(combat) {
    const rep = combat.started ? combat.turns?.[combat.turn] : null;
    if (!rep) return;
    const token = rep.token && mobFlag(rep.token) ? rep.token : null;
    if (!token && !(groupsOn() && rep.group)) return;
    const subject = subjectOf({ combat, group: token ? null : rep.group, token });
    const owed = stateOf(combat, subject.key)?.owed;
    const current = status(subject);
    if (owed) await putState(combat, { [subject.key]: { owed: null } });
    if (current === 'routed') return post(subject, `<h3>${esc(subject.name)}</h3><p><strong>Routed:</strong> flees instead of fighting.</p>`);
    if (owed) {
        const { lostPct, leaderDied, modifier } = owed;
        const notes = [`${lostPct}% of its bodies lost`, ...(leaderDied ? ['leader died'] : [])];
        const { outcome } = await runTest(subject, { label: 'Morale test', modifier, notes });
        return apply(subject, outcome);
    }
    if (current === 'pinned') {
        const { success } = await runTest(subject, { label: 'Shaking off Pinned' });
        if (success) await setStatus(subject.actors(), 'none');
    }
}

export async function rally(subject) {
    const { success } = await runTest(subject, { label: 'Rally', modifier: -10 });
    if (success) await setStatus(subject.actors(), 'none');
}

/** A suppressing-fire Pinning test against a mob: failure pins it, whatever the degrees. */
export async function suppressMob(token, action) {
    const modifier = SUPPRESSION_MODIFIER[action];
    if (modifier === undefined || !moraleOn() || !mobFlag(token)) return;
    const combat = game.combats.find((c) => c.combatants.some((x) => x.tokenId === token.id));
    const subject = subjectOf({ combat, token });
    if (status(subject) !== 'none') return;
    const { outcome } = await runTest(subject, { label: `Pinning test (${action})`, modifier, pinOnly: true });
    await apply(subject, outcome);
}

/** Called after an attack resolves: a suppressing attack on a mob token makes the mob test, hit or miss. */
export async function suppressOnAttack(rollData) {
    const token = mobTokenOf(rollData.targetActor);
    if (!token || SUPPRESSION_MODIFIER[rollData.action] === undefined) return;
    if (game.user.isGM) return suppressMob(token, rollData.action);
    (await import('../sockets.mjs')).requestMobSuppression(token.uuid, rollData.action);
}

export async function promoteGroupLeader(combat, combatant) {
    const was = !!combatant.flags?.[sys()]?.leader;
    await combat.updateEmbeddedDocuments('Combatant', [...combatant.group.members].map((m) => ({ _id: m.id, [`flags.${sys()}.leader`]: m.id === combatant.id && !was })));
}

export function promoteMobLeader(token, index) {
    return saveMembers(token, mobFlag(token).members.map((m, i) => ({ ...m, leader: i === index })));
}

export async function moveState(combat, from, to, leaderId = undefined) {
    const st = stateOf(combat, from);
    if (!st) return;
    await combat.update({ [`flags.${sys()}.morale`]: { [to]: leaderId === undefined ? st : { ...st, leaderId }, [`-=${from}`]: null } });
}

let queue = Promise.resolve();

export function registerMoraleHooks() {
    Hooks.on('updateCombat', (combat, changes) => {
        if (!game.user.isActiveGM || !moraleOn() || !combat.started || !('round' in changes || 'turn' in changes)) return;
        queue = queue.then(async () => {
            if ('round' in changes) await snapshotRound(combat);
            await turnStart(combat);
        }).catch((err) => game.dh.error('Morale turn start failed', err));
    });
    Hooks.on('updateCombatant', (c, changes) => {
        if (!game.user.isActiveGM || !moraleOn() || !('defeated' in changes) || !c.group || !groupsOn()) return;
        queue = queue.then(() => noteLoss(c.parent, subjectOf({ combat: c.parent, group: c.group }))).catch((err) => game.dh.error('Morale loss failed', err));
    });
}
