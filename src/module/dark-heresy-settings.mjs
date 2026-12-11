import { SYSTEM_ID } from './hooks-manager.mjs';
import { DarkHeresy } from './rules/config.mjs';

export class DarkHeresySettings {

    static SETTINGS = {
        worldVersion: 'world-version',
        simpleAttackRolls: 'simple-attack-rolls',
        simplePsychicRolls: 'simple-psychic-rolls',
        processActiveEffectsDuringCombat: 'active-effects-during-combat',
        requisitionMaxAvailability: 'requisition-max-availability',
        groupNpcInitiative: 'groupNpcInitiative',
        groupFocusModifier: 'groupFocusModifier',
        groupSplitModifier: 'groupSplitModifier',
        moraleEnabled: 'moraleEnabled',
        moraleLossPercent: 'moraleLossPercent',
        troopCritLevel: 'troopCritLevel',

    }

    static registerSettings() {
        game.settings.register(SYSTEM_ID, DarkHeresySettings.SETTINGS.worldVersion, {
            name: 'World Version',
            hint: 'Used to handle data migration during system upgrades.',
            scope: 'world',
            config: true,
            requiresReload: true,
            default: 0,
            type: Number,
        });
        game.settings.register(SYSTEM_ID, DarkHeresySettings.SETTINGS.processActiveEffectsDuringCombat, {
            name: 'Active Effect Processing',
            hint: 'Process effects like Fire or Blood Loss on combat turn change.',
            scope: 'world',
            config: true,
            requiresReload: true,
            default: true,
            type: Boolean,
        });
        game.settings.register(SYSTEM_ID, DarkHeresySettings.SETTINGS.simpleAttackRolls, {
            name: 'Simple Attack Rolls',
            hint: 'Changes the default weapon automation behavior to disabled. Attack rolls will trigger a WeaponSkill or BallisticSkill roll as needed.',
            scope: 'client',
            config: true,
            requiresReload: true,
            default: false,
            type: Boolean,
        });
        game.settings.register(SYSTEM_ID, DarkHeresySettings.SETTINGS.simplePsychicRolls, {
            name: 'Simple Psychic Rolls',
            hint: 'Changes the default psychic power automation behavior to disabled. Psychic rolls will trigger a simple WillPower roll.',
            scope: 'client',
            config: true,
            requiresReload: true,
            default: false,
            type: Boolean,
        });
        game.settings.register(SYSTEM_ID, DarkHeresySettings.SETTINGS.requisitionMaxAvailability, {
            name: 'Requisition Max Availability',
            hint: 'The highest Availability tier players may see in the Requisition Menu.',
            scope: 'world',
            config: true,
            requiresReload: false,
            default: 'Average',
            type: String,
            choices: Object.fromEntries(DarkHeresy.items.availability.map((tier) => [tier, tier])),
        });
        game.settings.register(SYSTEM_ID, DarkHeresySettings.SETTINGS.groupNpcInitiative, {
            name: 'DH.Settings.GroupNpcInitiative.Name',
            hint: 'DH.Settings.GroupNpcInitiative.Hint',
            scope: 'world',
            config: true,
            requiresReload: false,
            default: true,
            type: Boolean,
            onChange: (on) => {
                if (!game.user.isActiveGM) return;
                for (const combat of game.combats) on ? combat.syncGroups() : combat.dissolveAll();
            },
        });
        for (const [key, def] of [['groupFocusModifier', -10], ['groupSplitModifier', 0]]) {
            game.settings.register(SYSTEM_ID, DarkHeresySettings.SETTINGS[key], {
                name: `DH.Settings.${key[0].toUpperCase()}${key.slice(1)}.Name`,
                hint: `DH.Settings.${key[0].toUpperCase()}${key.slice(1)}.Hint`,
                scope: 'world',
                config: true,
                restricted: true,
                default: def,
                type: Number,
            });
        }
        for (const [key, def, type] of [['moraleEnabled', true, Boolean], ['moraleLossPercent', 25, Number], ['troopCritLevel', 5, Number]]) {
            game.settings.register(SYSTEM_ID, DarkHeresySettings.SETTINGS[key], {
                name: `DH.Settings.${key[0].toUpperCase()}${key.slice(1)}.Name`,
                hint: `DH.Settings.${key[0].toUpperCase()}${key.slice(1)}.Hint`,
                scope: 'world',
                config: true,
                restricted: true,
                default: def,
                type,
            });
        }
    }
}
