import { DHTargetedActionManager } from '../actions/targeted-action-manager.mjs';
import { WeaponActionData } from '../rolls/action-data.mjs';
import { attackActionNames } from './combat-actions.mjs';
import { aimModifiers } from './aim.mjs';
import { assignTargets, chooseWeapon, isEnemy } from './npc-groups.mjs';
import { memberActor, mobFlag, saveMembers, writeBackWeapon } from './mob-token.mjs';
import { DarkHeresySettings } from '../dark-heresy-settings.mjs';
import { aggregateFireLines, drawFireLines } from './fire-lines.mjs';
import { broadcastFireLines } from '../sockets.mjs';
import { halfAttackers } from './morale.mjs';
import { status, subjectOf } from './morale-runner.mjs';

const esc = (s) => foundry.utils.escapeHTML(String(s));

const isDefeated = (token, combat) => token.document.hidden || token.actor?.statuses?.has(CONFIG.specialStatusEffects.DEFEATED)
    || combat?.combatants.some((c) => c.tokenId === token.id && c.isDefeated);

export function enemyTokens(combat, attackerDisposition = CONST.TOKEN_DISPOSITIONS.HOSTILE, exclude = new Set()) {
    return canvas.tokens.placeables.filter((t) => t.actor && !exclude.has(t.id) && !isDefeated(t, combat)
        && isEnemy(attackerDisposition, { disposition: t.document.disposition, hasPlayerOwner: t.actor.hasPlayerOwner }));
}

export function hasLineOfSight(a, b) {
    return !CONFIG.Canvas.polygonBackends.sight.testCollision(a.center, b.center, { type: 'sight', mode: 'any' });
}

async function maxRangeOf(actor, weapon) {
    const attack = new WeaponActionData();
    const data = attack.rollData;
    Object.assign(data, { weapons: [weapon], sourceActor: actor });
    data.initialize();
    await data.update();
    return data.maxRange;
}

function averageDamage(weapon, actor) {
    try {
        const roll = new Roll(String(weapon.system.damage), actor.getRollData());
        return (roll.evaluateSync({ minimize: true }).total + new Roll(String(weapon.system.damage), actor.getRollData()).evaluateSync({ maximize: true }).total) / 2;
    } catch {
        return 0;
    }
}

async function memberWeapons(actor) {
    const out = [];
    for (const w of actor.items.filter((i) => i.type === 'weapon' && i.system.equipped)) {
        out.push({
            item: w, id: w.id, name: w.name, avgDamage: averageDamage(w, actor), pen: Number(w.system.penetration) || 0, isMelee: w.isMelee, isRanged: w.isRanged && !w.isThrown,
            maxRange: w.isRanged ? await maxRangeOf(actor, w) : 0,
            hasAmmo: !w.usesAmmo || Number(w.system.clip?.value) > 0,
            reach: w.isMelee && Number.isFinite(Number(w.system.range)) ? Number(w.system.range) : 0,
        });
    }
    return out;
}

export async function promptGroupAttack(mode, names = []) {
    const S = DarkHeresySettings.SETTINGS;
    const modifier = game.settings.get(game.system.id, mode === 'focus' ? S.groupFocusModifier : S.groupSplitModifier);
    const options = (entries, sel) => entries.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(l)}</option>`).join('');
    const content = `
        <div class="form-group"><label>Attack action</label><select name="action">${options(attackActionNames().map((n) => [n, n]), 'Standard Attack')}</select></div>
        <div class="form-group"><label>Aim</label><select name="aim">${options(Object.entries(aimModifiers()), 0)}</select></div>
        <div class="form-group"><label>Weapon choice</label><select name="weapon">${options([['', 'Auto (best)'], ...names.map((n) => [n, n])], '')}</select></div>
        <div class="form-group"><label>Range preference</label><select name="preference">${options([['auto', 'Auto (by distance)'], ['melee', 'Prefer melee'], ['ranged', 'Prefer ranged']], 'auto')}</select></div>
        <div class="form-group"><label>Group modifier</label><input type="number" name="modifier" value="${modifier}" step="5"></div>`;
    const result = await foundry.applications.api.DialogV2.input({
        window: { title: mode === 'focus' ? 'Group Attack: Focus Fire' : 'Group Attack: Split Fire' },
        content,
        ok: { label: 'Attack', icon: 'fa-solid fa-swords' },
        rejectClose: false,
    });
    if (!result) return null;
    return { action: result.action, aim: Number(result.aim) || 0, preference: result.preference, weapon: result.weapon || null, modifier: Number(result.modifier) || 0 };
}

const equippedWeapons = (actor) => actor.items.filter((i) => i.type === 'weapon' && i.system.equipped);

/** The bodies that will attack: group members, or the snapshot members of a mob each with an in-memory actor. */
export function buildAttackers(rep) {
    const flag = mobFlag(rep.token);
    if (flag) {
        const scene = rep.token.parent;
        return foundry.utils.deepClone(flag.members).map((m, i) => {
            const own = memberActor(m, scene);
            if (!own) game.dh.warn(`Mob member ${m.token.name} falls back to the mob's own actor`);
            return { id: `${rep.id}:${i}`, name: m.token.name, actor: own ?? rep.actor, token: rep.token.object, member: m, own: !!own, mob: rep.token };
        });
    }
    return [...(rep.group?.members ?? [rep])].filter((m) => !m.isDefeated)
        .map((m) => ({ id: m.id, name: m.name, actor: m.actor, token: m.token?.object }));
}

