import { DarkHeresyItem } from './documents/item.mjs';
import { DarkHeresy } from './rules/config.mjs';
import { AcolyteSheet } from './sheets/actor/acolyte-sheet.mjs';
import { DarkHeresyItemSheet } from './sheets/item/item-sheet.mjs';
import { DarkHeresyWeaponSheet } from './sheets/item/weapon-sheet.mjs';
import { DarkHeresyArmourSheet } from './sheets/item/armour-sheet.mjs';
import { DarkHeresyTalentSheet } from './sheets/item/talent-sheet.mjs';
import { DarkHeresyJournalEntrySheet } from './sheets/item/journal-entry-sheet.mjs';
import { DarkHeresyPeerEnemySheet } from './sheets/item/peer-enemy-sheet.mjs';
import { DarkHeresyAttackSpecialSheet } from './sheets/item/attack-special-sheet.mjs';
import { DarkHeresyWeaponModSheet } from './sheets/item/weapon-mod-sheet.mjs';
import {
    createCharacteristicMacro,
    createItemMacro,
    createSkillMacro,
    rollCharacteristicMacro,
    rollItemMacro,
    rollSkillMacro,
} from './macros/macro-manager.mjs';
import { HandlebarManager } from './handlebars/handlebars-manager.mjs';
import { DarkHeresyAmmoSheet } from './sheets/item/ammo-sheet.mjs';
import { DarkHeresyPsychicPowerSheet } from './sheets/item/psychic-power-sheet.mjs';
import { DarkHeresyStorageLocationSheet } from './sheets/item/storage-location-sheet.mjs';
import { DarkHeresyTraitSheet } from './sheets/item/trait-sheet.mjs';
import { DarkHeresyActorProxy } from './documents/actor-proxy.mjs';
import { NpcSheet } from './sheets/actor/npc-sheet.mjs';
import { VehicleSheet } from './sheets/actor/vehicle-sheet.mjs';
import { WarbandSheet } from './sheets/actor/warband-sheet.mjs';
import { DarkHeresyCriticalInjurySheet } from './sheets/item/critical-injury-sheet.mjs';
import { DarkHeresyGearSheet } from './sheets/item/gear-sheet.mjs';
import { DarkHeresySettings } from './dark-heresy-settings.mjs';
import { DHTargetedActionManager } from './actions/targeted-action-manager.mjs';
import { DHBasicActionManager } from './actions/basic-action-manager.mjs';
import { DHCombatActionManager } from './actions/combat-action-manager.mjs';
import { DarkHeresyCyberneticSheet } from './sheets/item/cybernetic-sheet.mjs';
import { DarkHeresyForceFieldSheet } from './sheets/item/force-field-sheet.mjs';
import { checkAndMigrateWorld } from './dark-heresy-migrations.mjs';
import { DHTourMain } from './tours/main-tour.mjs';
import { registerSocketHandlers } from './sockets.mjs';

import * as documents from './documents/_module.mjs'
import { registerGroupHooks } from './documents/combat.mjs';
import { registerMoraleHooks } from './rules/morale-runner.mjs';
import { DarkHeresyCombatTracker } from './combat-tracker.mjs';

export const SYSTEM_ID = 'dark-heresy-2nd';

export class HooksManager {
    static registerHooks() {
        console.log('Dark Heresy 2nd Edition | Registering system hooks');

        Hooks.once('init', HooksManager.init);
        Hooks.on('ready', HooksManager.ready);
        Hooks.on('hotbarDrop', HooksManager.hotbarDrop);

        DHTargetedActionManager.initializeHooks();
        DHBasicActionManager.initializeHooks();
        DHCombatActionManager.initializeHooks();
    }

