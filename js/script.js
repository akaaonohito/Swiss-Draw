'use strict';

const APP_STORAGE_KEY = 'swissdraw_autosave_current';
const SNAPSHOT_PREFIX = 'swissdraw_snapshot_round_';
let storedEventVersion = null;

function escapeCsvField(value) {
    const text = value == null ? '' : String(value);
    if (text.includes('"') || text.includes(',') || text.includes('\n') || text.includes('\r')) {
        return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
}

function rowsToCsv(headers, rows) {
    const headerLine = headers.map(escapeCsvField).join(',');
    const bodyLines = rows.map(row => headers.map(key => escapeCsvField(row[key])).join(','));
    return [headerLine, ...bodyLines].join('\r\n');
}

function downloadCsv(filename, content) {
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        const next = text[i + 1];

        if (inQuotes) {
            if (ch === '"' && next === '"') {
                field += '"';
                i += 1;
            } else if (ch === '"') {
                inQuotes = false;
            } else {
                field += ch;
            }
        } else {
            if (ch === '"') {
                inQuotes = true;
            } else if (ch === ',') {
                row.push(field.trim());
                field = '';
            } else if (ch === '\n') {
                row.push(field.trim());
                rows.push(row);
                row = [];
                field = '';
            } else if (ch === '\r') {
                // ignore CR
            } else {
                field += ch;
            }
        }
    }

    if (field.length > 0 || row.length > 0) {
        row.push(field.trim());
        rows.push(row);
    }

    if (rows.length === 0) {
        return [];
    }

    const headers = rows[0].map(h => h.trim());
    const objects = [];

    for (let i = 1; i < rows.length; i += 1) {
        const cells = rows[i];
        if (cells.every(c => c === '')) {
            continue;
        }

        const obj = {};
        headers.forEach((header, idx) => {
            obj[header] = cells[idx] ?? '';
        });
        objects.push(obj);
    }

    return objects;
}

function normalizeBoolean(value) {
    const text = String(value ?? '').trim().toLowerCase();
    return text === 'true' || text === '1' || text === 'yes';
}

function writeStoredEvent(key, state, round) {
    const payload = JSON.stringify({ savedAt: new Date().toISOString(), round, state });
    localStorage.setItem(key, payload);
    return payload;
}

function importedParticipants(rows) {
    const records = new Map();
    for (const row of rows) {
        const id = String(row.player_id || '').trim();
        const name = String(row.player_name || '').trim();
        if (!id || !name) throw new Error('参加者IDと参加者名を確認してください。');
        if (records.has(id)) throw new Error('参加者IDが重複しています。');
        const start = Number(row.start_round || 1);
        const drop = normalizeDropRound(row.drop_round);
        const points = Number(row.initial_match_points || 0);
        if (!Number.isInteger(start) || start < 1 || start > MAX_ROUNDS ||
            (drop !== null && (drop < 0 || drop > MAX_ROUNDS)) || !Number.isFinite(points) || points < 0) {
            throw new Error('参加者の開始ラウンド・棄権ラウンド・初期付与点を確認してください。');
        }
        records.set(id, { player_id: id, player_name: name, start_round: start, drop_round: drop ?? '',
            initial_match_points: points });
    }
    if (records.size > MAX_PARTICIPANTS) throw new Error('32人以内のデータを取り込んでください。');
    return [...records.values()];
}

function importedMatches(rows, participants) {
    const ids = new Set(participants.map(player => player.player_id));
    const tables = new Set();
    const seats = new Set();
    return rows.map((row, index) => {
        const round = Number(row.round);
        const table = Number(row.table_no || index + 1);
        const first = String(row.player1_id || '').trim();
        const second = String(row.player2_id || '').trim();
        const result = String(row.result || '').trim();
        const results = second ? MATCH_RESULT_VALUES : BYE_RESULT_VALUES;
        if (!Number.isInteger(round) || round < 1 || round > MAX_ROUNDS || !Number.isInteger(table) || table < 1 ||
            !ids.has(first) || (second && (!ids.has(second) || second === first)) || (result && !results.includes(result))) {
            throw new Error('対戦データの' + (index + 1) + '件目を確認してください。参加者データを先に取り込めます。');
        }
        const tableKey = round + '/' + table;
        const firstKey = round + '/' + first;
        const secondKey = round + '/' + second;
        if (tables.has(tableKey) || seats.has(firstKey) || (second && seats.has(secondKey))) {
            throw new Error('同じラウンドに卓番号または参加者の重複があります。');
        }
        tables.add(tableKey);
        seats.add(firstKey);
        if (second) seats.add(secondKey);
        return {
            round, table_no: table, player1_id: first, player2_id: second, result, is_bye: !second,
            player1_forfeit: normalizeBoolean(row.player1_forfeit),
            player2_forfeit: normalizeBoolean(row.player2_forfeit),
            pairing_warning: String(row.pairing_warning || '')
        };
    });
}

