import { isGroupable, planGroups, turnEntries } from '../rules/npc-groups.mjs';
import { collectiveName } from '../rules/group-names.mjs';

export const GROUP_INITIATIVE_SETTING = 'groupNpcInitiative';

export const groupsOn = () => !!game.settings.get(game.system.id, GROUP_INITIATIVE_SETTING);
const flag = (doc, key) => doc.flags?.[game.system.id]?.[key];

// Core Rulebook p.217: the GM rolls once per group of similar NPCs. A group is a core CombatantGroup:
// by default every non-player NPC combatant of one actor (2 or more), or whatever the GM merged by hand.
export class DarkHeresyCombat extends Combat {
    async rollInitiative(ids, options = {}) {
        if (!game.settings.get(game.system.id, GROUP_INITIATIVE_SETTING)) return super.rollInitiative(ids, options);

        ids = typeof ids === 'string' ? [ids] : [...ids];
        const rolling = ids.map((id) => this.combatants.get(id)).filter((c) => c?.isOwner);
        const groups = new Map();
        for (const c of rolling.filter(isGroupable)) {
            const key = c.group?.id ?? c.actorId;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(c);
        }
        if (!groups.size) return super.rollInitiative(ids, options);

        const currentId = this.combatant?.id;
        const updates = [];
        const groupUpdates = [];
        const messages = [];
        const { messageOptions = {}, formula = null } = options;
        // settings.get throws on an unregistered key, and which core key exists differs by Foundry version.
        const core = (k) => (game.settings.settings.has(`core.${k}`) ? game.settings.get('core', k) : undefined);
        const mode = options.messageMode ?? core('messageMode') ?? core('rollMode');
        for (const [actorId, rolled] of groups) {
            const group = rolled[0].group;
            const members = group ? [...group.members] : rolled;
            const existing = group ? null : this.combatants.find(
                (c) => c.actorId === actorId && isGroupable(c) && c.initiative !== null && !ids.includes(c.id),
            );
            let total = existing?.initiative;
            if (!existing) {
                const roll = members[0].getInitiativeRoll(formula);
                await roll.evaluate();
                total = roll.total;
                const data = foundry.utils.mergeObject({
                    speaker: ChatMessage.getSpeaker({ actor: members[0].actor, token: members[0].token, alias: members[0].name }),
                    flavor: `${group?.name ?? members[0].name} ×${members.length} (group initiative)`,
                    flags: { 'core.initiativeRoll': true },
                }, messageOptions);
                messages.push(await roll.toMessage(data, { create: false, messageMode: mode, rollMode: mode }));
            }
            for (const c of members) updates.push({ _id: c.id, initiative: total });
            if (group) groupUpdates.push({ _id: group.id, initiative: total });
        }

        const grouped = new Set(updates.map((u) => u._id));
        const rest = ids.filter((id) => !grouped.has(id));
        if (groupUpdates.length) await this.updateEmbeddedDocuments('CombatantGroup', groupUpdates);
        if (updates.length) await this.updateEmbeddedDocuments('Combatant', updates);
        if (messages.length) await ChatMessage.implementation.create(messages);
        // Everything else (players, non-npc actors) takes the unchanged core path, which also fixes the turn.
        if (rest.length) return super.rollInitiative(rest, options);
        if (currentId && this.combatant?.id !== currentId) {
            await this.update({ turn: this.turns.findIndex((t) => t.id === currentId) });
        }
        return this;
    }

    /** The combatants who act on turn `index`: every living member of a group, else the single combatant. */
    turnCombatants(index) {
        const rep = this.turns?.[index];
        if (!rep) return [];
        if (!groupsOn() || !rep.group) return [rep];
        return [...rep.group.members].filter((m) => !m.isDefeated);
    }

    setupTurns() {
        if (!groupsOn()) return super.setupTurns();
        this.turns ||= [];
        const turns = turnEntries(this.combatants.contents.sort(this._sortCombatants));
        if (this.turn !== null) {
            if (this.turn < 0) this.turn = 0;
            else if (this.turn >= turns.length) {
                this.turn = 0;
                this.round++;
            }
            turns.forEach((c, i) => (c.turnNumber = i));
        }
        this.current = this._getCurrentState(turns[this.turn]);
        if (!this.previous) this.previous = this.current;
        return (this.turns = turns);
    }

    _skipTurn(t) {
        return (this.settings.skipDefeated && t.isDefeated) || (groupsOn() && !!t.group && t.isDefeated);
    }

    async nextRound() {
        if (!groupsOn()) return super.nextRound();
        let turn = this.turn === null || this.turns.length === 0 ? null : 0;
        if (turn !== null) {
            turn = this.turns.findIndex((t) => !this._skipTurn(t));
            if (turn === -1) {
                ui.notifications.warn('COMBAT.NoneRemaining', { localize: true });
                turn = 0;
            }
        }
        const round = this.round + 1;
        const updateData = { round, turn };
        const updateOptions = { direction: 1, worldTime: { delta: this.getTimeDelta(this.round, this.turn, round, turn) } };
        Hooks.callAll('combatRound', this, updateData, updateOptions);
        await this.update(updateData, updateOptions);
        return this;
    }

