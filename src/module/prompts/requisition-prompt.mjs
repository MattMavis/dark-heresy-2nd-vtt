import { roll1d100, getDegree } from '../rolls/roll-helpers.mjs';
import { grantRequisitionedItem } from '../rules/requisition.mjs';
import { DhPromptDialog } from './prompt-dialog.mjs';
import { nextSortState } from '../rules/table-sort.mjs';
import { requestSubtletySpend } from '../sockets.mjs';

export class RequisitionDialog extends DhPromptDialog {
    static DEFAULT_OPTIONS = {
        id: 'dh-requisition-dialog',
        window: {
            title: 'Requisition',
        },
        position: {
            width: 900,
            height: 700,
        },
        actions: {
            roll: RequisitionDialog.onRoll,
        },
    };

    static PARTS = {
        body: DhPromptDialog.promptPart('systems/dark-heresy-2nd/templates/prompt/requisition-prompt.hbs'),
    };

    /** The total modifier shown in the window is derived from the current selection, so it has to
     * be recomputed before every render rather than read off stale state. */
    async _prepareContext() {
        await this.data.calculateTotalModifiers();
        return this.data;
    }

    _onRender(context, options) {
        super._onRender(context, options);
        this.element.setAttribute('autocomplete', 'off');
        for (const input of this.element.querySelectorAll('.requisition-select')) {
            input.addEventListener('change', (event) => this._toggleCandidate(event));
        }
        for (const input of this.element.querySelectorAll('.requisition-quantity')) {
            input.addEventListener('change', (event) => this._updateQuantity(event));
        }
        for (const header of this.element.querySelectorAll('.is-sortable[data-sort-key]')) {
            header.addEventListener('click', (event) => {
                // Same reason as _toggleCandidate: keep this out of ApplicationV2's own
                // submitOnChange handler, whose render would race this one.
                event.stopPropagation();
                this.data.sort = nextSortState(this.data.sort, header.dataset.sortKey);
                this.render();
            });
        }
    }

    _toggleCandidate(event) {
        // Stop this `change` event from also reaching ApplicationV2's own
        // submitOnChange listener on the form root -- these checkboxes carry no
        // `name` (selection is tracked in selectedCandidates, not form data), so
        // that second handler's own `this.render()` call has nothing useful to do,
        // but it still fires and can race this handler's own render, occasionally
        // losing the just-applied selection when both renders overlap.
        event.stopPropagation();
        const { pack, itemId } = event.target.dataset;
        const candidate = this.data.candidates.find((c) => c.pack === pack && c.itemId === itemId);
        if (candidate) {
            this.data.toggleCandidate(candidate);
        }
        this.render();
    }

    _updateQuantity(event) {
        event.stopPropagation();
        const { pack, itemId } = event.target.dataset;
        this.data.setQuantity(pack, itemId, event.target.value);
    }

    static async onRoll() {
        if (this.data.selectedCandidates.length === 0) {
            ui.notifications.warn('Select at least one item to requisition.');
            return;
        }
        await prepareRequisitionRoll(this.data);
        await this.close();
    }
}

export async function openRequisitionMenu(requisitionRollData) {
    const dialog = new RequisitionDialog(requisitionRollData);
    dialog.render({ force: true });
}

/**
 * Whisper the Subtlety outcome to GMs.
 *
 * Its own message rather than a section of the requisition card: that card is rendered once by
 * whoever made the roll and stored as HTML, so a role check inside it would test the sender,
 * not each reader. A whisper is the only way to show this to GMs alone.
 */
async function sendSubtletyReport(context) {
    const html = await foundry.applications.handlebars.renderTemplate(
        'systems/dark-heresy-2nd/templates/chat/subtlety-chat.hbs', context,
    );
    await ChatMessage.create({
        user: game.user.id,
        content: html,
        style: CONST.CHAT_MESSAGE_STYLES.OTHER,
        whisper: ChatMessage.getWhisperRecipients('GM'),
    });
}

