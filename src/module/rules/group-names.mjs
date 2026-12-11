// Collective names for NPC groups and mobs: "Gaggle of Militia".

export const COLLECTIVE_NOUNS = [
    'Mob', 'Gaggle', 'Pack', 'Squad', 'Rabble', 'Knot', 'Cluster', 'Band', 'Gang', 'Throng',
    'Host', 'Cadre', 'Detachment', 'Swarm', 'Horde', 'Huddle', 'Mass', 'Crowd', 'Brood',
];
export const SMALL_NOUNS = ['Knot', 'Band', 'Squad', 'Huddle', 'Gaggle'];
export const BIG_NOUNS = ['Horde', 'Host', 'Throng', 'Swarm', 'Mass'];
export const SMALL_MAX = 4;
export const BIG_MIN = 10;
const UNCOUNTABLE = ['militia', 'staff', 'personnel'];

export function pluralize(name) {
    const base = String(name).replace(/\s*\([^)]*\)/g, '').trim() || String(name);
    const words = base.split(/\s+/);
    const last = words.pop();
    const lower = last.toLowerCase();
    let plural = last;
    if (UNCOUNTABLE.includes(lower)) plural = last;
    else if (/[^aeiou]y$/i.test(last)) plural = `${last.slice(0, -1)}ies`;
    else if (/(s|x|ch|sh)$/i.test(last)) plural = `${last}es`;
    else if (/man$/i.test(last)) plural = `${last.slice(0, -3)}men`;
    else plural = `${last}s`;
    return [...words, plural].join(' ');
}

export function nounPool(count) {
    if (count <= SMALL_MAX) return SMALL_NOUNS;
    if (count >= BIG_MIN) return BIG_NOUNS;
    return COLLECTIVE_NOUNS;
}

export function collectiveName(actorName, count, rng = Math.random) {
    const pool = nounPool(count);
    return `${pool[Math.floor(rng() * pool.length)]} of ${pluralize(actorName)}`;
}
