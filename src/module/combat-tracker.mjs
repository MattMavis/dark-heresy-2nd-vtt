import { groupsOn } from './documents/combat.mjs';
import { promptGroupAttack, runGroupAttack } from './rules/group-attack.mjs';

const CoreTracker = foundry.applications.sidebar.tabs.CombatTracker;

const attackAction = (mode) =>
    async function (event, target) {
        const combat = this.viewed;
        const group = combat?.groups.get(target.closest('[data-group-id]')?.dataset.groupId);
        const lead = group && ([...group.members].find((m) => !m.isDefeated) ?? [...group.members][0]);
        if (!lead || !game.user.isGM) return;
        const settings = await promptGroupAttack(mode);
        if (settings) await runGroupAttack(combat, lead, mode, settings);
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
        return [{
            label: 'Disband group',
            icon: 'fa-solid fa-object-ungroup',
            visible: () => game.user.isGM,
            onClick: (event, li) => this.viewed.disbandGroup(group(li)),
        }];
    }

    _getEntryContextOptions() {
        const options = super._getEntryContextOptions();
        const getCombatant = (li) => this.viewed.combatants.get(li.dataset.combatantId);
        options.push({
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
            if (!group) {
                if (rep.visible) push(await this._prepareTurnContext(combat, rep, i));
                continue;
            }
            const members = [...group.members].filter((m) => m.visible);
            if (!members.length) continue;
            const { initiative } = group;
            push({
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
                Object.assign(t, { isMember: true, wounds: w ? { value: w.value, max: w.max } : null });
                t.css = `${t.css} group-member`.trim();
                push(t);
            }
        }
        const precision = CONFIG.Combat.initiative.decimals;
        for (const t of turns) if (Number.isFinite(t.initiative)) t.initiative = t.initiative.toFixed(hasDecimals ? precision : 0);
        context.hasDecimals = hasDecimals;
    }

    _onChangeInput(event) {
        const header = event.target.closest('[data-group-id]');
        if (header && event.target.classList.contains('initiative-input')) {
            if (!game.user.isGM) return;
            const group = this.viewed.groups.get(header.dataset.groupId);
            const raw = event.target.value;
            const value = raw === '' ? null : /^[+-]/.test(raw) ? group.initiative + parseInt(raw) : Number(raw.replace(/^=/, ''));
            return Number.isNaN(value) ? undefined : this.viewed.setGroupInitiative(group, value);
        }
        return super._onChangeInput(event);
    }
}
