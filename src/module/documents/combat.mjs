export const GROUP_INITIATIVE_SETTING = 'groupNpcInitiative';

// Core Rulebook p.217: the GM rolls once per group of similar NPCs. A group is every non-player NPC
// combatant of one actor, so unlinked tokens of a world actor share a roll.
const isGroupable = (c) => !c.hasPlayerOwner && c.actor?.type === 'npc';

export class DarkHeresyCombat extends Combat {
    async rollInitiative(ids, options = {}) {
        if (!game.settings.get(game.system.id, GROUP_INITIATIVE_SETTING)) return super.rollInitiative(ids, options);

        ids = typeof ids === 'string' ? [ids] : [...ids];
        const rolling = ids.map((id) => this.combatants.get(id)).filter((c) => c?.isOwner);
        const groups = new Map();
        for (const c of rolling.filter(isGroupable)) {
            if (!groups.has(c.actorId)) groups.set(c.actorId, []);
            groups.get(c.actorId).push(c);
        }
        if (!groups.size) return super.rollInitiative(ids, options);

        const currentId = this.combatant?.id;
        const updates = [];
        const messages = [];
        const { messageOptions = {}, formula = null } = options;
        // settings.get throws on an unregistered key, and which core key exists differs by Foundry version.
        const core = (k) => (game.settings.settings.has(`core.${k}`) ? game.settings.get('core', k) : undefined);
        const mode = options.messageMode ?? core('messageMode') ?? core('rollMode');
        for (const [actorId, members] of groups) {
            const existing = this.combatants.find(
                (c) => c.actorId === actorId && isGroupable(c) && c.initiative !== null && !ids.includes(c.id),
            );
            let total = existing?.initiative;
            if (!existing) {
                const roll = members[0].getInitiativeRoll(formula);
                await roll.evaluate();
                total = roll.total;
                const data = foundry.utils.mergeObject({
                    speaker: ChatMessage.getSpeaker({ actor: members[0].actor, token: members[0].token, alias: members[0].name }),
                    flavor: `${members[0].name} ×${members.length} (group initiative)`,
                    flags: { 'core.initiativeRoll': true },
                }, messageOptions);
                messages.push(await roll.toMessage(data, { create: false, messageMode: mode, rollMode: mode }));
            }
            for (const c of members) updates.push({ _id: c.id, initiative: total });
        }

        const grouped = new Set(updates.map((u) => u._id));
        const rest = ids.filter((id) => !grouped.has(id));
        if (updates.length) await this.updateEmbeddedDocuments('Combatant', updates);
        if (messages.length) await ChatMessage.implementation.create(messages);
        // Everything else (players, non-npc actors) takes the unchanged core path, which also fixes the turn.
        if (rest.length) return super.rollInitiative(rest, options);
        if (currentId && this.combatant?.id !== currentId) {
            await this.update({ turn: this.turns.findIndex((t) => t.id === currentId) });
        }
        return this;
    }
}