    static init() {
        console.log(`Loading Dark Heresy 2nd Edition System
______________  _________ 
___  __ \__  / / /_|__  /
__  / / /_  /_/ /____/ /
_  /_/ /_  __  / _  __/ 
/_____/ /_/ /_/  /____/ 

"Only in death does duty end"
Enable Debug with: game.dh.debug = true           
`);

        const consolePrefix = 'Dark Heresy | ';
        game.dh = {
            debug: false,
            log: (s, o) => (!!game.dh.debug ? console.log(`${consolePrefix}${s}`, o) : undefined),
            warn: (s, o) => console.warn(`${consolePrefix}${s}`, o),
            error: (s, o) => console.error(`${consolePrefix}${s}`, o),
            rollItemMacro,
            rollSkillMacro,
            rollCharacteristicMacro,
        };

        //CONFIG.debug.hooks = true;

        // Add custom constants for configuration.
        CONFIG.dh = DarkHeresy;
        CONFIG.Combat.initiative = { formula: '@initiative.base + @initiative.bonus', decimals: 0 };
        CONFIG.MeasuredTemplate.defaults.angle = 30.0;

        // Define custom Document classes
        CONFIG.Actor.documentClass = DarkHeresyActorProxy;
        CONFIG.Actor.documentClasses = {
            acolyte: documents.DarkHeresyAcolyte,
            npc: documents.DarkHeresyNPC,
            vehicle: documents.DarkHeresyVehicle,
            warband: documents.DarkHeresyWarband,

        };
        CONFIG.Combat.documentClass = documents.DarkHeresyCombat;
        CONFIG.ui.combat = DarkHeresyCombatTracker;
        registerGroupHooks();
        registerMoraleHooks();
        CONFIG.statusEffects.push(
            { id: 'pinned', name: 'Pinned', img: 'icons/svg/anchor.svg' },
            { id: 'routed', name: 'Routed', img: 'icons/svg/terror.svg' },
        );
        CONFIG.Item.documentClass = DarkHeresyItem;
        CONFIG.ActiveEffect.documentClass = documents.DarkHeresyActiveEffect;

        // Register sheet application classes
        // Actor sheets are ApplicationV2. Foundry V14 registers no `core` default sheet for Actor, so there is
        // nothing to unregister -- `makeDefault` alone makes these the defaults for their types.
        Actors.registerSheet(SYSTEM_ID, AcolyteSheet, {types: ["acolyte"], makeDefault: true });
        // `xenos` shares every template `npc` does and adds only `species`, which no sheet has ever
        // displayed -- so it had no registered sheet at all and fell back to Foundry's. It needs one
        // to reach the threat panel, without which a xenos can never be given a threat value to
        // budget with.
        Actors.registerSheet(SYSTEM_ID, NpcSheet, {types: ['npc', 'xenos'], makeDefault: true });
        Actors.registerSheet(SYSTEM_ID, VehicleSheet, {types: ['vehicle'], makeDefault: true });
        Actors.registerSheet(SYSTEM_ID, WarbandSheet, {types: ['warband'], makeDefault: true });

        // Item sheets are ApplicationV2. Foundry V14 registers no `core` default sheet for Item, so there is
        // nothing to unregister -- `makeDefault` alone makes these the defaults for their types.
        const itemCollection = foundry.documents.collections.Items;
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyItemSheet, { makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyAmmoSheet, { types: ['ammunition'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyArmourSheet, { types: ['armour'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyAttackSpecialSheet, { types: ['attackSpecial'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyCriticalInjurySheet, { types: ['criticalInjury'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyCyberneticSheet, { types: ['cybernetic'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyJournalEntrySheet, { types: ['journalEntry'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyForceFieldSheet, { types: ['forceField'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyGearSheet, { types: ['consumable', 'gear', 'drug', 'tool'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyPeerEnemySheet, { types: ['peer', 'enemy'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyPsychicPowerSheet, { types: ['psychicPower'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyStorageLocationSheet, { types: ['storageLocation'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyTalentSheet, { types: ['talent'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyTraitSheet, { types: ['trait'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyWeaponModSheet, { types: ['weaponModification'], makeDefault: true });
        itemCollection.registerSheet(SYSTEM_ID, DarkHeresyWeaponSheet, { types: ['weapon'], makeDefault: true });

        DarkHeresySettings.registerSettings();
        HandlebarManager.loadTemplates();
    }

    static async ready() {
        console.log(`DH2e Loaded!`);
        await checkAndMigrateWorld();

        registerSocketHandlers();

        game.tours.register(SYSTEM_ID, "main-tour", new DHTourMain());

        console.log('Initializing with:', game.settings.get(SYSTEM_ID, DarkHeresySettings.SETTINGS.processActiveEffectsDuringCombat));
        if (!game.settings.get(SYSTEM_ID, DarkHeresySettings.SETTINGS.processActiveEffectsDuringCombat)) {
            DHCombatActionManager.disableHooks();
        }
    }

    static hotbarDrop(bar, data, slot) {
        game.dh.log('Hotbar Drop:', data);
        switch (data.type) {
            case 'characteristic':
                createCharacteristicMacro(data, slot);
                return false;
            case 'item':
            case 'Item':
                createItemMacro(data, slot);
                return false;
            case 'skill':
                createSkillMacro(data, slot);
                return false;
            default:
                return;
        }
    }
}
