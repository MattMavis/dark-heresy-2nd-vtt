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
 * Apply one hit of post-soak damage. Each touched body takes the full damage; whatever exceeds its wounds is lost,
 * so a single body dies at most once per hit. Returns the survivors.
 */
export async function applyMobHit(members, damage, specials, rollSpread) {
    const { count, label } = await bodiesHit(specials, members.length, rollSpread);
    const next = members.map((m) => ({ ...m, wounds: { ...m.wounds } }));
    if (damage > 0) for (const m of next.slice(0, count)) m.wounds.value -= damage;
    const survivors = next.filter((m) => m.wounds.value > 0);
    return { members: survivors, killed: next.length - survivors.length, label };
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
