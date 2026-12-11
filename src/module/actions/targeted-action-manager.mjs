import { prepareWeaponRoll } from '../prompts/weapon-prompt.mjs';
import { preparePsychicPowerRoll } from '../prompts/psychic-power-prompt.mjs';
import { PsychicActionData, WeaponActionData } from '../rolls/action-data.mjs';
import { DarkHeresySettings } from '../dark-heresy-settings.mjs';
import { SYSTEM_ID } from '../hooks-manager.mjs';

export class TargetedActionManager {

    initializeHooks() {
        // Initialize Scene Control Buttons
        // V13+ shape: `controls` is a Record<string, SceneControl> keyed by control name,
        // and `SceneControl.tools` is a Record<string, SceneControlTool> keyed by tool name.
        // `order` is required, and `onClick` was replaced by `onChange`.
        Hooks.on('getSceneControlButtons', (controls) => {
            try {
                const tokenControls = controls.tokens;
                if (!tokenControls?.tools) return;
                if (!game.settings.get(SYSTEM_ID, DarkHeresySettings.SETTINGS.simpleAttackRolls)) {
                    tokenControls.tools.attack = {
                        name: 'attack',
                        title: 'Attack',
                        icon: 'fas fa-swords',
                        order: Object.keys(tokenControls.tools).length,
                        visible: true,
                        button: true,
                        onChange: async () => DHTargetedActionManager.performWeaponAttack(),
                    };
                }
            } catch (error) {
                game.dh.log('Unable to add game bar icon.', error);
            }
        });
    }

    tokenDistance(token1, token2) {
        if (!token1 || !token2) return 0;

        let distance = canvas.grid.measurePath([token1, token2]);
        if (token1.document && token2.document) {
            if (token1.document.elevation !== token2.document.elevation) {
                let h_diff =
                    token2.document.elevation > token1.document.elevation
                        ? token2.document.elevation - token1.document.elevation
                        : token1.document.elevation - token2.document.elevation;

                return Math.floor(Math.sqrt(Math.pow(h_diff, 2) + Math.pow(distance.distance, 2)));
            } else {
                return Math.floor(distance.distance);
            }
        } else {
            return 0;
        }
    }

    getSourceToken(source) {
        game.dh.log('getSourceToken', source);
        let sourceToken;
        if (source) {
            sourceToken = source.token ?? source.getActiveTokens()[0];
        } else {
            const controlledObjects = game.canvas.tokens.controlledObjects;
            if (!controlledObjects || controlledObjects.size === 0) {
                ui.notifications.warn('You need to control a token!');
                return
            }
            if (controlledObjects.size > 1) {
                ui.notifications.warn('You need to control a single token! Multi-token support is not yet added.');
                return;
            }
            sourceToken = [...controlledObjects.values()][0];
        }

        if (sourceToken && !sourceToken.actor) {
            ui.notifications.warn('Token must be associated with an actor!');
            return;
        }

        return sourceToken;
    }

    getTargetToken(target) {
        game.dh.log('getTargetToken', target);
        let targetToken;
        if (target) {
            targetToken = target.token ?? target.getActiveTokens()[0];
        } else {
            const targetedObjects = game.user.targets;
            if (!targetedObjects || targetedObjects.size === 0) return;
            if (targetedObjects.size > 1) {
                ui.notifications.warn('You need to target a single token! Multi-token targeting is not yet added.');
                return;
            }
            targetToken = [...targetedObjects.values()][0];
        }

        if (targetToken && !targetToken.actor) {
            ui.notifications.warn('Target token must be associated with an actor!');
            return;
        }

        return targetToken;
    }

