export function uuid() {
    const chars = '0123456789abcdef'.split('');

    let parts = [],
        rnd = Math.random,
        r;
    parts[8] = parts[13] = parts[18] = parts[23] = '-';
    parts[14] = '4'; // version 4

    for (let i = 0; i < 36; i++) {
        if (!parts[i]) {
            r = 0 | (rnd() * 16);

            parts[i] = chars[i === 19 ? (r & 0x3) | 0x8 : r & 0xf];
        }
    }

    return parts.join('');
}

export function getDegree(a, b) {
    return Math.floor(a / 10) - Math.floor(b / 10);
}

export function getOpposedDegrees(dos, dof, opposedDos, opposedDof) {
    if(dos > 0) {
        if(opposedDos > 0) {
            return dos - opposedDos;
        } else {
            return dos + opposedDof;
        }
    } else {
        if (opposedDos > 0) {
            return -1 * (dof + opposedDos);
        } else {
            return -1 * (dof - opposedDof);
        }
    }
}

export async function roll1d100() {
    let formula = '1d100';
    const roll = new Roll(formula, {});
    await roll.evaluate();
    return roll;
}

export async function sendActionDataToChat(actionData) {
    if (actionData.rollData?.roll && !actionData.rollData.render) {
        actionData.rollData.render = await actionData.rollData.roll.render();
    }
    const html = await foundry.applications.handlebars.renderTemplate(actionData.template, actionData);
    let chatData = {
        user: game.user.id,
        rollMode: game.settings.get('core', 'messageMode'),
        content: html,
        style: CONST.CHAT_MESSAGE_STYLES.OTHER,
    };
    if (actionData.speaker) chatData.speaker = actionData.speaker;
    if (actionData.rollData.roll) {
        chatData.roll = actionData.rollData.roll;
    }
    if (['gm', 'blind'].includes(chatData.rollMode)) {
        chatData.whisper = ChatMessage.getWhisperRecipients('GM');
    } else if (chatData.rollMode === 'self') {
        chatData.whisper = [game.user];
    }
    ChatMessage.create(chatData);
}

/**
 * Re-render an action's card into the message it already occupies.
 *
 * Used where the result CHANGES after the fact -- a re-rolled damage die -- as opposed to a
 * fate re-roll, which re-runs the whole action and posts a fresh card. Posting a second card for
 * a single re-rolled die would leave two contradictory damage totals in the log with nothing to
 * say which one counts.
 *
 * @param actionData
 * @param {ChatMessage} message
 */
export async function updateActionDataChat(actionData, message) {
    if (!message) return;
    const html = await foundry.applications.handlebars.renderTemplate(actionData.template, actionData);
    await message.update({ content: html });
}
export function recursiveUpdate(targetObject, updateObject) {
    for (const key of Object.keys(updateObject)) {
        handleDotNotationUpdate(targetObject, key, updateObject[key]);
    }
}

export function handleDotNotationUpdate(targetObject, key, value) {
    if (typeof key == 'string') {
        // Key Starts as string and we split across dots
        handleDotNotationUpdate(targetObject, key.split('.'), value);
    } else if (key.length === 1) {
        // Final Key -- either delete or set parent field
        if (value === undefined || value === null) {
            delete targetObject[key[0]];
        } else if ('object' === typeof value && !Array.isArray(value)) {
            recursiveUpdate(targetObject[key[0]], value);
        } else {
            // Coerce numbers
            if ('number' === typeof targetObject[key[0]]) {
                targetObject[key[0]] = Number(value);
            } else {
                targetObject[key[0]] = value;
            }
        }
    } else {
        // Go a layer deeper into object
        handleDotNotationUpdate(targetObject[key[0]], key.slice(1), value);
    }
}
