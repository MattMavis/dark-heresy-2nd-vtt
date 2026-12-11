// Pure logic for NPC combat groups; no Foundry globals so it can be unit-tested in node.

export const MELEE_REACH = 1.5;
export const MAX_RANGE_FACTOR = 3;

export const isGroupable = (c) => !c.hasPlayerOwner && c.actor?.type === 'npc';

/**
 * Plan group changes. `cs` are combatants {id, actorId, hasPlayerOwner, actor, groupId, override}
 * where override is 'none', a group id, or undefined; `groups` are {id, auto} (auto = actorId or null).
 * Returns {create: [{auto, ids}], assign: Map(combatantId -> groupId|null), dissolve: [groupId]}.
 */
export function planGroups(cs, groups) {
    const live = new Set(groups.map((g) => g.id));
    const target = new Map();
    for (const c of cs) {
        const manual = c.override && c.override !== 'none' && live.has(c.override) ? c.override : null;
        if (manual) target.set(c.id, manual);
        else if (c.override === 'none' || !isGroupable(c)) target.set(c.id, null);
        else target.set(c.id, undefined);
    }
    const buckets = new Map();
    for (const c of cs) if (target.get(c.id) === undefined) buckets.set(c.actorId, [...(buckets.get(c.actorId) ?? []), c]);
    const create = [];
    for (const [actorId, list] of buckets) {
        const existing = groups.find((g) => g.auto === actorId);
        if (list.length < 2 && !(existing && list.length)) {
            for (const c of list) target.set(c.id, null);
        } else if (existing) {
            for (const c of list) target.set(c.id, existing.id);
        } else {
            create.push({ auto: actorId, ids: list.map((c) => c.id) });
            for (const c of list) target.set(c.id, 'pending');
        }
    }
    const counts = new Map();
    for (const v of target.values()) if (v && v !== 'pending') counts.set(v, (counts.get(v) ?? 0) + 1);
    const dissolve = [];
    for (const g of groups) {
        if ((counts.get(g.id) ?? 0) >= 2) continue;
        dissolve.push(g.id);
        for (const [id, v] of target) if (v === g.id) target.set(id, null);
    }
    const assign = new Map();
    for (const c of cs) {
        const v = target.get(c.id);
        if (v === 'pending') continue;
        if ((v ?? null) !== (c.groupId ?? null)) assign.set(c.id, v ?? null);
    }
    return { create, assign, dissolve };
}

/** One representative per group (first non-defeated member, else the first), ungrouped combatants as they are. */
export function turnEntries(sorted) {
    const reps = new Map();
    for (const c of sorted) {
        if (!c.group) continue;
        const cur = reps.get(c.group.id);
        if (!cur || (cur.isDefeated && !c.isDefeated)) reps.set(c.group.id, c);
    }
    return sorted.filter((c) => !c.group || reps.get(c.group.id) === c);
}

const best = (list) => [...list].sort((a, b) => (b.avgDamage ?? 0) - (a.avgDamage ?? 0) || (b.pen ?? 0) - (a.pen ?? 0))[0];

/**
 * Choose the weapon for a member: the highest average damage (penetration breaks ties) among usable ones.
 * weapons: [{id, name, isMelee, isRanged, maxRange, hasAmmo, reach, avgDamage, pen}]. `override` names a weapon
 * to use when this member has it and it is usable.
 */
export function chooseWeapon(weapons, distance, preference = 'auto', override = null) {
    const melee = weapons.filter((w) => w.isMelee);
    const ranged = weapons.filter((w) => w.isRanged);
    if (!melee.length && !ranged.length) return { reason: 'no equipped weapon' };
    const inReach = melee.filter((w) => distance <= Math.max(MELEE_REACH, w.reach ?? 0));
    const inRange = ranged.filter((w) => distance <= w.maxRange * MAX_RANGE_FACTOR);
    const loaded = inRange.filter((w) => w.hasAmmo);
    const forced = override && [...inReach, ...loaded].find((w) => w.name === override);
    if (forced) return { weapon: forced };
    const wantMelee = preference === 'melee' || (preference === 'auto' && inReach.length);
    if (wantMelee && inReach.length) return { weapon: best(inReach) };
    if (preference !== 'melee') {
        if (loaded.length) return { weapon: best(loaded) };
        if (inRange.length) return { reason: 'out of ammunition' };
    }
    if (inReach.length) return { weapon: best(inReach) };
    return { reason: ranged.length || melee.length ? 'out of range' : 'no equipped weapon' };
}

/**
 * Assign targets. `check(member, target)` resolves to {ok, distance, weapon} or {ok: false, reason}.
 * Focus: everyone on targets[0]. Split: fewest attackers so far, ties to the nearest.
 */
/** Hostile (or secret) attackers shoot the players' side; friendly or neutral attackers shoot hostile non-player tokens. */
export function isEnemy(attackerDisposition, target) {
    const players = target.hasPlayerOwner || target.disposition === 1;
    return attackerDisposition === 1 || attackerDisposition === 0
        ? !players && (target.disposition === -1 || target.disposition === -2)
        : players;
}

export async function assignTargets(members, targets, check, mode) {
    const load = new Map(targets.map((t) => [t, 0]));
    const out = [];
    for (const member of members) {
        if (!targets.length) { out.push({ member, reason: 'no target' }); continue; }
        const pool = mode === 'focus' ? [targets[0]] : targets;
        const results = [];
        for (const target of pool) results.push({ target, ...(await check(member, target)) });
        const ok = results.filter((r) => r.ok);
        if (!ok.length) {
            const r = results.find((x) => x.reason === 'no line of sight') ?? results[0];
            out.push({ member, target: r.target, reason: r.reason });
            continue;
        }
        ok.sort((a, b) => load.get(a.target) - load.get(b.target) || a.distance - b.distance);
        const pick = ok[0];
        load.set(pick.target, load.get(pick.target) + 1);
        out.push({ member, target: pick.target, weapon: pick.weapon, distance: pick.distance });
    }
    return out;
}
