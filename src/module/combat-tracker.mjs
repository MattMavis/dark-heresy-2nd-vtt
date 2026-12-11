import { groupsOn } from './documents/combat.mjs';
import { buildAttackers, promptGroupAttack, runGroupAttack, weaponNames } from './rules/group-attack.mjs';
import { breakMob, formMob, mobFlag, renameMob, rerollMobName } from './rules/mob-token.mjs';
import { collectiveName } from './rules/group-names.mjs';
import { leaderOf } from './rules/morale.mjs';
import { moraleOn, promoteGroupLeader, promoteMobLeader, rally, status, subjectOf } from './rules/morale-runner.mjs';

const moraleStatusLabel = (subject) => ({ pinned: 'Pinned', routed: 'Routed' })[status(subject)] ?? null;

const CoreTracker = foundry.applications.sidebar.tabs.CombatTracker;

const attackAction = (mode) =>
    async function (event, target) {
        const combat = this.viewed;
        const row = target.closest('.combat-group');
        const group = combat?.groups.get(row?.dataset.groupId);
        const lead = group ? ([...group.members].find((m) => !m.isDefeated) ?? [...group.members][0]) : combat?.combatants.get(row?.dataset.mobId);
        if (!lead || !game.user.isGM) return;
        if (status(subjectOf({ combat, group, token: group ? null : lead.token })) === 'routed') return ui.notifications.warn('A Routed group flees and cannot make group attacks. Rally it first.');
        const attackers = buildAttackers(lead);
        const settings = await promptGroupAttack(mode, weaponNames(attackers));
        if (settings) await runGroupAttack(combat, lead, mode, settings, attackers);
    };

export class DarkHeresyCombatTracker extends CoreTracker {
    static DEFAULT_OPTIONS = {
        actions: {
            groupAttackFocus: attackAction('focus'),
            groupAttackSplit: attackAction('split'),
        },
    };

    static PARTS = {
        ...CoreTracker.PARTS,
        tracker: { template: 'systems/dark-heresy-2nd/templates/combat/tracker.hbs', scrollable: [''] },
    };

    async _onFirstRender(context, options) {
        await super._onFirstRender(context, options);
        if (game.user.isGM) {
            this._createContextMenu(this._getGroupContextOptions, '.combat-group', {
                fixed: true,
                hookName: 'getCombatGroupContextOptions',
                parentClassHooks: false,
            });
        }
    }

    _getGroupContextOptions() {
        const group = (li) => this.viewed.groups.get(li.dataset.groupId);
        const mob = (li) => this.viewed.combatants.get(li.dataset.mobId)?.token;
        const isGroup = (li) => !!li.dataset.groupId;
        const gm = () => game.user.isGM;
        const ask = async (title, value) => {
            const r = await foundry.applications.api.DialogV2.input({
                window: { title },
                content: `<div class="form-group"><label>Name</label><input type="text" name="name" value="${foundry.utils.escapeHTML(value)}" autofocus></div>`,
                ok: { label: 'Rename' },
                rejectClose: false,
            });
            return r?.name?.trim();
        };
        const subject = (li) => (isGroup(li) ? subjectOf({ combat: this.viewed, group: group(li) }) : subjectOf({ combat: this.viewed, token: mob(li) }));
        return [{
            label: 'Form mob',
            icon: 'fa-solid fa-people-group',
            visible: (li) => gm() && isGroup(li),
            onClick: (event, li) => formMob(this.viewed, group(li)),
        }, {
            label: 'Break mob',
            icon: 'fa-solid fa-people-pulling',
            visible: (li) => gm() && !isGroup(li),
            onClick: (event, li) => breakMob(mob(li)),
        }, {
            label: 'Promote leader…',
            icon: 'fa-solid fa-crown',
            visible: (li) => gm() && !isGroup(li),
            onClick: async (event, li) => {
                const token = mob(li);
                const { members } = mobFlag(token);
                const current = members.findIndex((m) => m.leader);
                const r = await foundry.applications.api.DialogV2.input({
                    window: { title: 'Promote leader' },
                    content: `<div class="form-group"><label>Leader</label><select name="leader"><option value="-1">None (auto: Elite/Master)</option>${members
                        .map((m, i) => `<option value="${i}"${i === current ? ' selected' : ''}>${foundry.utils.escapeHTML(m.token.name)} (${m.wounds.value}/${m.wounds.max})</option>`).join('')}</select></div>`,
                    ok: { label: 'Promote' },
                    rejectClose: false,
                });
                if (r) await promoteMobLeader(token, Number(r.leader));
            },
        }, {
            label: 'Rally',
            icon: 'fa-solid fa-flag',
            visible: (li) => gm() && moraleOn() && status(subject(li)) !== 'none',
            onClick: (event, li) => rally(subject(li)),
        }, {
            label: 'Rename…',
            icon: 'fa-solid fa-pen',
            visible: gm,
            onClick: async (event, li) => {
                const g = isGroup(li) ? group(li) : null;
                const name = await ask('Rename', g?.name ?? mobFlag(mob(li)).name);
                if (!name) return;
                return g ? g.update({ name }) : renameMob(mob(li), name);
            },
        }, {
            label: 'Re-roll name',
            icon: 'fa-solid fa-dice',
            visible: gm,
            onClick: (event, li) => {
                const g = isGroup(li) ? group(li) : null;
                if (!g) return rerollMobName(mob(li));
                const actor = game.actors.get([...g.members][0]?.actorId);
                return g.update({ name: collectiveName(actor?.name ?? g.name, g.members.size) });
            },
        }, {
            label: 'Disband group',
            icon: 'fa-solid fa-object-ungroup',
            visible: (li) => gm() && isGroup(li),
            onClick: (event, li) => this.viewed.disbandGroup(group(li)),
        }];
    }