function reconstructProgress(event) {
    const rounds = event.matchRecords.map(match => match.round);
    event.completedRounds = [];
    if (!rounds.length) {
        event.phase = 'setup';
        event.currentRound = 1;
        return event;
    }
    event.roundCount = Math.max(event.roundCount || MAX_ROUNDS, ...rounds);
    for (let round = 1; round <= event.roundCount; round += 1) {
        const matches = event.matchRecords.filter(match => match.round === round);
        if (!matches.length || !matches.every(hasResult)) break;
        event.completedRounds.push(round);
    }
    event.phase = 'active';
    event.currentRound = Math.min(event.roundCount, event.completedRounds.length + 1);
    return event;
}

async function importEvent(file, current) {
    const text = await file.text();
    if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text);
        const input = parsed?.state || parsed;
        if (!input || !['participants', 'participantRecords', 'matches', 'matchRecords'].some(key => Array.isArray(input[key]))) {
            throw new Error('参加者または対戦データを含むJSONを選んでください。');
        }
        const next = normalizeEvent(input);
        const hasParticipants = Array.isArray(input.participants) || Array.isArray(input.participantRecords);
        next.participantRecords = importedParticipants(hasParticipants ? next.participantRecords : current.participantRecords);
        next.participants = next.participantRecords.map(player => player.player_name);
        next.matchRecords = importedMatches(next.matchRecords, next.participantRecords);
        return Array.isArray(input.completedRounds) && input.phase ? next : reconstructProgress(next);
    }
    const rows = parseCsv(text);
    const headers = Object.keys(rows[0] || {});
    if (headers.includes('player_id') && headers.includes('player_name') && headers.includes('start_round')) {
        const participantRecords = importedParticipants(rows);
        return { ...emptyEvent(), eventName: current.eventName, participantRecords };
    }
    if (headers.includes('round') && headers.includes('player1_id') && headers.includes('result')) {
        const matchRecords = importedMatches(rows, current.participantRecords);
        return reconstructProgress({ ...current, matchRecords });
    }
    if (headers.length === 1 && headers.includes('player_name')) {
        if (current.phase !== 'setup') throw new Error('名前だけのCSVはイベント開始前に取り込めます。');
        const names = [...new Set(rows.map(row => row.player_name).filter(Boolean))];
        const usedIds = new Set(current.participantRecords.map(player => player.player_id));
        const added = names.filter(name => !current.participantRecords.some(player => player.player_name === name)).map(name => {
            let number = 1;
            while (usedIds.has('P' + String(number).padStart(3, '0'))) number += 1;
            const id = 'P' + String(number).padStart(3, '0');
            usedIds.add(id);
            return { player_id: id, player_name: name, start_round: 1 };
        });
        return { ...current, participantRecords: importedParticipants([...current.participantRecords, ...added]) };
    }
    throw new Error('参加者CSV、対戦CSV、またはイベントのJSONを選んでください。');
}

function exportEvent(state) {
    const participantsHeaders = ['player_id', 'player_name', 'start_round', 'drop_round', 'initial_match_points'];
    const matchesHeaders = ['round', 'table_no', 'player1_id', 'player2_id', 'result', 'player1_forfeit', 'player2_forfeit', 'is_bye', 'pairing_warning'];
    const standingsHeaders = ['player_id', 'player_name', 'wins', 'draws', 'losses', 'match_points', 'omw_percent'];
    downloadCsv('participants.csv', rowsToCsv(participantsHeaders, state.participantRecords));
    setTimeout(() => downloadCsv('matches.csv', rowsToCsv(matchesHeaders, state.matchRecords)), 150);
    setTimeout(() => downloadCsv('standings.csv', rowsToCsv(standingsHeaders,
        calculateStandings(state.participantRecords, state.matchRecords))), 300);
}

window.SwissDrawStorage = {
    multiple: false,
    async get() {
        const raw = localStorage.getItem(APP_STORAGE_KEY);
        storedEventVersion = raw;
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return { state: parsed.state || parsed };
    },
    async save(id, state, { reset = false, snapshots = [] } = {}) {
        if (localStorage.getItem(APP_STORAGE_KEY) !== storedEventVersion) {
            const error = new Error('別のタブで更新されました。最新データを読み込んでください。');
            error.status = 409;
            throw error;
        }
        if (reset) {
            localStorage.removeItem(APP_STORAGE_KEY);
            storedEventVersion = null;
            Object.keys(localStorage).filter(key => key.startsWith(SNAPSHOT_PREFIX))
                .forEach(key => localStorage.removeItem(key));
            return;
        }
        try {
            storedEventVersion = writeStoredEvent(APP_STORAGE_KEY, state);
            for (const round of snapshots) writeStoredEvent(SNAPSHOT_PREFIX + round, state, round);
        } catch {
            throw new Error('このブラウザに保存できませんでした。');
        }
    },
    import: importEvent,
    export: exportEvent
};