export const weaponNames = (attackers) => [...new Set(attackers.flatMap((a) => (a.actor ? equippedWeapons(a.actor).map((w) => w.name) : [])))];

export async function runGroupAttack(combat, rep, mode, settings, attackers = buildAttackers(rep)) {
    const mob = mobFlag(rep.token);
    const group = rep.group;
    const title = mob?.name ?? group?.name ?? rep.name;
    const members = attackers;
    const pinned = status(subjectOf({ combat, group, token: mob ? rep.token : null })) === 'pinned';
    const lines = [];
    const skip = (m, reason) => lines.push(`${esc(m.name)} → skipped (${esc(reason)})`);

    let targets;
    if (mode === 'focus') {
        const targeted = [...game.user.targets];
        if (targeted.length !== 1) return ui.notifications.warn('Target exactly one token for a focus attack.');
        targets = targeted;
    } else {
        const own = new Set([rep.tokenId, ...members.map((m) => m.token?.id)].filter(Boolean));
        targets = enemyTokens(combat, rep.token?.disposition, own);
        if (!targets.length) return ui.notifications.warn('No enemy tokens on this scene.');
    }

    const weaponCache = new Map();
    const check = async (m, target) => {
        const token = m.token;
        if (!token) return { ok: false, reason: 'no token on this scene' };
        if (!hasLineOfSight(token, target)) return { ok: false, reason: 'no line of sight' };
        if (!weaponCache.has(m.id)) weaponCache.set(m.id, await memberWeapons(m.actor));
        const weapons = weaponCache.get(m.id).map((w) => ({ ...w, hasAmmo: !w.item.usesAmmo || Number(w.item.system.clip?.value) > 0 }));
        const distance = DHTargetedActionManager.tokenDistance(token, target);
        const halfSizes = (token.document.width + target.document.width - 2) / 2 * canvas.grid.distance;
        const pick = chooseWeapon(weapons, Math.max(0, distance - halfSizes), settings.preference, settings.weapon);
        return pick.weapon ? { ok: true, distance, weapon: pick.weapon } : { ok: false, reason: pick.reason };
    };

    const plan = await assignTargets(members.filter((m) => m.actor), targets, check, mode);
    for (const m of members.filter((x) => !x.actor)) skip(m, 'no actor');
    const shots = [];
    const firing = pinned ? new Set(plan.filter((p) => p.weapon).slice(0, halfAttackers(members.length)).map((p) => p.member.id)) : null;
    for (const p of plan) {
        if (!p.weapon) { skip(p.member, p.reason); continue; }
        if (firing && !firing.has(p.member.id)) continue;
        try {
            const r = await DHTargetedActionManager.performAutoWeaponAttack({
                actor: p.member.actor, targetActor: p.target.actor, distance: p.distance, weapon: p.weapon.item,
                action: settings.action, aim: settings.aim, modifier: settings.modifier,
                speaker: p.member.mob ? ChatMessage.getSpeaker({ token: p.member.mob }) : null,
            });
            if (r.ok && p.member.own) writeBackWeapon(p.member.member, p.weapon.item);
            if (r.ok && p.member.token && p.target?.id) shots.push({ from: p.member.token.id, to: p.target.id });
            if (r.ok) lines.push(`${esc(p.member.name)} → ${esc(p.target.name)} (${esc(p.weapon.item.name)}, ${p.distance}m)`);
            else skip(p.member, r.reason);
        } catch (err) {
            game.dh.error('Group attack member failed', err);
            skip(p.member, `error: ${err.message}`);
        }
    }

    const fireLines = aggregateFireLines(shots);
    const sceneId = canvas.scene?.id;
    drawFireLines(sceneId, fireLines);
    broadcastFireLines(sceneId, fireLines);
    if (mob) await saveMembers(rep.token, attackers.map((a) => a.member));
    const mod = settings.modifier ? ` | Group modifier ${settings.modifier > 0 ? '+' : ''}${settings.modifier}` : '';
    await ChatMessage.implementation.create({
        content: `<div class="dh-group-attack"><h3>${esc(title)}: ${mode === 'focus' ? 'Focus' : 'Split'} Attack</h3>`
            + `<p>${esc(settings.action)}, aim +${settings.aim}${mod}${pinned ? ` | Pinned: half the members fire (${firing.size} of ${members.length})` : ''}</p><ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul></div>`,
        whisper: ChatMessage.getWhisperRecipients('GM').map((u) => u.id),
    });
}