    async nextTurn() {
        if (!groupsOn()) return super.nextTurn();
        if (this.round === 0) return this.nextRound();
        let next = null;
        for (let i = (this.turn ?? -1) + 1; i < this.turns.length; i++) {
            if (!this._skipTurn(this.turns[i])) { next = i; break; }
        }
        if (next === null) return this.nextRound();
        const updateData = { round: this.round, turn: next };
        const updateOptions = { direction: 1, worldTime: { delta: this.getTimeDelta(this.round, this.turn, this.round, next) } };
        Hooks.callAll('combatTurn', this, updateData, updateOptions);
        await this.update(updateData, updateOptions);
        return this;
    }

    async syncGroups() {
        if (!game.user.isActiveGM || !groupsOn()) return;
        if (this._syncing) { this._resync = true; return; }
        this._syncing = true;
        try {
            do {
                this._resync = false;
                await this._syncOnce();
            } while (this._resync);
        } finally {
            this._syncing = false;
        }
    }

    async _syncOnce() {
        const cs = this.combatants.contents.map((c) => ({
            id: c.id, actorId: c.actorId, hasPlayerOwner: c.hasPlayerOwner, actor: c.actor,
            groupId: c._source.group ?? null, override: flag(c, 'group'),
        }));
        const { create, assign, dissolve } = planGroups(cs, this.groups.map((g) => ({ id: g.id, auto: flag(g, 'auto') ?? null })));
        if (!create.length && !assign.size && !dissolve.length) return;

        const keep = this.started ? this.combatant : null;
        const keepIds = new Set(keep ? [keep.id, ...(keep.group?.members ?? [])].map((m) => m.id ?? m) : []);
        const updates = [];
        if (create.length) {
            const docs = create.map((p) => {
                const first = this.combatants.get(p.ids[0]);
                const init = p.ids.map((id) => this.combatants.get(id).initiative).find((i) => Number.isFinite(i));
                const base = game.actors?.get(first.actorId) ?? first.actor;
                const data = { name: first.flags?.[game.system.id]?.groupName ?? collectiveName(base?.name ?? first.name, p.ids.length), img: base?.img ?? first.img, flags: { [game.system.id]: { auto: p.auto } } };
                if (Number.isFinite(init)) data.initiative = init;
                return data;
            });
            const made = await this.createEmbeddedDocuments('CombatantGroup', docs);
            create.forEach((p, i) => {
                for (const id of p.ids) updates.push({ _id: id, group: made[i].id, ...(Number.isFinite(made[i].initiative) ? { initiative: made[i].initiative } : {}) });
            });
        }
        for (const [id, gid] of assign) {
            const init = gid ? this.groups.get(gid)?.initiative : undefined;
            updates.push({ _id: id, group: gid, ...(Number.isFinite(init) ? { initiative: init } : {}) });
        }
        if (updates.length) await this.updateEmbeddedDocuments('Combatant', updates);
        if (dissolve.length) await this.deleteEmbeddedDocuments('CombatantGroup', dissolve.filter((id) => this.groups.has(id)));
        this.setupTurns();
        if (keep) {
            const i = this.turns.findIndex((t) => keepIds.has(t.id));
            if (i >= 0 && i !== this.turn) await this.update({ turn: i }, { turnEvents: false });
        }
        if (this.isView) ui.combat.render();
    }

    async _setOverride(combatants, value) {
        await this.updateEmbeddedDocuments('Combatant', combatants.map((c) => ({ _id: c.id, [`flags.${game.system.id}.group`]: value })));
        await this.syncGroups();
    }

    removeFromGroup(combatant) {
        return this._setOverride([combatant], 'none');
    }

    addToGroup(combatant, groupId) {
        const group = this.groups.get(groupId);
        const update = { _id: combatant.id, group: groupId, [`flags.${game.system.id}.group`]: groupId };
        if (Number.isFinite(group?.initiative)) update.initiative = group.initiative;
        return this.updateEmbeddedDocuments('Combatant', [update]).then(() => this.syncGroups());
    }

    async disbandGroup(group) {
        const members = [...group.members];
        await this.updateEmbeddedDocuments('Combatant', members.map((c) => ({ _id: c.id, group: null, [`flags.${game.system.id}.group`]: 'none' })));
        await this.deleteEmbeddedDocuments('CombatantGroup', [group.id]);
        this.setupTurns();
        if (this.isView) ui.combat.render();
    }

    async setGroupInitiative(group, value) {
        const initiative = value === null ? null : Number(value);
        const members = [...group.members].map((c) => ({ _id: c.id, initiative }));
        await this.updateEmbeddedDocuments('CombatantGroup', [{ _id: group.id, initiative }]);
        await this.updateEmbeddedDocuments('Combatant', members);
    }

    async dissolveAll() {
        if (this.groups.size) {
            await this.updateEmbeddedDocuments('Combatant', this.combatants.filter((c) => c._source.group).map((c) => ({ _id: c.id, group: null })));
            await this.deleteEmbeddedDocuments('CombatantGroup', this.groups.map((g) => g.id));
        }
        this.setupTurns();
    }
}

export function registerGroupHooks() {
    const sync = (c) => c.parent?.syncGroups?.();
    Hooks.on('createCombatant', sync);
    Hooks.on('deleteCombatant', sync);
}
