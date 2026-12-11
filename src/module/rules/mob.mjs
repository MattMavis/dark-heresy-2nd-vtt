// Pure rules for mob tokens: a group of NPCs collapsed into one token with a shared wound pool.

export const MOB = {
    // Largest living count first; below the smallest min a mob breaks.
    sizes: [
        { min: 10, size: 3, hitModifier: 20 },
        { min: 5, size: 2, hitModifier: 10 },
        { min: 2, size: 1, hitModifier: 0 },
    ],
    autoBreakAt: 1,
    spreadDie: '1d5',
    spreadSpecials: ['flame', 'spray'],
    blastSpecial: 'blast',
};

export const MOB_FLAG = 'mob';

export const sizeForCount = (n) => MOB.sizes.find((s) => n >= s.min)?.size ?? 1;
export const hitModifierForSize = (size) => MOB.sizes.find((s) => s.size === size)?.hitModifier ?? 0;
export const poolOf = (members) => ({ value: members.reduce((a, m) => a + m.wounds.value, 0), max: members.reduce((a, m) => a + m.wounds.max, 0) });
export const shouldBreak = (n) => n <= MOB.autoBreakAt;

/** Parse the chat button's "Name:level;Name:level" special list. */
export function parseSpecials(text) {
    return String(text ?? '').split(';').filter(Boolean).map((s) => {
        const [name, level] = s.split(':');
        return { name, level: Number(level) || 0 };
    });
}

/** How many front bodies one hit touches, and why. */
export async function bodiesHit(specials, living, rollSpread) {
    const find = (n) => specials.find((s) => s.name.toLowerCase() === n);
    const blast = find(MOB.blastSpecial);
    let count = 1;
    let label = '';
    if (blast) {
        count = Math.max(1, blast.level);
        label = `Blast ${blast.level}`;
    } else {
        const spread = specials.find((s) => MOB.spreadSpecials.includes(s.name.toLowerCase()));
        if (spread) {
            count = await rollSpread();
            label = `${spread.name} ${MOB.spreadDie} = ${count}`;
        }
    }
    return { count: Math.min(count, living), label };
}

/**
 * Apply one hit. `damageFor` is post-soak damage, or a function giving it per member (each body soaks with its own armour). Each touched body takes its damage; whatever exceeds its wounds is lost,
 * so a single body dies at most once per hit. The leader (`leader` index) is touched last, or first when the hit is `direct`. Returns the survivors.
 */
export async function applyMobHit(members, damageFor, specials, rollSpread, { leader = -1, direct = false } = {}) {
    const { count, label } = await bodiesHit(specials, members.length, rollSpread);
    const next = members.map((m) => ({ ...m, wounds: { ...m.wounds } }));
    const rest = next.map((m, i) => i).filter((i) => i !== leader);
    const order = leader < 0 ? rest : direct ? [leader, ...rest] : [...rest, leader];
    for (const i of order.slice(0, count)) next[i].wounds.value -= Math.max(0, typeof damageFor === 'function' ? damageFor(next[i]) : damageFor);
    const survivors = next.filter((m) => m.wounds.value > 0);
    return { members: survivors, killed: next.length - survivors.length, label, leaderKilled: leader >= 0 && next[leader].wounds.value <= 0 };
}

/** Damage after armour (reduced by penetration) and Toughness Bonus, as AssignDamageData does it. */
export function soakedDamage(total, penetration, armour, tb, ignoreArmour = false) {
    const usable = ignoreArmour ? 0 : Math.max(0, armour - penetration);
    return Math.max(0, total - usable - tb);
}

const setPath = (obj, path, value) => {
    const keys = path.split('.');
    let o = obj;
    for (const k of keys.slice(0, -1)) o = o[k] ??= {};
    o[keys.at(-1)] = value;
};

/** Token data to recreate a member at a position with its current wounds. */
export function restoreToken(member, x, y) {
    const data = JSON.parse(JSON.stringify(member.token));
    delete data._id;
    data.x = x;
    data.y = y;
    data.delta ??= {};
    setPath(data.delta, 'system.wounds.value', member.wounds.value);
    return data;
}

/** First `n` free cells in expanding rings around a rect (cell coordinates), nearest first. */
export function freeCells(rect, n, occupied, maxRing = 8) {
    const out = [];
    const taken = new Set(occupied.map(([x, y]) => `${x},${y}`));
    const cx = rect.x + (rect.w - 1) / 2;
    const cy = rect.y + (rect.h - 1) / 2;
    for (let ring = 1; ring <= maxRing && out.length < n; ring++) {
        const cells = [];
        for (let x = rect.x - ring; x < rect.x + rect.w + ring; x++) {
            for (let y = rect.y - ring; y < rect.y + rect.h + ring; y++) {
                const inner = x >= rect.x - ring + 1 && x < rect.x + rect.w + ring - 1 && y >= rect.y - ring + 1 && y < rect.y + rect.h + ring - 1;
                if (!inner && !taken.has(`${x},${y}`)) cells.push([x, y]);
            }
        }
        cells.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
        for (const c of cells) if (out.length < n) { out.push(c); taken.add(`${c[0]},${c[1]}`); }
    }
    return out;
}

/** Write a weapon's current data into a member snapshot so ammo survives breaking the mob. */
export function writeBackItem(member, itemData) {
    member.token.delta ??= {};
    const items = (member.token.delta.items ??= []);
    const i = items.findIndex((x) => x._id === itemData._id);
    if (i >= 0) items[i] = itemData;
    else items.push(itemData);
}
