// Morale and promoted leaders.
import { check, done } from './harness.mjs';
import { SUPPRESSION_MODIFIER, escalate, halfAttackers, leaderOf, mergeOwed, moraleDue, moraleOutcome, moraleTarget, statusOf, troopCrit } from '../src/module/rules/morale.mjs';
import { applyMobHit } from '../src/module/rules/mob.mjs';

const m = (type, extra = {}) => ({ type, ...extra });
check('promoted leader beats an Elite', leaderOf([m('elite'), m('troop', { leader: true })]), { index: 1, alive: true });
check('auto leader is the best living Master/Elite', leaderOf([m('troop'), m('elite'), m('master'), m('master', { dead: true })]), { index: 2, alive: true });
check('a dead promoted leader stays the leader, dead', leaderOf([m('elite'), m('troop', { leader: true, dead: true })]), { index: 1, alive: false });
check('no leader among troops', leaderOf([m('troop'), m('troop')]), null);

check('no morale below the threshold', moraleDue({ start: 8, living: 7 }).due, false);
check('25% lost owes a test with no penalty', moraleDue({ start: 8, living: 6 }), { due: true, lostPct: 25, steps: 1, modifier: 0 });
check('each further full 25% is -10', moraleDue({ start: 8, living: 2 }).modifier, -20);
check('leader death adds -10 and forces a test', moraleDue({ start: 20, living: 19, leaderDied: true }), { due: true, lostPct: 5, steps: 0, modifier: -10 });
check('owed tests keep the worst modifier', mergeOwed({ modifier: -10 }, { modifier: 0, leaderDied: true }).modifier, -10);

check('leader target adds 10 per Fear', moraleTarget({ leader: { command: 40, fear: 2 } }).base, 60);
check('no leader uses the best Willpower', moraleTarget({ willpowers: [30, 45, 35] }).base, 45);

check('outcomes by degrees of failure', [moraleOutcome(true, 0), moraleOutcome(false, 1), moraleOutcome(false, 2), moraleOutcome(false, 3)], ['pass', 'pinned', 'pinned', 'routed']);
check('routed is never downgraded to pinned', [escalate('routed', 'pinned'), escalate('pinned', 'routed')], ['routed', 'routed']);
check('status reads routed before pinned', statusOf(new Set(['pinned', 'routed'])), 'routed');
check('pinned groups fire half, at least one', [halfAttackers(1), halfAttackers(5), halfAttackers(6)], [1, 2, 3]);
check('suppressing fire pinning modifiers', [SUPPRESSION_MODIFIER['Suppressing Fire - Semi'], SUPPRESSION_MODIFIER['Suppressing Fire - Full'], SUPPRESSION_MODIFIER.Overwatch], [-10, -20, 0]);

const t = (o) => troopCrit({ actorType: 'npc', npcType: 'troop', isMob: false, critical: 6, threshold: 5, ...o });
check('Troop at or over the threshold is slain', t({}), { slain: true, text: 'Troop slain: critical 6 >= 5' });
check('Troop under the threshold survives', t({ critical: 3 }).slain, false);
check('Elites, mobs, and a zero threshold are exempt', [t({ npcType: 'elite' }), t({ isMob: true }), t({ threshold: 0 })], [null, null, null]);

const body = (value, extra = {}) => ({ token: {}, wounds: { value, max: 10 }, ...extra });
const noRoll = async () => 1;
let r = await applyMobHit([body(3), body(3, { leader: true }), body(3)], 9, [], noRoll, { leader: 1 });
check('an undirected hit spares the leader', [r.leaderKilled, r.members.some((x) => x.leader)], [false, true]);
r = await applyMobHit([body(3), body(3, { leader: true }), body(3)], 9, [], noRoll, { leader: 1, direct: true });
check('a directed hit kills the leader', [r.leaderKilled, r.members.length], [true, 2]);
r = await applyMobHit([body(3, { leader: true }), body(3)], 9, [], noRoll, { leader: 0 });
r = await applyMobHit(r.members, 9, [], noRoll, { leader: 0 });
check('the leader dies last', r.leaderKilled, true);

done();
