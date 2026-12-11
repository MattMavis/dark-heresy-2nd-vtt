import { collectiveName } from './group-names.mjs';
import { MOB_FLAG, applyMobHit, freeCells, hitModifierForSize, poolOf, restoreToken, shouldBreak, sizeForCount } from './mob.mjs';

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
    const living = [...group.members].filter((m) => !m.isDefeated && m.token?.parent === scene);
    if (living.length < 2) return ui.notifications.warn('A mob needs at least two living members on this scene.');
    const gs = scene.grid.size;
    const members = living.map((m) => ({
        token: m.token.toObject(),
        wounds: { value: m.actor.system.wounds.value, max: m.actor.system.wounds.max },
    }));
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
    await combat.createEmbeddedDocuments('Combatant', [{
        tokenId: mob.id, sceneId: scene.id, actorId: mob.actorId,
        ...(Number.isFinite(group.initiative) ? { initiative: group.initiative } : {}),
        flags: { [sys()]: { group: 'none' } },
    }]);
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
    const cells = freeCells(rect, flag.members.length, occupied);
    const data = flag.members.slice(0, cells.length).map((m, i) => restoreToken(m, cells[i][0] * gs, cells[i][1] * gs));
    const created = await scene.createEmbeddedDocuments('Token', data);
    if (combat) {
        await combat.createEmbeddedDocuments('Combatant', created.map((t) => ({
            tokenId: t.id, sceneId: scene.id, actorId: t.actorId,
            flags: { [sys()]: { groupName: flag.name } },
            ...(Number.isFinite(combatant?.initiative) ? { initiative: combatant.initiative } : {}),
        })));
    }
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

/** Apply one hit (post-soak damage) to the front of the mob and report it. */
export async function applyMobDamage(tokenDoc, damage, specials) {
    const flag = mobFlag(tokenDoc);
    const rollSpread = async () => {
        const roll = new Roll('1d5');
        await roll.evaluate();
        return roll.total;
    };
    const { members, killed, label } = await applyMobHit(flag.members, damage, specials, rollSpread);
    await ChatMessage.implementation.create({
        content: `<p>Mob: ${killed} ${killed === 1 ? 'body' : 'bodies'} killed${label ? ` (${foundry.utils.escapeHTML(label)})` : ''}, ${members.length} left</p>`,
        speaker: { alias: tokenDoc.name },
    });
    await syncMob(tokenDoc, members);
}

const baseName = (tokenDoc) => game.actors.get(tokenDoc.actorId)?.name ?? tokenDoc.name;

export async function renameMob(tokenDoc, name) {
    const flag = mobFlag(tokenDoc);
    await tokenDoc.update({ name: `${name} (${flag.members.length})`, [`flags.${sys()}.${MOB_FLAG}.name`]: name });
}

export const rerollMobName = (tokenDoc) => renameMob(tokenDoc, collectiveName(baseName(tokenDoc), mobFlag(tokenDoc).members.length));
