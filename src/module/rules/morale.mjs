// Pure morale rules for NPC groups and mobs; no Foundry globals so it can be unit-tested in node.

export const MORALE = {
    defaultLossPercent: 25,
    defaultTroopCrit: 5,
    leaderDeathModifier: -10,
    stepModifier: -10,
    rallyModifier: -10,
    fearBonus: 10,
    routedAtDof: 3,
};

/** Pinning test modifier for each suppressing action. */
export const SUPPRESSION_MODIFIER = {
    'Suppressing Fire - Semi': -10,
    'Suppressing Fire - Full': -20,
    Overwatch: 0,
};

const RANK = { master: 2, elite: 1 };
const STATUS_RANK = { none: 0, pinned: 1, routed: 2 };

/**
 * The leader of `members` [{leader, dead, type}]: the promoted one (even when dead), else the best living
 * Master/Elite. Returns {index, alive} or null.
 */
export function leaderOf(members) {
    const promoted = members.findIndex((m) => m.leader);
    if (promoted >= 0) return { index: promoted, alive: !members[promoted].dead };
    let best = -1;
    members.forEach((m, i) => {
        if (m.dead || !RANK[m.type]) return;
        if (best < 0 || RANK[m.type] > RANK[members[best].type]) best = i;
    });
    return best >= 0 ? { index: best, alive: true } : null;
}

/** Morale owed after losses: whole `threshold` percent steps of the round-start bodies lost, or the leader dying. */
export function moraleDue({ start, living, leaderDied = false, threshold = MORALE.defaultLossPercent }) {
    const lostPct = start > 0 ? ((start - living) / start) * 100 : 0;
    const steps = threshold > 0 ? Math.floor(lostPct / threshold) : 0;
    const due = steps >= 1 || leaderDied;
    const modifier = Math.max(0, steps - 1) * MORALE.stepModifier + (leaderDied ? MORALE.leaderDeathModifier : 0);
    return { due, lostPct: Math.round(lostPct), steps, modifier };
}

export const mergeOwed = (a, b) => (a ? { ...b, modifier: Math.min(a.modifier, b.modifier), leaderDied: !!(a.leaderDied || b.leaderDied) } : b);

/** Test target: the leader's Command plus 10 per Fear rating, else the best Willpower among the living. */
export function moraleTarget({ leader = null, willpowers = [] }) {
    if (leader) {
        const fear = (leader.fear ?? 0) * MORALE.fearBonus;
        return { base: leader.command + fear, source: `leader Command ${leader.command}${fear ? ` + Fear ${leader.fear} x ${MORALE.fearBonus}` : ''}` };
    }
    const wp = Math.max(0, ...willpowers);
    return { base: wp, source: `best Willpower ${wp}` };
}

export const moraleOutcome = (success, dof) => (success ? 'pass' : dof >= MORALE.routedAtDof ? 'routed' : 'pinned');

export const escalate = (current, next) => (STATUS_RANK[next] > STATUS_RANK[current] ? next : current);

export const statusOf = (statuses) => (statuses.has('routed') ? 'routed' : statuses.has('pinned') ? 'pinned' : 'none');

/** Troop critical rule: null when it does not apply, else whether the Troop is slain and the line to show. */
export function troopCrit({ actorType, npcType, isMob, critical, threshold }) {
    if (!threshold || isMob || !['npc', 'xenos'].includes(actorType) || npcType !== 'troop' || !(critical > 0)) return null;
    return critical >= threshold
        ? { slain: true, text: `Troop slain: critical ${critical} >= ${threshold}` }
        : { slain: false, text: `Troop survives (critical ${critical} < ${threshold})` };
}

export const halfAttackers = (n) => Math.max(1, Math.floor(n / 2));