    createSourceAndTargetData(source, target) {
        game.dh.log('createSourceAndTargetData', { source, target });

        // Source
        const sourceToken = this.getSourceToken(source);
        const sourceActorData = sourceToken ? sourceToken.actor : source;
        if(!sourceActorData) return;

        // Target
        const targetToken = this.getTargetToken(target);
        const targetActorData = targetToken ? targetToken.actor : target;

        // Distance
        const targetDistance = sourceToken && targetToken ? this.tokenDistance(sourceToken, targetToken) : 0;

        return {
            actor: sourceActorData,
            target: targetActorData,
            distance: targetDistance,
        };
    }

    /**
     * Stunned: cannot take Actions or Reactions (RAW). Reused by both attack entry
     * points below -- this is the single gate every attack path runs through, whether
     * triggered from the sheet, a macro, or an NPC.
     * @returns {boolean} true if the actor is Stunned and the attack was blocked.
     */
    _blockIfStunned(actor) {
        if (actor?.statuses?.has('stun')) {
            ui.notifications.warn(`${actor.name} is Stunned and cannot take Actions!`);
            return true;
        }
        return false;
    }

    async performWeaponAttack(source = null, target = null, weapon = null) {
        game.dh.log('performWeaponAttack', { source, target, weapon });
        const rollData = this.createSourceAndTargetData(source, target);
        if (!rollData) return;
        if (this._blockIfStunned(rollData.actor)) return;

        // Weapon
        const weapons = weapon ? [weapon] : rollData.actor.items.filter((item) => item.type === 'weapon').filter((item) => item.system.equipped);
        if (!weapons || weapons.length === 0) {
            ui.notifications.warn('Actor must have an equipped weapon!');
            return;
        }

        const weaponAttack = new WeaponActionData();
        const weaponRollData = weaponAttack.rollData;
        weaponRollData.weapons = weapons;
        weaponRollData.sourceActor = rollData.actor;
        weaponRollData.targetActor = rollData.target;
        weaponRollData.distance = rollData.distance;
        await prepareWeaponRoll(weaponAttack);
    }

    /**
     * Roll a weapon attack with no prompt, through the same RollData/ActionData path the dialog uses.
     * @returns {Promise<{ok: boolean, reason?: string, rollData: WeaponRollData}>}
     */
    async performAutoWeaponAttack({ actor, targetActor, distance = 0, weapon, action = 'Standard Attack', aim = 0, modifier = 0, speaker = null }) {
        if (this._blockIfStunned(actor)) return { ok: false, reason: 'stunned' };
        const attack = new WeaponActionData();
        attack.speaker = speaker;
        const data = attack.rollData;
        data.weapons = [weapon];
        data.sourceActor = actor;
        data.targetActor = targetActor;
        data.distance = distance;
        data.initialize();
        data.action = action;
        await data.update();
        if (data.action !== action) {
            data.action = 'Standard Attack';
            await data.update();
        }
        if (data.fireRate === 0) return { ok: false, reason: 'out of ammunition', rollData: data };
        if (data.canAim) data.modifiers['aim'] = aim;
        data.modifiers['group-attack'] = modifier;
        await data.update();
        await data.finalize();
        await attack.performActionAndSendToChat();
        return { ok: true, rollData: data };
    }

    async performPsychicAttack(source = null, target = null, psychicPower = null) {
        game.dh.log('performPsychicAttack');
        const rollData = this.createSourceAndTargetData(source, target);
        if (!rollData) return;
        if (this._blockIfStunned(rollData.actor)) return;

        // Powers
        const powers = psychicPower ? [psychicPower] : rollData.actor.items.filter((item) => item.type === 'psychicPower');
        if (!powers || powers.length === 0) {
            ui.notifications.warn('Actor must have psychic power!');
            return;
        }

        const psychicAttack = new PsychicActionData();
        const psychicRollData = psychicAttack.rollData;
        psychicRollData.psychicPowers = powers;
        psychicRollData.sourceActor = rollData.actor;
        psychicRollData.targetActor = rollData.target;
        psychicRollData.distance = rollData.distance;
        await preparePsychicPowerRoll(psychicAttack);
    }
}

export const DHTargetedActionManager = new TargetedActionManager();
