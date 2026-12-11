import { collectiveName } from './group-names.mjs';
import { moveState, mobLeaderIndex, ensureState, noteLoss, setStatus, status, subjectOf } from './morale-runner.mjs';
import { MOB_FLAG, applyMobHit, freeCells, hitModifierForSize, poolOf, restoreToken, shouldBreak, sizeForCount, soakedDamage, writeBackItem } from './mob.mjs';

const sys = () => game.system.id;

export const mobFlag = (tokenDoc) => tokenDoc?.flags?.[sys()]?.[MOB_FLAG] ?? null;
export const mobTokenOf = (actor) => (mobFlag(actor?.token) ? actor.token : null);
export const mobHitModifier = (actor) => {
    const token = mobTokenOf(actor);
    return token ? hitModifierForSize(token.width) : 0;
};

const combatOf = (tokenDoc) => game.combats.find((c) => c.combatants.some((x) => x.tokenId === tokenDoc.id));

export async function formMob(combat, group) {
    const scene = combat.scene ?? canvas.scene;
    const living = [...group.members].filter((m) => !m.isDefeated && m.token?.parent === scene).sort((a, b) => a.token.y - b.token.y || a.token.x - b.token.x);
    if (living.length < 2) return ui.notifications.warn('A mob needs at least two living members on this scene.');
    const gs = scene.grid.size;
    const members = living.map((m) => ({
        token: m.token.toObject(),
        wounds: { value: m.actor.system.wounds.value, max: m.actor.system.wounds.max },
        ...(m.flags?.[sys()]?.leader ? { leader: true } : {}),
    }));
    const prior = status(subjectOf({ combat, group }));
    const n = members.length;
    const size = sizeForCount(n);
    const mean = (k) => living.reduce((a, m) => a + m.token[k] + (m.token[k === 'x' ? 'width' : 'height'] * gs) / 2, 0) / n;
    const data = living[0].token.toObject();
    delete data._id;
    const pool = poolOf(members);
    foundry.utils.mergeObject(data, {
        name: `${group.name} (${n})`,
        width: size,
        height: size,
        x: Math.round((mean('x') - (size * gs) / 2) / gs) * gs,
        y: Math.round((mean('y') - (size * gs) / 2) / gs) * gs,
        actorLink: false,
        delta: { system: { wounds: pool } },
        flags: { [sys()]: { [MOB_FLAG]: { name: group.name, members } } },
    });
    const [mob] = await scene.createEmbeddedDocuments('Token', [data]);
    const [made] = await combat.createEmbeddedDocuments('Combatant', [{
        tokenId: mob.id, sceneId: scene.id, actorId: mob.actorId,
        ...(Number.isFinite(group.initiative) ? { initiative: group.initiative } : {}),
        flags: { [sys()]: { group: 'none' } },
    }]);
    await moveState(combat, group.id, made.id);
    await setStatus([mob.actor], prior);
    await combat.deleteEmbeddedDocuments('Combatant', living.map((m) => m.id));
    await scene.deleteEmbeddedDocuments('Token', living.map((m) => m.token.id));
}

export async function breakMob(tokenDoc) {
    const flag = mobFlag(tokenDoc);
    const scene = tokenDoc.parent;
    const combat = combatOf(tokenDoc);
    const combatant = combat?.combatants.find((x) => x.tokenId === tokenDoc.id);
    const gs = scene.grid.size;
    const rect = { x: Math.round(tokenDoc.x / gs), y: Math.round(tokenDoc.y / gs), w: tokenDoc.width, h: tokenDoc.height };
    const occupied = scene.tokens.contents.filter((t) => t.id !== tokenDoc.id).flatMap((t) => {
        const covered = [];
        for (let i = 0; i < t.width; i++) for (let j = 0; j < t.height; j++) covered.push([Math.round(t.x / gs) + i, Math.round(t.y / gs) + j]);
        return covered;
    });
    const prior = status(subjectOf({ combat, token: tokenDoc }));
    const cells = freeCells(rect, flag.members.length, occupied);
    const data = flag.members.slice(0, cells.length).map((m, i) => restoreToken(m, cells[i][0] * gs, cells[i][1] * gs));
    const created = await scene.createEmbeddedDocuments('Token', data);
    if (combat) {
        const init = Number.isFinite(combatant?.initiative) ? { initiative: combatant.initiative } : {};
        let groupId = null;
        if (created.length >= 2) {
            const actorIds = new Set(created.map((t) => t.actorId));
            const [group] = await combat.createEmbeddedDocuments('CombatantGroup', [{
                name: flag.name, img: tokenDoc.texture.src, ...init,
                flags: { [sys()]: { auto: actorIds.size === 1 ? [...actorIds][0] : null } },
            }]);
            groupId = group.id;
        }
        await combat.createEmbeddedDocuments('Combatant', created.map((t, i) => ({
            tokenId: t.id, sceneId: scene.id, actorId: t.actorId, ...init,
            flags: { [sys()]: { ...(groupId ? { group: groupId } : {}), ...(flag.members[i].leader ? { leader: true } : {}) } },
            ...(groupId ? { group: groupId } : {}),
        })));
        if (groupId && combatant) await moveState(combat, combatant.id, groupId, created[flag.members.findIndex((m) => m.leader)]?.id ?? null);
    }
    await setStatus(created.map((t) => t.actor).filter(Boolean), prior);
    if (combatant) await combat.deleteEmbeddedDocuments('Combatant', [combatant.id]);
    await scene.deleteEmbeddedDocuments('Token', [tokenDoc.id]);
}

