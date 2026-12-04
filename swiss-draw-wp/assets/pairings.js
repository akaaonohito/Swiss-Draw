'use strict';

// Edmonds' blossom algorithm finds a maximum matching in the graph of first-time opponents.
function maximumMatchingSize(players, canPlay) {
    const count = players.length;
    const edges = players.map(player => players.flatMap((opponent, index) =>
        player !== opponent && canPlay(player, opponent) ? [index] : []));
    const mate = Array(count).fill(-1);

    function augment(root) {
        const parent = Array(count).fill(-1);
        const base = Array.from({ length: count }, (_, index) => index);
        const queued = Array(count).fill(false);
        const queue = [root];
        queued[root] = true;

        function commonBase(left, right) {
            const ancestors = new Set();
            while (true) {
                left = base[left];
                ancestors.add(left);
                if (mate[left] === -1) break;
                left = parent[mate[left]];
            }
            while (!ancestors.has(base[right])) right = parent[mate[base[right]]];
            return base[right];
        }

        function markPath(vertex, ancestor, child, blossom) {
            while (base[vertex] !== ancestor) {
                blossom[base[vertex]] = true;
                blossom[base[mate[vertex]]] = true;
                parent[vertex] = child;
                child = mate[vertex];
                vertex = parent[mate[vertex]];
            }
        }

        for (let head = 0; head < queue.length; head += 1) {
            const vertex = queue[head];
            for (const neighbor of edges[vertex]) {
                if (base[vertex] === base[neighbor] || mate[vertex] === neighbor) continue;
                if (neighbor === root || (mate[neighbor] !== -1 && parent[mate[neighbor]] !== -1)) {
                    const ancestor = commonBase(vertex, neighbor);
                    const blossom = Array(count).fill(false);
                    markPath(vertex, ancestor, neighbor, blossom);
                    markPath(neighbor, ancestor, vertex, blossom);
                    for (let index = 0; index < count; index += 1) {
                        if (!blossom[base[index]]) continue;
                        base[index] = ancestor;
                        if (!queued[index]) {
                            queued[index] = true;
                            queue.push(index);
                        }
                    }
                } else if (parent[neighbor] === -1) {
                    parent[neighbor] = vertex;
                    if (mate[neighbor] === -1) {
                        let end = neighbor;
                        while (end !== -1) {
                            const previous = parent[end];
                            const next = mate[previous];
                            mate[end] = previous;
                            mate[previous] = end;
                            end = next;
                        }
                        return true;
                    }
                    queued[mate[neighbor]] = true;
                    queue.push(mate[neighbor]);
                }
            }
        }
        return false;
    }

    let size = 0;
    for (let index = 0; index < count; index += 1) {
        if (mate[index] === -1 && augment(index)) size += 1;
    }
    return size;
}

function pairKey(first, second) {
    return JSON.stringify([first, second].sort());
}

function pairingHistory(round, matches) {
    const pairs = new Set();
    const byes = new Map();
    for (const match of matches) {
        if (match.round >= round) continue;
        if (match.player2_id) {
            pairs.add(pairKey(match.player1_id, match.player2_id));
        } else {
            byes.set(match.player1_id, (byes.get(match.player1_id) || 0) + 1);
        }
    }
    return { pairs, byes };
}

function pairingWarning(first, second, history) {
    if (!second) return history.byes.has(first) ? 'repeat_bye' : '';
    return history.pairs.has(pairKey(first, second)) ? 'rematch' : '';
}

function planSwissPairings(players, points, history, previousPairs = []) {
    const score = id => points.get(id) || 0;
    const canPlay = (first, second) => !history.pairs.has(pairKey(first, second));
    let remaining = [...players];
    for (let index = remaining.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(Math.random() * (index + 1));
        [remaining[index], remaining[swap]] = [remaining[swap], remaining[index]];
    }
    remaining.sort((first, second) => score(second) - score(first));

    let bye = '';
    let bestSize = -1;
    if (remaining.length % 2) {
        const possibleByes = [...remaining].sort((first, second) =>
            (history.byes.get(first) || 0) - (history.byes.get(second) || 0) || score(first) - score(second));
        for (const player of possibleByes) {
            const size = maximumMatchingSize(remaining.filter(id => id !== player), canPlay);
            if (size > bestSize) {
                bye = player;
                bestSize = size;
            }
            if (size === (remaining.length - 1) / 2) break;
        }
        remaining = remaining.filter(id => id !== bye);
    } else {
        bestSize = maximumMatchingSize(remaining, canPlay);
    }

    const pairs = [];
    // Keep existing tables when changing attendance, provided the minimum rematch count is preserved.
    for (const [first, second] of previousPairs) {
        if (!second || !remaining.includes(first) || !remaining.includes(second)) continue;
        const rest = remaining.filter(id => id !== first && id !== second);
        const newPair = Number(canPlay(first, second));
        if (newPair + maximumMatchingSize(rest, canPlay) !== bestSize) continue;
        pairs.push([first, second]);
        remaining = rest;
        bestSize -= newPair;
    }

    // Keep the closest score opponent that still permits the optimal number of new pairings.
    while (remaining.length) {
        const [first, ...opponents] = remaining;
        for (const second of opponents) {
            const rest = opponents.filter(id => id !== second);
            const newPair = Number(canPlay(first, second));
            if (newPair + maximumMatchingSize(rest, canPlay) !== bestSize) continue;
            pairs.push([first, second]);
            remaining = rest;
            bestSize -= newPair;
            break;
        }
    }
    if (bye) pairs.push([bye, '']);
    return pairs;
}
