/**
 * Asking a GM to do something the player is not permitted to do themselves.
 *
 * The Warband Tracker is GM-only by design -- players are not meant to see it, let alone own it.
 * But Subtlety is spent by players, as part of requisitioning, and is paid whether the test
 * succeeds or fails. Those two facts cannot both be served by permissions: giving every player
 * Owner on the tracker so a write succeeds would hand them the thing the tracker exists to keep
 * from them.
 *
 * So the player asks, and a GM's client performs the update. The resulting change propagates to
 * everyone through Foundry's normal document updates, so the player still sees the new value
 * without ever having had permission to write it.
 *
 * One GM applies each request, not all of them: every connected GM receives the message, so
 * without that check a table with two GMs would deduct the cost twice.
 */

import { SYSTEM_ID } from './hooks-manager.mjs';
import { suppressMob } from './rules/morale-runner.mjs';
import { drawFireLines } from './rules/fire-lines.mjs';

/*
 * Resolved on use, not at module load. sockets.mjs and hooks-manager.mjs import each
 * other; in that cycle whichever module is evaluated second sees the other's bindings
 * still uninitialised, so reading SYSTEM_ID at the top level can yield undefined and
 * silently produce the channel name `system.undefined`.
 */
function channel() {
    return `system.${SYSTEM_ID}`;
}

const ACTIONS = {
    SPEND_SUBTLETY: 'spendSubtlety',
    SUPPRESS_MOB: 'suppressMob',
    FIRE_LINES: 'fireLines',
};

/** Is there a GM connected who could act on a request? */
export function gmIsAvailable() {
    return game.users.some((u) => u.isGM && u.active);
}

/** The GM whose client is responsible for handling requests -- the first active one. */
function responsibleGM() {
    return game.users.find((u) => u.isGM && u.active);
}

/**
 * Ask a GM to deduct Subtlety from the Warband Tracker.
 *
 * Returns false when nobody can act on it, so the caller can tell the player plainly rather than
 * leaving them believing the cost was paid.
 */
export function requestSubtletySpend(actorUuid, amount) {
    if (!gmIsAvailable()) return false;
    game.socket.emit(channel(), {
        action: ACTIONS.SPEND_SUBTLETY,
        actorUuid,
        amount,
        requestedBy: game.user.id,
    });
    return true;
}

/** Ask a GM to run the Pinning test for a mob hit by suppressing fire. */
export function requestMobSuppression(tokenUuid, action) {
    if (!gmIsAvailable()) return false;
    game.socket.emit(channel(), { action: ACTIONS.SUPPRESS_MOB, tokenUuid, attackAction: action });
    return true;
}

/** Show group-attack arrows on every other client (the sender draws its own). */
export function broadcastFireLines(sceneId, lines) {
    game.socket.emit(channel(), { action: ACTIONS.FIRE_LINES, sceneId, lines });
}

/** Apply a Subtlety deduction. Runs on a GM's client only. */
async function applySubtletySpend({ actorUuid, amount, requestedBy }) {
    const actor = await fromUuid(actorUuid);
    if (!actor) {
        console.error(`sockets: no actor at ${actorUuid} to spend Subtlety from`);
        return;
    }

    const current = Number(actor.system?.subtlety?.value) || 0;
    const next = Math.max(0, current - Number(amount || 0));
    await actor.update({ system: { subtlety: { value: next } } });

    const who = game.users.get(requestedBy)?.name ?? 'A player';
    ui.notifications.info(`${who} spent ${amount} Subtlety. ${actor.name} is now at ${next}.`);
}

/** Wire up the listener. Called once, on ready. */
export function registerSocketHandlers() {
    game.socket.on(channel(), async (message) => {
        if (message?.action === ACTIONS.FIRE_LINES) return drawFireLines(message.sceneId, message.lines);
        // Only one client acts. Without this every connected GM would apply the same request.
        if (!game.user.isGM || game.user.id !== responsibleGM()?.id) return;

        try {
            switch (message?.action) {
                case ACTIONS.SPEND_SUBTLETY:
                    await applySubtletySpend(message);
                    break;
                case ACTIONS.SUPPRESS_MOB: {
                    const token = await fromUuid(message.tokenUuid);
                    if (token) await suppressMob(token, message.attackAction);
                    break;
                }
                default:
                    console.warn(`sockets: ignoring unknown action "${message?.action}"`);
            }
        } catch (error) {
            console.error('sockets: failed to handle request', message, error);
        }
    });
}