/**
 * Resolve and send the combined Requisition Test to chat: one roll covering every
 * selected candidate, modifiers already summed onto `rollData.modifiers.requisition`
 * by RequisitionRollData.toggleCandidate(). Modelled on ForceFieldData's inline
 * chat-sending shape (force-field-data.mjs) rather than the shared
 * ActionData.performActionAndSendToChat() pipeline -- RequisitionRollData isn't an
 * ActionData and has no damage/attack-special/opposed-roll machinery to inherit.
 * @param rollData {RequisitionRollData}
 */
export async function prepareRequisitionRoll(rollData) {
    await rollData.finalize();

    rollData.roll = await roll1d100();
    const total = rollData.roll.total;
    const target = rollData.modifiedTarget;
    rollData.success = total === 1 || (total <= target && total !== 100);
    if (rollData.success) {
        rollData.dof = 0;
        rollData.dos = 1 + getDegree(target, total);
    } else {
        rollData.dos = 0;
        rollData.dof = 1 + getDegree(total, target);
    }

    // Subtlety is paid regardless of success/failure, per RAW -- summed across every
    // individually-negative-modifier selected candidate (this system's own
    // extrapolation of the single-item RAW rule onto a combined-basket test).
    const subtletyCost = rollData.subtletyCost;
    let subtletyError = false;
    let subtletyFailureReason = '';
    let subtletyPending = false;

    if (subtletyCost > 0 && rollData.warbandActor) {
        const tracker = rollData.warbandActor;
        const before = Number(tracker.system?.subtlety?.value) || 0;

        /*
         * The tracker is GM-only by design -- players are not meant to see it, let alone own it.
         * But Subtlety is spent BY players, and is paid whether the test succeeds or fails.
         * Permissions cannot serve both: granting everyone Owner so the write succeeds hands
         * them the very thing the tracker exists to keep from them.
         *
         * So a GM applies it. The player asks over the socket, a GM's client performs the
         * update, and the result reaches everyone through the normal document update -- without
         * the player ever having had permission to write it.
         */
        if (tracker.isOwner) {
            try {
                await tracker.update({ system: { subtlety: { value: Math.max(0, before - subtletyCost) } } });
            } catch (err) {
                console.error('prepareRequisitionRoll: failed to update Warband Subtlety', err);
                subtletyError = true;
                subtletyFailureReason = 'The Warband Tracker could not be updated. Apply it by hand.';
            }
        } else if (requestSubtletySpend(tracker.uuid, subtletyCost)) {
            subtletyPending = true;
        } else {
            subtletyError = true;
            // No notification to the player: naming Subtlety to them is the thing being
            // avoided. The whisper below tells the GM, who is the one who can fix it.
            subtletyFailureReason = 'No GM is connected, so nothing could apply the cost. Apply it by hand.';
        }

        // Whispered to GMs only. Subtlety is their information; the public card carries none.
        await sendSubtletyReport({
            actorName: rollData.sourceActor?.name ?? 'Unknown',
            trackerName: tracker.name,
            cost: subtletyCost,
            before,
            after: Math.max(0, before - subtletyCost),
            pending: subtletyPending,
            failed: subtletyError,
            failureReason: subtletyFailureReason,
        });
    }

    const granted = [];
    if (rollData.success) {
        for (const candidate of rollData.selectedCandidates) {
            const items = await grantRequisitionedItem(rollData.sourceActor, candidate.pack, candidate.itemId, candidate.quantity);
            granted.push(...items);
        }
    }

    rollData.render = await rollData.roll.render();
    const html = await foundry.applications.handlebars.renderTemplate('systems/dark-heresy-2nd/templates/chat/requisition-roll-chat.hbs', {
        rollData,
        granted,
        subtletyCost,
        subtletyError,
    });
    const chatData = {
        user: game.user.id,
        rollMode: game.settings.get('core', 'messageMode'),
        content: html,
        style: CONST.CHAT_MESSAGE_STYLES.OTHER,
    };
    if (['gm', 'blind'].includes(chatData.rollMode)) {
        chatData.whisper = ChatMessage.getWhisperRecipients('GM');
    } else if (chatData.rollMode === 'self') {
        chatData.whisper = [game.user];
    }
    ChatMessage.create(chatData);
}
