/* Module worker for bot moves. Protocol (spec §5):
   in:  {type:'think', gen:number, fen:string, skill?:object}
   out: {type:'move', gen, uci, scoreCp, depth, ms} | {type:'error', gen, message} */
import { parseFen, typeOf } from './board.js';
import { applySkill, searchBest, SKILL_DEFAULTS } from './search.js';

/**
 * Handle one protocol message: search the position and post the chosen move.
 *
 * @param {object} event - message event whose data carries the protocol payload
 * @returns {void}
 */
self.addEventListener('message', (event) => {
    const data = event.data;

    if (data.type !== 'think') {
        return;
    }

    try {
        const state = parseFen(data.fen);
        const skill = { ...SKILL_DEFAULTS, ...data.skill };
        const result = searchBest(state, { budgetMs: skill.budgetMs });
        const move = applySkill(result.root, skill);
        let uci = null;

        if (move !== null) {
            const files = 'abcdefgh';
            const promo = move.promo === 0 ? '' : 'nbrq'[typeOf(move.promo) - 2];

            uci = `${files[move.from & 7]}${1 + (move.from >> 3)}${files[move.to & 7]}${1 + (move.to >> 3)}${promo}`;
        }

        self.postMessage({
            type: 'move',
            gen: data.gen,
            uci,
            scoreCp: result.scoreCp,
            depth: result.depth,
            ms: result.ms,
        });
    } catch (err) {
        self.postMessage({ type: 'error', gen: data.gen, message: String(err) });
    }
});
