'use strict';

function calculateStandings(records, matches) {
    const statsMap = new Map();
    const validResults = new Set(MATCH_RESULT_VALUES);

    records.forEach(p => {
        statsMap.set(p.player_id, {
            player_id: p.player_id,
            player_name: p.player_name,
            drop_round: normalizeDropRound(p.drop_round),
            wins: 0,
            draws: 0,
            losses: 0,
            match_points: Number(p.initial_match_points || 0),
            initial_match_points: Number(p.initial_match_points || 0),
            opponents: []
        });
    });

    matches.forEach(match => {
        if (!validResults.has(match.result)) {
            return;
        }

        const p1 = statsMap.get(match.player1_id);
        const p2 = match.player2_id ? statsMap.get(match.player2_id) : null;

        if (!p1) {
            return;
        }

        if (match.is_bye || !p2) {
            // BYEは相手計算に含めない。通常は1勝扱い。
            if (match.result === 'win1') {
                p1.wins += 1;
                p1.match_points += 3;
            } else if (match.result === 'draw') {
                p1.draws += 1;
                p1.match_points += 1;
            } else if (match.result === 'double_loss') {
                p1.losses += 1;
            } else {
                p1.losses += 1;
            }
            return;
        }

        if (match.result === 'win1') {
            p1.wins += 1;
            p1.match_points += 3;
            p2.losses += 1;
        } else if (match.result === 'win2') {
            p2.wins += 1;
            p2.match_points += 3;
            p1.losses += 1;
        } else if (match.result === 'draw') {
            p1.draws += 1;
            p2.draws += 1;
            p1.match_points += 1;
            p2.match_points += 1;
        } else if (match.result === 'double_loss') {
            p1.losses += 1;
            p2.losses += 1;
        }

        p1.opponents.push(match.player2_id);
        p2.opponents.push(match.player1_id);
    });

    const mwpMap = new Map();
    statsMap.forEach((s, id) => {
        const totalMatches = s.wins + s.draws + s.losses;
        const rawMwp = totalMatches > 0 ? ((s.wins * 3) + s.draws) / (totalMatches * 3) : 0;
        mwpMap.set(id, Math.max(OMW_FLOOR, rawMwp));
    });

    const standings = [];
    statsMap.forEach(s => {
        const omw = s.opponents.length > 0
            ? s.opponents.reduce((sum, oppId) => sum + (mwpMap.get(oppId) ?? OMW_FLOOR), 0) / s.opponents.length
            : OMW_FLOOR;

        standings.push({
            player_id: s.player_id,
            player_name: s.player_name,
            drop_round: s.drop_round,
            wins: s.wins,
            draws: s.draws,
            losses: s.losses,
            match_points: s.match_points,
            initial_match_points: s.initial_match_points,
            omw_percent: (omw * 100).toFixed(2)
        });
    });

    standings.sort((a, b) => {
        if (b.match_points !== a.match_points) {
            return b.match_points - a.match_points;
        }
        return Number(b.omw_percent) - Number(a.omw_percent);
    });

    return standings;
}