/** Write members back to the token: pool, size (kept centred), name; break or defeat when the count says so. */
export async function syncMob(tokenDoc, members) {
    const flag = mobFlag(tokenDoc);
    const gs = tokenDoc.parent.grid.size;
    const n = members.length;
    const size = sizeForCount(n);
    const cx = tokenDoc.x + (tokenDoc.width * gs) / 2;
    const cy = tokenDoc.y + (tokenDoc.height * gs) / 2;
    await tokenDoc.update({
        name: `${flag.name} (${n})`,
        width: size,
        height: size,
        x: Math.round((cx - (size * gs) / 2) / gs) * gs,
        y: Math.round((cy - (size * gs) / 2) / gs) * gs,
        delta: { system: { wounds: poolOf(members) } },
        [`flags.${sys()}.${MOB_FLAG}`]: { name: flag.name, members },
    });
    if (n === 0) {
        const combatant = combatOf(tokenDoc)?.combatants.find((x) => x.tokenId === tokenDoc.id);
        await combatant?.update({ defeated: true });
        await tokenDoc.actor?.toggleStatusEffect(CONFIG.specialStatusEffects.DEFEATED, { overlay: true, active: true });
    } else if (shouldBreak(n)) {
        await breakMob(tokenDoc);
    }
}

const temps = new WeakMap();

/** An in-memory actor for one mob member (world actor plus its snapshot delta). Updates stay in memory. */
export function memberActor(member, scene) {
    if (temps.has(member.token)) return temps.get(member.token);
    let actor = null;
    try {
        const data = foundry.utils.deepClone(member.token);
        actor = data.actorLink ? game.actors.get(data.actorId)?.clone() : new TokenDocument(data, { parent: scene }).actor;
        if (actor) {
            const local = (doc) => { doc.update = async (changes) => { doc.updateSource(changes); return doc; }; };
            local(actor);
            actor.items.forEach(local);
        }
    } catch (err) {
        game.dh.warn('Could not build a mob member actor', err);
        actor = null;
    }
    temps.set(member.token, actor);
    return actor;
}

/** Copy a used weapon's current state back into the member's snapshot. */
export function writeBackWeapon(member, weapon) {
    writeBackItem(member, weapon.toObject());
}

export const saveMembers = (tokenDoc, members) =>
    tokenDoc.update({ [`flags.${sys()}.${MOB_FLAG}.members`]: members });

const armourAt = (actor, location) => {
    const key = String(location ?? '').replace(/\s/g, '').toUpperCase();
    for (const [name, a] of Object.entries(actor?.system?.armour ?? {})) {
        if (name.toUpperCase() === key) return { armour: a.value ?? 0, tb: a.toughnessBonus ?? 0 };
    }
    return { armour: 0, tb: 0 };
};

/** Apply one hit to the front of the mob, each touched body soaking with its own armour and Toughness Bonus. */
export async function applyMobDamage(tokenDoc, hit, specials) {
    const flag = mobFlag(tokenDoc);
    const scene = tokenDoc.parent;
    const damageFor = (member) => {
        const actor = memberActor(member, scene) ?? tokenDoc.actor;
        const { armour, tb } = armourAt(actor, hit.location);
        return soakedDamage(hit.total, hit.penetration, armour, tb, hit.ignoreArmour);
    };
    const rollSpread = async () => {
        const roll = new Roll('1d5');
        await roll.evaluate();
        return roll.total;
    };
    const combat = game.combats.find((c) => c.combatants.some((x) => x.tokenId === tokenDoc.id));
    if (combat) await ensureState(combat, subjectOf({ combat, token: tokenDoc }));
    const leader = mobLeaderIndex(flag.members);
    const { members, killed, label, leaderKilled } = await applyMobHit(flag.members, damageFor, specials, rollSpread, { leader, direct: !!hit.direct });
    const note = leaderKilled ? ', the leader is among them' : hit.direct && leader >= 0 ? ', aimed at the leader' : '';
    await ChatMessage.implementation.create({
        content: `<p>Mob: ${killed} ${killed === 1 ? 'body' : 'bodies'} killed${label ? ` (${foundry.utils.escapeHTML(label)})` : ''}${note}, ${members.length} left</p>`,
        speaker: { alias: tokenDoc.name },
    });
    if (combat) await noteLoss(combat, subjectOf({ combat, token: tokenDoc, mobMembers: members }), { leaderKilled });
    await syncMob(tokenDoc, members);
}

const baseName = (tokenDoc) => game.actors.get(tokenDoc.actorId)?.name ?? tokenDoc.name;

export async function renameMob(tokenDoc, name) {
    const flag = mobFlag(tokenDoc);
    await tokenDoc.update({ name: `${name} (${flag.members.length})`, [`flags.${sys()}.${MOB_FLAG}.name`]: name });
}

export const rerollMobName = (tokenDoc) => renameMob(tokenDoc, collectiveName(baseName(tokenDoc), mobFlag(tokenDoc).members.length));