    _getEntryContextOptions() {
        const options = super._getEntryContextOptions();
        const getCombatant = (li) => this.viewed.combatants.get(li.dataset.combatantId);
        options.push({
            label: 'Promote to leader',
            icon: 'fa-solid fa-crown',
            visible: (li) => game.user.isGM && !!getCombatant(li)?.group && !getCombatant(li).flags[game.system.id]?.leader,
            onClick: (event, li) => promoteGroupLeader(this.viewed, getCombatant(li)),
        }, {
            label: 'Remove leader',
            icon: 'fa-solid fa-crown',
            visible: (li) => game.user.isGM && !!getCombatant(li)?.flags[game.system.id]?.leader,
            onClick: (event, li) => promoteGroupLeader(this.viewed, getCombatant(li)),
        }, {
            label: 'Remove from group',
            icon: 'fa-solid fa-user-minus',
            visible: (li) => game.user.isGM && !!getCombatant(li)?.group,
            onClick: (event, li) => this.viewed.removeFromGroup(getCombatant(li)),
        }, {
            label: 'Add to group…',
            icon: 'fa-solid fa-user-plus',
            visible: (li) => game.user.isGM && this.viewed.groups.some((g) => g.id !== getCombatant(li)?.group?.id),
            onClick: async (event, li) => {
                const combatant = getCombatant(li);
                const choices = this.viewed.groups.filter((g) => g.id !== combatant.group?.id);
                const result = await foundry.applications.api.DialogV2.input({
                    window: { title: `Add ${combatant.name} to group` },
                    content: `<div class="form-group"><label>Group</label><select name="groupId">${choices
                        .map((g) => `<option value="${g.id}">${foundry.utils.escapeHTML(g.name)}</option>`)
                        .join('')}</select></div>`,
                    ok: { label: 'Add' },
                    rejectClose: false,
                });
                if (result?.groupId) await this.viewed.addToGroup(combatant, result.groupId);
            },
        });
        return options;
    }

    async _prepareTrackerContext(context, options) {
        const combat = this.viewed;
        if (!combat || !groupsOn()) return super._prepareTrackerContext(context, options);
        let hasDecimals = false;
        const turns = (context.turns = []);
        const push = (t) => {
            if (t.hasDecimals) hasDecimals = true;
            turns.push(t);
        };
        for (const [i, rep] of combat.turns.entries()) {
            const group = rep.group;
            const mob = mobFlag(rep.token);
            if (mob) {
                if (!rep.visible) continue;
                const ms = subjectOf({ combat, token: rep.token });
                const ml = leaderOf(ms.list);
                push({
                    isGroup: true, isMob: true, id: rep.id, name: mob.name, count: mob.members.length, initiative: rep.initiative,
                    leaderName: ml?.alive ? ms.list[ml.index].name : null, moraleStatus: moraleStatusLabel(ms),
                    hasDecimals: Number.isFinite(rep.initiative) && !Number.isInteger(rep.initiative),
                    css: [i === combat.turn ? 'active' : null, rep.isDefeated ? 'defeated' : null, 'mob'].filterJoin(' '),
                });
                continue;
            }
            if (!group) {
                if (rep.visible) push(await this._prepareTurnContext(combat, rep, i));
                continue;
            }
            const members = [...group.members].filter((m) => m.visible);
            if (!members.length) continue;
            const { initiative } = group;
            const subject = subjectOf({ combat, group });
            const lead = leaderOf(subject.list);
            const leaderId = lead?.alive ? subject.list[lead.index].id : null;
            push({
                leaderName: leaderId ? subject.list[lead.index].name : null,
                moraleStatus: moraleStatusLabel(subject),
                isGroup: true,
                id: group.id,
                name: group.name,
                count: members.length,
                initiative,
                hasDecimals: Number.isFinite(initiative) && !Number.isInteger(initiative),
                css: [i === combat.turn ? 'active' : null, members.every((m) => m.isDefeated) ? 'defeated' : null].filterJoin(' '),
            });
            for (const m of members) {
                const t = await this._prepareTurnContext(combat, m, -1);
                const w = m.actor?.system?.wounds;
                Object.assign(t, { isMember: true, isLeader: m.tokenId === leaderId, wounds: w ? { value: w.value, max: w.max } : null });
                t.css = `${t.css} group-member`.trim();
                push(t);
            }
        }
        const precision = CONFIG.Combat.initiative.decimals;
        for (const t of turns) if (Number.isFinite(t.initiative)) t.initiative = t.initiative.toFixed(hasDecimals ? precision : 0);
        context.hasDecimals = hasDecimals;
    }

    _onChangeInput(event) {
        const header = event.target.closest('.combat-group');
        if (header && event.target.classList.contains('initiative-input')) {
            if (!game.user.isGM) return;
            const group = this.viewed.groups.get(header.dataset.groupId);
            const mob = this.viewed.combatants.get(header.dataset.mobId);
            const current = group?.initiative ?? mob.initiative;
            const raw = event.target.value;
            const value = raw === '' ? null : /^[+-]/.test(raw) ? current + parseInt(raw) : Number(raw.replace(/^=/, ''));
            if (Number.isNaN(value)) return undefined;
            return group ? this.viewed.setGroupInitiative(group, value) : mob.update({ initiative: value });
        }
        return super._onChangeInput(event);
    }
}
