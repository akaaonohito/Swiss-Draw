const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const path = require('node:path');

const context = vm.createContext({});
const code = readFileSync(path.join(__dirname, '../swiss-draw-wp/assets/pairings.js'), 'utf8');
vm.runInContext(code, context);
const { maximumMatchingSize, planSwissPairings, pairingHistory, pairingWarning } = context;

function match(round, first, second) {
    return { round, player1_id: first, player2_id: second };
}

function repeatCount(pairs, history) {
    return pairs.filter(([first, second]) => pairingWarning(first, second, history) === 'rematch').length;
}

test('keeps the first tables from forcing an avoidable rematch at the last table', () => {
    const history = pairingHistory(2, [match(1, 'C', 'D')]);
    const scores = new Map([['A', 9], ['B', 6], ['C', 3], ['D', 0]]);
    const pairs = planSwissPairings(['A', 'B', 'C', 'D'], scores, history);
    assert.equal(repeatCount(pairs, history), 0);
    assert.equal(pairs[0].join(','), 'A,C');
});

test('chooses a different bye when the lowest-scored player would force a rematch', () => {
    const history = pairingHistory(2, [match(1, 'A', 'B'), match(1, 'C', '')]);
    const scores = new Map([['A', 6], ['B', 3], ['C', 0]]);
    const pairs = planSwissPairings(['A', 'B', 'C'], scores, history);
    assert.equal(pairs.at(-1).join(','), 'B,');
    assert.equal(repeatCount(pairs, history), 0);
});

test('makes the minimum number of rematches when a repeat is unavoidable', () => {
    const history = pairingHistory(3, [match(1, 'A', 'B'), match(1, 'C', 'D'), match(2, 'A', 'C'), match(2, 'B', 'C')]);
    const scores = new Map();
    const pairs = planSwissPairings(['A', 'B', 'C', 'D'], scores, history);
    assert.equal(repeatCount(pairs, history), 1);
    assert.equal(new Set(pairs.flat()).size, 4);
});

test('retains existing tables when a late entry can be added without a repeat', () => {
    const history = pairingHistory(2, [match(1, 'A', 'C'), match(1, 'B', 'D')]);
    const scores = new Map([['A', 3], ['B', 1], ['C', 3], ['D', 1], ['E', 0]]);
    const previous = [['A', 'B'], ['C', 'D']];
    const pairs = planSwissPairings(['A', 'B', 'C', 'D', 'E'], scores, history, previous);
    assert.equal(pairs.map(pair => pair.join(',')).join('/'), 'A,B/C,D/E,');
});

test('agrees with exhaustive matching on small graphs, including odd cycles', () => {
    function exhaustive(players, canPlay) {
        if (players.length < 2) return 0;
        const [first, ...rest] = players;
        return Math.max(exhaustive(rest, canPlay), ...rest.filter(second => canPlay(first, second))
            .map(second => 1 + exhaustive(rest.filter(id => id !== second), canPlay)));
    }
    let seed = 35;
    for (let iteration = 0; iteration < 160; iteration += 1) {
        const players = Array.from({ length: 3 + iteration % 6 }, (_, index) => index);
        const edges = new Set();
        for (const first of players) {
            for (const second of players.slice(first + 1)) {
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                if (seed / 2 ** 32 < (iteration % 9) / 10) edges.add(first + ',' + second);
            }
        }
        const canPlay = (first, second) => edges.has(Math.min(first, second) + ',' + Math.max(first, second));
        assert.equal(maximumMatchingSize(players, canPlay), exhaustive(players, canPlay), 'graph ' + iteration);
    }
});

test('pairs 32 players for five rounds with unique opponents', () => {
    const players = Array.from({ length: 32 }, (_, index) => 'p' + index);
    const matches = [];
    const scores = new Map();
    for (let round = 1; round <= 5; round += 1) {
        const history = pairingHistory(round, matches);
        const pairs = planSwissPairings(players, scores, history);
        assert.equal(pairs.length, 16);
        assert.equal(new Set(pairs.flat()).size, 32);
        assert.equal(repeatCount(pairs, history), 0);
        pairs.forEach(([first, second], index) => {
            matches.push(match(round, first, second));
            const winner = index % 2 === 0 ? first : second;
            scores.set(winner, (scores.get(winner) || 0) + 3);
        });
    }
});
