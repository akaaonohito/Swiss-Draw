// ========== Data Model ==========
const OMW_FLOOR = 0.33;
const MAX_PARTICIPANTS = 32;
const MAX_ROUNDS = 5;

let participants = []; // legacy UI list (names)
let participantRecords = []; // { player_id, player_name, start_round, drop_round, initial_match_points }
let lateEntries = [];
let matchRecords = []; // { round, table_no, player1_id, player2_id, result, player1_forfeit, player2_forfeit, is_bye }

// ========== DOM ==========
const registerBtn = document.getElementById('register-btn');
const resetBtn = document.getElementById('reset-btn');
const startBtn = document.getElementById('start-btn');
const participantInput = document.getElementById('participant-input');
const participantList = document.getElementById('participant-list');
const participantCount = document.getElementById('participant-count');

const addLateEntryBtn = document.getElementById('add-late-entry-btn');
const lateEntryNameInput = document.getElementById('late-entry-name');
const lateEntryRoundInput = document.getElementById('late-entry-round');
const lateEntryPointsInput = document.getElementById('late-entry-points');
const lateEntryList = document.getElementById('late-entry-list');

const generateMatchupsBtn = document.getElementById('generate-matchups-btn');
const quickEditMatchupsBtn = document.getElementById('edit-matchups-btn');
const editRoundSelect = document.getElementById('edit-round-select');
const saveEditsBtn = document.getElementById('save-edits-btn');
const cancelEditsBtn = document.getElementById('cancel-edits-btn');
const editMatchTable = document.getElementById('edit-match-table');

const standingsBody = document.getElementById('standings-body');
const roundTabsContainer = document.getElementById('round-tabs');
const eventNameInput = document.getElementById('event-name-input');
const createEventBtn = document.getElementById('create-event-btn');
const eventList = document.getElementById('event-list');
const activeEventName = document.getElementById('active-event-name');
const saveStatus = document.getElementById('save-status');
const resetPairingsBtn = document.getElementById('reset-pairings-btn');
const deleteEventBtn = document.getElementById('delete-event-btn');

const REST_ROOT = (window.SwissDrawWP?.restUrl || '').replace(/\/$/, '');
const REST_NONCE = window.SwissDrawWP?.nonce || '';
let eventSummaries = [];
let activeEventId = '';
let activeEventLabel = '';
let saveTimer = null;

// ========== Utilities ==========
function normalizeDropRound(value) {
    if (value === '' || value == null) {
        return null;
    }
    const round = Number(value);
    return Number.isFinite(round) ? round : null;
}

function formatDropRoundLabel(dropRound) {
    return dropRound > 0 ? `R${dropRound}後` : 'R1前';
}

function nextPlayerId() {
    const used = new Set(participantRecords.map(p => p.player_id));
    let n = 1;
    while (used.has(`P${String(n).padStart(3, '0')}`)) {
        n += 1;
    }
    return `P${String(n).padStart(3, '0')}`;
}

function buildAppState() {
    return {
        participants: [...participants],
        participantRecords: participantRecords.map(record => ({ ...record })),
        lateEntries: lateEntries.map(entry => ({ ...entry })),
        matchRecords: matchRecords.map(match => ({ ...match })),
        currentRound,
        completedRounds: Array.from(completedRounds)
    };
}

function buildEmptyState() {
    return {
        participants: [],
        participantRecords: [],
        lateEntries: [],
        matchRecords: [],
        currentRound: 1,
        completedRounds: []
    };
}

async function apiRequest(path, options = {}) {
    if (!REST_ROOT) {
        throw new Error('WordPress REST API の設定が見つかりません');
    }

    const response = await fetch(`${REST_ROOT}${path}`, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            'X-WP-Nonce': REST_NONCE,
            ...(options.headers || {})
        }
    });

    const text = await response.text();
    const data = text ? JSON.parse(text) : {};

    if (!response.ok) {
        throw new Error(data.message || '通信に失敗しました');
    }

    return data;
}

function setSaveStatus(text, type = '') {
    if (!saveStatus) {
        return;
    }
    saveStatus.textContent = text;
    saveStatus.className = `save-status ${type}`.trim();
}

function setActiveEventMeta(id, name) {
    activeEventId = id || '';
    activeEventLabel = name || '';
    if (activeEventName) {
        activeEventName.textContent = activeEventLabel || '未選択';
    }
    if (resetPairingsBtn) {
        resetPairingsBtn.disabled = !activeEventId;
    }
    if (deleteEventBtn) {
        deleteEventBtn.disabled = !activeEventId;
    }
    renderEventList();
}

function renderEventList() {
    if (!eventList) {
        return;
    }

    if (eventSummaries.length === 0) {
        eventList.innerHTML = '<p class="empty-message">イベントを作成してください</p>';
        return;
    }

    eventList.innerHTML = eventSummaries.map(event => {
        const active = event.id === activeEventId ? ' active' : '';
        const updated = event.updatedAt ? event.updatedAt.replace('T', ' ') : '-';
        return `
            <button type="button" class="event-item${active}" data-event-id="${event.id}">
                <span class="event-item-name">${event.name}</span>
                <span class="event-item-meta">${event.participantCount || 0}人 / R${event.currentRound || 1} / 更新: ${updated}</span>
            </button>
        `;
    }).join('');

    eventList.querySelectorAll('.event-item').forEach(button => {
        button.addEventListener('click', () => selectEvent(button.getAttribute('data-event-id')));
    });
}

async function loadEventSummaries() {
    const data = await apiRequest('/events');
    eventSummaries = data.events || [];
    renderEventList();
}

async function selectEvent(eventId) {
    if (!eventId) {
        return;
    }

    try {
        setSaveStatus('読み込み中', 'saving');
        const event = await apiRequest(`/events/${eventId}`);
        applyAppState(event.state || buildEmptyState());
        setActiveEventMeta(event.id, event.name);
        refreshUiFromState();
        switchToRound(currentRound);
        setSaveStatus('保存済み', 'saved');
    } catch (err) {
        alert(`イベントの読み込みに失敗しました: ${err.message}`);
        setSaveStatus('エラー', 'error');
    }
}

function applyAppState(state = {}) {
    participants = Array.isArray(state.participants)
        ? state.participants.map(name => String(name))
        : [];
    participantRecords = Array.isArray(state.participantRecords)
        ? state.participantRecords.map(record => ({ ...record }))
        : [];
    lateEntries = Array.isArray(state.lateEntries)
        ? state.lateEntries.map(entry => ({ ...entry }))
        : [];
    matchRecords = Array.isArray(state.matchRecords)
        ? state.matchRecords.map(match => ({ ...match }))
        : [];
    currentRound = Math.max(1, Math.min(MAX_ROUNDS, Number(state.currentRound) || 1));
    completedRounds.clear();
    if (Array.isArray(state.completedRounds)) {
        state.completedRounds.forEach(round => {
            const normalized = Number(round);
            if (normalized >= 1 && normalized <= MAX_ROUNDS) {
                completedRounds.add(normalized);
            }
        });
    }

    if (participantRecords.length > 0) {
        participantRecords = participantRecords.map(record => ({
            ...record,
            drop_round: normalizeDropRound(record.drop_round) ?? '',
            initial_match_points: Number(record.initial_match_points || 0)
        }));
        participants = participantRecords.map(p => p.player_name);
        lateEntries = participantRecords
            .filter(p => Number(p.start_round) > 1)
            .map(p => ({
                name: p.player_name,
                round: Number(p.start_round),
                initial_match_points: Number(p.initial_match_points || 0)
            }));
    }
}

function refreshUiFromState() {
    if (editRoundSelect) {
        editRoundSelect.value = String(currentRound);
    }
    updateParticipantList();
    updateLateEntryList();
    renderRound1Table();
    updateStandingsTable();
    renderEditMatchTable(currentRound);
    startBtn.disabled = participants.length < 3;
}

function resetAppState() {
    participants = [];
    participantRecords = [];
    lateEntries = [];
    matchRecords = [];
    currentRound = 1;
    completedRounds.clear();
    participantInput.value = '';
    lateEntryNameInput.value = '';
    lateEntryRoundInput.value = '1';
    lateEntryPointsInput.value = '0';
    refreshUiFromState();
}

function saveAppState() {
    if (!activeEventId) {
        return;
    }
    setSaveStatus('保存中', 'saving');
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(saveCurrentEventNow, 350);
}

function saveRoundSnapshot(round) {
    saveAppState();
}

async function saveCurrentEventNow() {
    if (!activeEventId) {
        return;
    }

    try {
        const event = await apiRequest(`/events/${activeEventId}`, {
            method: 'PUT',
            body: JSON.stringify({
                name: activeEventLabel,
                state: buildAppState()
            })
        });
        const index = eventSummaries.findIndex(item => item.id === event.id);
        const summary = {
            id: event.id,
            name: event.name,
            createdAt: event.createdAt,
            updatedAt: event.updatedAt,
            participantCount: event.state?.participantRecords?.length || 0,
            currentRound: event.state?.currentRound || 1
        };
        if (index >= 0) {
            eventSummaries[index] = summary;
        }
        renderEventList();
        setSaveStatus('保存済み', 'saved');
    } catch (err) {
        console.warn('自動保存に失敗しました', err);
        setSaveStatus('保存失敗', 'error');
    }
}

function clearStoredHistory() {
    saveAppState();
}

function syncParticipantsFromRecords() {
    participants = participantRecords.map(p => p.player_name);

    lateEntries = participantRecords
        .filter(p => Number(p.start_round) > 1)
        .map(p => ({
            name: p.player_name,
            round: Number(p.start_round),
            initial_match_points: Number(p.initial_match_points || 0)
        }));

    updateParticipantList();
    updateLateEntryList();
    renderRound1Table();
    updateStandingsTable();

    startBtn.disabled = participants.length < 3;
}

function ensureParticipantRecord(name, startRound = 1, initialMatchPoints = 0) {
    const existing = participantRecords.find(p => p.player_name === name);
    if (existing) {
        existing.start_round = Number(existing.start_round || 1);
        existing.initial_match_points = Number(existing.initial_match_points || 0);
        return existing;
    }

    const record = {
        player_id: nextPlayerId(),
        player_name: name,
        start_round: startRound,
        drop_round: '',
        initial_match_points: Number(initialMatchPoints || 0)
    };
    participantRecords.push(record);
    return record;
}

function calculateStandings(records, matches) {
    const statsMap = new Map();
    const validResults = new Set(['win1', 'win2', 'draw', 'double_loss']);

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

function updateStandingsTable() {
    if (!standingsBody) {
        return;
    }

    const standings = calculateStandings(participantRecords, matchRecords);

    if (standings.length === 0) {
        standingsBody.innerHTML = `
            <tr>
                <td colspan="7" class="empty-message">順位データがありません</td>
            </tr>
        `;
        return;
    }

    standingsBody.innerHTML = standings.map((row, index) => {
        const matchSummary = `${row.wins}/${row.draws}/${row.losses}`;
        const adjustmentLabel = row.initial_match_points > 0 ? ` <span class="standings-adjustment">初期+${row.initial_match_points}pt</span>` : '';
        const dropLabel = row.drop_round !== null && row.drop_round !== undefined
            ? ` <span class="standings-adjustment">棄権: ${formatDropRoundLabel(row.drop_round)}</span>`
            : '';
        return `
            <tr>
                <td>${index + 1}</td>
                <td>${row.player_name}${adjustmentLabel}${dropLabel}</td>
                <td>${row.match_points}</td>
                <td>${matchSummary}</td>
                <td>${row.omw_percent}%</td>
                <td>-</td>
                <td>-</td>
            </tr>
        `;
    }).join('');
}

// ========== Page Navigation ==========
document.querySelectorAll('.nav-link').forEach(link => {
    link.addEventListener('click', (e) => {
        e.preventDefault();
        const pageId = link.getAttribute('data-page');
        switchPage(pageId);
    });
});

function switchPage(pageId) {
    document.querySelectorAll('.page').forEach(page => {
        page.classList.remove('active');
    });

    document.querySelectorAll('.nav-link').forEach(link => {
        link.classList.remove('active');
    });

    const targetPage = document.getElementById(pageId);
    if (targetPage) {
        targetPage.classList.add('active');
    }

    const navLink = document.querySelector(`[data-page="${pageId}"]`);
    if (navLink) {
        navLink.classList.add('active');
    }
}

if (createEventBtn) {
    createEventBtn.addEventListener('click', async () => {
        const name = eventNameInput.value.trim();
        if (!name) {
            alert('イベント名を入力してください');
            return;
        }

        try {
            const event = await apiRequest('/events', {
                method: 'POST',
                body: JSON.stringify({
                    name,
                    state: buildEmptyState()
                })
            });
            eventNameInput.value = '';
            await loadEventSummaries();
            await selectEvent(event.id);
            switchPage('registration');
        } catch (err) {
            alert(`イベント作成に失敗しました: ${err.message}`);
        }
    });
}

if (deleteEventBtn) {
    deleteEventBtn.addEventListener('click', async () => {
        if (!activeEventId) {
            return;
        }
        if (!confirm(`「${activeEventLabel}」を削除します。元に戻せません。よろしいですか？`)) {
            return;
        }

        try {
            await apiRequest(`/events/${activeEventId}`, { method: 'DELETE' });
            setActiveEventMeta('', '');
            applyAppState(buildEmptyState());
            refreshUiFromState();
            await loadEventSummaries();
            setSaveStatus('未選択');
            switchPage('events');
        } catch (err) {
            alert(`イベント削除に失敗しました: ${err.message}`);
        }
    });
}

if (resetPairingsBtn) {
    resetPairingsBtn.addEventListener('click', () => {
        if (!activeEventId) {
            return;
        }
        if (!confirm('参加者を残したまま、対戦情報・結果・ラウンド進行をリセットします。よろしいですか？')) {
            return;
        }

        participantRecords = participantRecords.map(record => ({
            ...record,
            start_round: 1,
            drop_round: '',
            initial_match_points: 0
        }));
        matchRecords = [];
        completedRounds.clear();
        currentRound = 1;
        syncParticipantsFromRecords();
        renderEditMatchTable(currentRound);
        saveAppState();
        switchPage('registration');
        alert('参加者を引き継いで対戦情報をリセットしました。参加者の追加・削除後に再開できます。');
    });
}

// ========== Tab Management ==========
document.querySelectorAll('.tab-button').forEach(button => {
    button.addEventListener('click', () => {
        const round = Number(button.getAttribute('data-round'));
        if (!isRoundUnlocked(round)) {
            alert(`ラウンド${round}はまだ開放されていません`);
            return;
        }

        const container = button.closest('.tabs-container');

        if (!container) {
            return;
        }

        container.querySelectorAll('.tab-button').forEach(btn => {
            btn.classList.remove('active');
        });

        container.querySelectorAll('.tab-pane').forEach(pane => {
            pane.classList.remove('active');
        });

        button.classList.add('active');

        const pane = container.querySelector(`.tab-pane[data-round="${round}"]`);
        if (pane) {
            pane.classList.add('active');
        }
    });
});

let currentRound = 1;
const completedRounds = new Set();

function shuffleArray(array) {
    const arr = [...array];
    for (let i = arr.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

function getRoundMatches(round) {
    return matchRecords
        .filter(match => Number(match.round) === Number(round))
        .sort((a, b) => Number(a.table_no) - Number(b.table_no));
}

function hasPlayerMatchRecords(playerId) {
    return matchRecords.some(match => match.player1_id === playerId || match.player2_id === playerId);
}

function hasPlayerMatchInRound(playerId, round) {
    return getRoundMatches(round).some(match => match.player1_id === playerId || match.player2_id === playerId);
}

function getLastCompletedRound() {
    return completedRounds.size > 0 ? Math.max(...completedRounds) : 0;
}

function getActivePlayersForRound(round) {
    return participantRecords.filter(p => {
        const startRound = Number(p.start_round || 1);
        const dropRound = normalizeDropRound(p.drop_round);
        const started = startRound <= round;
        const notDropped = dropRound === null || round <= dropRound;
        return started && notDropped;
    });
}

function getMatchPointsBeforeRound(round) {
    const points = new Map(participantRecords.map(p => [p.player_id, Number(p.initial_match_points || 0)]));

    matchRecords.forEach(match => {
        if (Number(match.round) >= round) {
            return;
        }
        if (!['win1', 'win2', 'draw', 'double_loss'].includes(match.result)) {
            return;
        }

        if (match.result === 'win1') {
            points.set(match.player1_id, (points.get(match.player1_id) ?? 0) + 3);
        } else if (match.result === 'win2') {
            points.set(match.player2_id, (points.get(match.player2_id) ?? 0) + 3);
        } else if (match.result === 'draw') {
            points.set(match.player1_id, (points.get(match.player1_id) ?? 0) + 1);
            if (match.player2_id) {
                points.set(match.player2_id, (points.get(match.player2_id) ?? 0) + 1);
            }
        }
    });

    return points;
}

function pairKey(a, b) {
    return [a, b].sort().join('__');
}

function analyzePriorRounds(round, baseMatches) {
    const playedPairs = new Set();
    const byePlayers = new Set();

    baseMatches.forEach(match => {
        if (Number(match.round) >= round) {
            return;
        }
        if (match.is_bye) {
            byePlayers.add(match.player1_id);
            return;
        }
        if (match.player1_id && match.player2_id) {
            playedPairs.add(pairKey(match.player1_id, match.player2_id));
        }
    });

    return { playedPairs, byePlayers };
}

function annotateRoundWarnings(round, candidateMatches, baseMatches) {
    const { playedPairs, byePlayers } = analyzePriorRounds(round, baseMatches);

    return candidateMatches.map(match => {
        let warning = '';
        if (match.is_bye && byePlayers.has(match.player1_id)) {
            warning = 'repeat_bye';
        } else if (!match.is_bye && playedPairs.has(pairKey(match.player1_id, match.player2_id))) {
            warning = 'rematch';
        }

        return { ...match, pairing_warning: warning };
    });
}

function chooseByePlayer(players, pointsMap, byePlayers) {
    const sorted = [...players].sort((a, b) => {
        const diff = (pointsMap.get(a.player_id) ?? 0) - (pointsMap.get(b.player_id) ?? 0);
        if (diff !== 0) {
            return diff;
        }
        return Math.random() - 0.5;
    });

    return sorted.find(p => !byePlayers.has(p.player_id)) || sorted[0];
}

function generateSwissPairings(round) {
    const activePlayers = getActivePlayersForRound(round);
    if (activePlayers.length < 2) {
        return [];
    }

    const baseMatches = matchRecords.filter(match => Number(match.round) !== round);
    const pointsMap = getMatchPointsBeforeRound(round);
    const { playedPairs, byePlayers } = analyzePriorRounds(round, baseMatches);

    let workingPlayers = shuffleArray(activePlayers).sort((a, b) => {
        return (pointsMap.get(b.player_id) ?? 0) - (pointsMap.get(a.player_id) ?? 0);
    });

    const generated = [];
    let tableNo = 1;
    let byeMatch = null;

    if (workingPlayers.length % 2 === 1) {
        const byePlayer = chooseByePlayer(workingPlayers, pointsMap, byePlayers);
        workingPlayers = workingPlayers.filter(p => p.player_id !== byePlayer.player_id);
        byeMatch = {
            round,
            table_no: 0,
            player1_id: byePlayer.player_id,
            player2_id: '',
            result: 'win1',
            player1_forfeit: false,
            player2_forfeit: false,
            is_bye: true
        };
    }

    while (workingPlayers.length > 1) {
        const player1 = workingPlayers.shift();
        const p1Points = pointsMap.get(player1.player_id) ?? 0;

        const candidates = workingPlayers.map(player2 => {
            const p2Points = pointsMap.get(player2.player_id) ?? 0;
            const rematch = playedPairs.has(pairKey(player1.player_id, player2.player_id));
            return {
                player2,
                rematch,
                pointDiff: Math.abs(p1Points - p2Points)
            };
        });

        candidates.sort((a, b) => {
            if (a.rematch !== b.rematch) {
                return a.rematch ? 1 : -1;
            }
            if (a.pointDiff !== b.pointDiff) {
                return a.pointDiff - b.pointDiff;
            }
            return Math.random() - 0.5;
        });

        const chosen = candidates[0];
        const player2 = chosen.player2;
        workingPlayers = workingPlayers.filter(p => p.player_id !== player2.player_id);

        generated.push({
            round,
            table_no: tableNo,
            player1_id: player1.player_id,
            player2_id: player2.player_id,
            result: '',
            player1_forfeit: false,
            player2_forfeit: false,
            is_bye: false,
            pairing_warning: chosen.rematch ? 'rematch' : ''
        });
        tableNo += 1;
    }

    if (byeMatch) {
        byeMatch.table_no = tableNo;
        generated.push(byeMatch);
    }

    return annotateRoundWarnings(round, generated, baseMatches);
}

function replaceRoundMatches(round, newMatches) {
    matchRecords = [
        ...matchRecords.filter(match => Number(match.round) !== Number(round)),
        ...newMatches
    ];
}

function hasLaterRoundMatches(round) {
    return matchRecords.some(match => Number(match.round) > Number(round));
}

function saveRoundResult(round, tableNo, result) {
    const target = matchRecords.find(
        match => Number(match.round) === Number(round) && Number(match.table_no) === Number(tableNo)
    );
    if (!target) {
        return false;
    }

    if (target.result === result) {
        return true;
    }

    if (completedRounds.has(round)) {
        if (!result) {
            alert('完了済みラウンドの結果を未入力には戻せません');
            return false;
        }

        const laterRoundNotice = hasLaterRoundMatches(round)
            ? '\n\n作成済みの後続ラウンド組み合わせは自動変更されません。必要に応じて「組み合わせ編集」で実態に合わせてください。'
            : '';
        const ok = confirm(`ラウンド${round}は完了済みです。結果を修正すると順位表と以降ラウンドの表示ポイントが再計算されます。${laterRoundNotice}\n\nこの結果を修正しますか？`);
        if (!ok) {
            return false;
        }
    }

    target.result = result;
    updateStandingsTable();
    renderAllRoundPanes();
    saveAppState();
    return true;
}

function isRoundUnlocked(round) {
    if (round <= 1) {
        return true;
    }
    if (completedRounds.has(round - 1)) {
        return true;
    }
    if (currentRound >= round) {
        return true;
    }
    return getRoundMatches(round).length > 0;
}

function isRoundComplete(round) {
    const matches = getRoundMatches(round);
    if (matches.length === 0) {
        return false;
    }
    return matches.every(match => ['win1', 'win2', 'draw', 'double_loss'].includes(match.result));
}

function getRoundStatus(round) {
    if (completedRounds.has(round)) {
        return { className: 'completed', label: '完了' };
    }
    if (!isRoundUnlocked(round)) {
        return { className: 'locked', label: '未開放' };
    }
    if (round === currentRound) {
        return { className: 'pending', label: '進行中' };
    }
    return { className: 'pending', label: '準備中' };
}

function switchToRound(round) {
    const targetRound = Math.max(1, Math.min(MAX_ROUNDS, Number(round)));
    const tab = document.querySelector(`#round-tabs .tab-button[data-round="${targetRound}"]`);
    if (tab) {
        tab.click();
    }
}

function renderRoundPane(round) {
    const roundPane = document.querySelector(`#matchups .tab-pane[data-round="${round}"]`);
    if (!roundPane) {
        return;
    }

    const status = getRoundStatus(round);
    const matches = getRoundMatches(round);
    const pointsMap = getMatchPointsBeforeRound(round);
    const correctionNotice = completedRounds.has(round)
        ? '<p class="round-correction-note">完了済みラウンドです。結果は修正できますが、作成済みの後続ラウンド組み合わせは自動変更されません。</p>'
        : '';

    if (!isRoundUnlocked(round)) {
        roundPane.innerHTML = `
            <div class="round-info">
                <h3>ラウンド ${round}</h3>
                <p class="round-status">ステータス: <span class="status-badge ${status.className}">${status.label}</span></p>
            </div>
            <p class="empty-message">ラウンド${round - 1}が完了すると開放されます</p>
        `;
        return;
    }

    const rowsHtml = matches.length === 0
        ? `
            <tr>
                <td colspan="7" class="empty-message">「自動組み合わせ生成」を押してラウンド${round}を作成してください</td>
            </tr>
        `
        : matches.map(match => {
            const p1 = participantRecords.find(p => p.player_id === match.player1_id);
            const p2 = participantRecords.find(p => p.player_id === match.player2_id);
            const p1Name = p1 ? p1.player_name : '-';
            const p2Name = match.is_bye ? 'BYE' : (p2 ? p2.player_name : '-');
            const p1Points = p1 ? (pointsMap.get(p1.player_id) ?? 0) : 0;
            const p2Points = p2 ? (pointsMap.get(p2.player_id) ?? 0) : 0;
            const p1Label = p1
                ? `<span class="player-name">${p1Name}</span><span class="player-points">${p1Points}pt</span>`
                : p1Name;
            const p2Label = match.is_bye
                ? p2Name
                : (p2
                    ? `<span class="player-name">${p2Name}</span><span class="player-points">${p2Points}pt</span>`
                    : p2Name);
            const hasResult = ['win1', 'win2', 'draw', 'double_loss'].includes(match.result);
            const resultStateClass = hasResult ? 'result-entered' : 'result-pending';
            const warningClass = match.pairing_warning === 'rematch'
                ? 'warning-rematch'
                : (match.pairing_warning === 'repeat_bye' ? 'warning-repeat-bye' : '');
            const warningLabel = match.pairing_warning === 'rematch'
                ? '<span class="pairing-warning">再戦警告</span>'
                : (match.pairing_warning === 'repeat_bye' ? '<span class="pairing-warning">BYE重複警告</span>' : '');

            return `
                <tr data-table-no="${match.table_no}" class="${[warningClass, resultStateClass].filter(Boolean).join(' ')}">
                    <td>${match.table_no}</td>
                    <td class="player-cell">${p1Label}</td>
                    <td class="forfeit-cell">-</td>
                    <td class="score-cell">${match.is_bye ? getByeResultLabel(match.result) : '-'}</td>
                    <td class="player-cell">${p2Label}</td>
                    <td class="forfeit-cell">-</td>
                    <td class="result-cell">
                        ${buildResultSelectHtml(round, match)}
                        ${warningLabel}
                    </td>
                </tr>
            `;
        }).join('');

    roundPane.innerHTML = `
        <div class="round-info">
            <h3>ラウンド ${round}</h3>
            <p class="round-status">ステータス: <span class="status-badge ${status.className}">${status.label}</span></p>
        </div>
        ${correctionNotice}

        <div class="match-table-wrapper">
            <table class="match-table">
                <thead>
                    <tr>
                        <th>試合</th>
                        <th>プレイヤー1</th>
                        <th>棄権</th>
                        <th>スコア</th>
                        <th>プレイヤー2</th>
                        <th>棄権</th>
                        <th>結果入力</th>
                    </tr>
                </thead>
                <tbody>
                    ${rowsHtml}
                </tbody>
            </table>
        </div>

        <div class="round-actions">
            <button class="btn btn-secondary round-edit-btn" data-round="${round}">ラウンドを編集</button>
            <button class="btn btn-success round-complete-btn" data-round="${round}" ${completedRounds.has(round) ? 'disabled' : ''}>このラウンドを完了</button>
        </div>
    `;

    roundPane.querySelectorAll('.result-select').forEach(select => {
        select.addEventListener('change', () => {
            const selectedRound = Number(select.getAttribute('data-round'));
            const tableNo = Number(select.getAttribute('data-table-no'));
            const previousValue = select.getAttribute('data-current-result') || '';
            const saved = saveRoundResult(selectedRound, tableNo, select.value);
            if (!saved) {
                select.value = previousValue;
                return;
            }
            select.setAttribute('data-current-result', select.value);
            const hasResult = ['win1', 'win2', 'draw', 'double_loss'].includes(select.value);
            select.classList.toggle('result-entered', hasResult);
            select.classList.toggle('result-pending', !hasResult);
            const row = select.closest('tr');
            row?.classList.toggle('result-entered', hasResult);
            row?.classList.toggle('result-pending', !hasResult);
        });
    });

    const completeBtn = roundPane.querySelector('.round-complete-btn');
    if (completeBtn) {
        completeBtn.addEventListener('click', () => completeRound(round));
    }

    const editBtn = roundPane.querySelector('.round-edit-btn');
    if (editBtn) {
        editBtn.addEventListener('click', () => {
            switchPage('edit-matchups');
            editRoundSelect.value = String(round);
            renderEditMatchTable(round);
        });
    }
}

function renderAllRoundPanes() {
    for (let round = 1; round <= MAX_ROUNDS; round += 1) {
        renderRoundPane(round);
    }

    if (roundTabsContainer) {
        roundTabsContainer.querySelectorAll('.tab-button').forEach(btn => {
            const round = Number(btn.getAttribute('data-round'));
            btn.classList.toggle('locked-tab', !isRoundUnlocked(round));
        });
    }
}

function renderRound1Table() {
    renderAllRoundPanes();
}

function buildResultSelectHtml(round, match) {
    const currentResult = match.result || '';
    const hasResult = ['win1', 'win2', 'draw', 'double_loss'].includes(currentResult);
    const resultStateClass = hasResult ? 'result-entered' : 'result-pending';

    if (match.is_bye) {
        return `
            <select class="result-select ${resultStateClass}" data-round="${round}" data-table-no="${match.table_no}" data-current-result="${currentResult}">
                <option value="win1" ${match.result === 'win1' ? 'selected' : ''}>不戦勝</option>
                <option value="draw" ${match.result === 'draw' ? 'selected' : ''}>不戦分</option>
                <option value="double_loss" ${match.result === 'double_loss' ? 'selected' : ''}>不戦敗</option>
            </select>
        `;
    }

    return `
        <select class="result-select ${resultStateClass}" data-round="${round}" data-table-no="${match.table_no}" data-current-result="${currentResult}">
            <option value="">未入力</option>
            <option value="win1" ${match.result === 'win1' ? 'selected' : ''}>プレイヤー1勝利</option>
            <option value="win2" ${match.result === 'win2' ? 'selected' : ''}>プレイヤー2勝利</option>
            <option value="draw" ${match.result === 'draw' ? 'selected' : ''}>引き分け</option>
            <option value="double_loss" ${match.result === 'double_loss' ? 'selected' : ''}>両者負け</option>
        </select>
    `;
}

function getByeResultLabel(result) {
    if (result === 'draw') {
        return '不戦分';
    }
    if (result === 'double_loss') {
        return '不戦敗';
    }
    return '不戦勝';
}

function generateRoundMatchups(round) {
    if (getActivePlayersForRound(round).length < 2) {
        alert('組み合わせ生成には2人以上の参加者が必要です');
        return;
    }

    const generated = generateSwissPairings(round);
    replaceRoundMatches(round, generated);
    renderAllRoundPanes();
    updateStandingsTable();
    saveAppState();
}

function completeRound(round) {
    if (!isRoundUnlocked(round)) {
        alert(`ラウンド${round}はまだ開放されていません`);
        return;
    }
    if (!isRoundComplete(round)) {
        alert(`ラウンド${round}の結果をすべて入力してから完了してください`);
        return;
    }

    completedRounds.add(round);
    saveAppState();
    saveRoundSnapshot(round);

    if (round < MAX_ROUNDS) {
        currentRound = Math.max(currentRound, round + 1);
        renderAllRoundPanes();
        switchPage('matchups');
        switchToRound(currentRound);
        saveAppState();
        alert(`ラウンド${round}を完了しました。次はラウンド${currentRound}です。`);
    } else {
        renderAllRoundPanes();
        saveAppState();
        alert('最終ラウンドを完了しました');
    }
}

// ========== Participant Registration ==========
registerBtn.addEventListener('click', () => {
    const input = participantInput.value;
    if (!input.trim()) {
        alert('参加者を入力してください');
        return;
    }

    const newParticipants = input
        .split('\n')
        .map(name => name.trim())
        .filter(name => name.length > 0);

    if (newParticipants.length === 0) {
        alert('有効な参加者名がありません');
        return;
    }

    if (participants.length >= MAX_PARTICIPANTS) {
        alert(`参加者は最大${MAX_PARTICIPANTS}人まで登録できます`);
        return;
    }

    const uniqueCandidates = newParticipants.filter(name => !participants.includes(name));
    if (uniqueCandidates.length === 0) {
        alert('入力された参加者はすべて登録済みです');
        return;
    }

    const remainingSlots = MAX_PARTICIPANTS - participants.length;
    const acceptedNames = uniqueCandidates.slice(0, remainingSlots);

    acceptedNames.forEach(name => {
        participants.push(name);
        ensureParticipantRecord(name, 1);
    });

    updateParticipantList();
    renderRound1Table();
    updateStandingsTable();
    participantInput.value = '';
    saveAppState();

    if (acceptedNames.length < uniqueCandidates.length) {
        alert(`最大${MAX_PARTICIPANTS}人のため、${acceptedNames.length}人のみ追加しました`);
    }

    if (participants.length >= 3) {
        startBtn.disabled = false;
    }
});

resetBtn.addEventListener('click', () => {
    if (confirm('すべての参加者・対戦データを削除してもよろしいですか？')) {
        resetAppState();
        saveAppState();
    }
});

startBtn.addEventListener('click', () => {
    alert(`${participants.length}人の参加者でスイスドロー開始！`);
});

function updateParticipantList() {
    participantCount.textContent = participants.length;

    if (participants.length === 0) {
        participantList.innerHTML = '<p class="empty-message">参加者を登録してください</p>';
        return;
    }

    participantList.innerHTML = participants
        .map((name, index) => {
            const record = participantRecords.find(p => p.player_name === name);
            const dropRound = normalizeDropRound(record?.drop_round);
            const isDropped = dropRound !== null;
            const statusLabel = isDropped ? `<span class="participant-status">棄権: ${formatDropRoundLabel(dropRound)}</span>` : '';
            const dropButton = record
                ? `<button class="drop-btn" data-index="${index}" title="${isDropped ? '棄権を取り消す' : '途中棄権'}">${isDropped ? '復帰' : '棄権'}</button>`
                : '';
            return `
            <div class="participant-item ${isDropped ? 'participant-dropped' : ''}">
                <span class="participant-name">${name}${statusLabel}</span>
                <div class="participant-actions">
                    ${dropButton}
                    <button class="remove-btn" data-index="${index}" title="削除">×</button>
                </div>
            </div>
        `;
        })
        .join('');

    document.querySelectorAll('.participant-item .drop-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const index = Number(btn.getAttribute('data-index'));
            const name = participants[index];
            const record = participantRecords.find(p => p.player_name === name);
            if (!record) {
                return;
            }

            const currentDropRound = normalizeDropRound(record.drop_round);
            if (currentDropRound !== null) {
                record.drop_round = '';
            } else {
                const pairedThisRound = hasPlayerMatchInRound(record.player_id, currentRound);
                const lastActiveRound = pairedThisRound ? currentRound : getLastCompletedRound();
                if (!confirm(`${name}を途中棄権にします。過去の対戦履歴は保持し、ラウンド${lastActiveRound + 1}以降の組み合わせから除外します。よろしいですか？`)) {
                    return;
                }
                record.drop_round = Math.max(0, lastActiveRound);
            }

            updateParticipantList();
            renderRound1Table();
            updateStandingsTable();
            renderEditMatchTable(Number(editRoundSelect?.value || currentRound));
            saveAppState();
        });
    });

    document.querySelectorAll('.participant-item .remove-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const index = Number(btn.getAttribute('data-index'));
            const name = participants[index];
            const record = participantRecords.find(p => p.player_name === name);

            if (record && hasPlayerMatchRecords(record.player_id)) {
                alert('この参加者には対戦履歴があります。履歴を保持するため、削除ではなく「棄権」を使用してください。');
                return;
            }

            participants.splice(index, 1);
            participantRecords = participantRecords.filter(p => p.player_name !== name);

            const remainingIds = new Set(participantRecords.map(p => p.player_id));
            matchRecords = matchRecords.filter(m => remainingIds.has(m.player1_id) && (!m.player2_id || remainingIds.has(m.player2_id)));

            updateParticipantList();
            updateLateEntryList();
            renderRound1Table();
            updateStandingsTable();
            saveAppState();

            if (participants.length < 3) {
                startBtn.disabled = true;
            }
        });
    });
}

// ========== Late Entry ==========
addLateEntryBtn.addEventListener('click', () => {
    const name = lateEntryNameInput.value.trim();
    const round = parseInt(lateEntryRoundInput.value, 10);
    const initialPoints = Number(lateEntryPointsInput.value || 0);

    if (!name) {
        alert('参加者名を入力してください');
        return;
    }

    if (!round || round < 1) {
        alert('有効なラウンド番号を入力してください');
        return;
    }
    if (!Number.isFinite(initialPoints) || initialPoints < 0) {
        alert('初期付与点は0以上の数値で入力してください');
        return;
    }

    if (participants.includes(name) || lateEntries.some(e => e.name === name)) {
        alert('この参加者は既に登録されています');
        return;
    }

    if (participants.length >= MAX_PARTICIPANTS) {
        alert(`参加者は最大${MAX_PARTICIPANTS}人まで登録できます`);
        return;
    }

    participants.push(name);
    lateEntries.push({ name, round, initial_match_points: initialPoints });
    ensureParticipantRecord(name, round, initialPoints);

    updateParticipantList();
    updateLateEntryList();
    renderRound1Table();
    updateStandingsTable();

    lateEntryNameInput.value = '';
    lateEntryRoundInput.value = '1';
    lateEntryPointsInput.value = '0';
    lateEntryNameInput.focus();
    saveAppState();

    if (participants.length >= 3) {
        startBtn.disabled = false;
    }
});

function updateLateEntryList() {
    if (lateEntries.length === 0) {
        lateEntryList.innerHTML = '<p class="empty-message">途中参加者がいません</p>';
        return;
    }

    lateEntryList.innerHTML = lateEntries
        .map((entry, index) => `
            <div class="late-entry-item">
                <div class="late-entry-item-info">
                    <span class="late-entry-name">${entry.name}</span>
                    <span class="late-entry-round">ラウンド${entry.round}から参加 / 初期${Number(entry.initial_match_points || 0)}pt</span>
                </div>
                <button class="remove-btn" data-index="${index}" title="削除">×</button>
            </div>
        `)
        .join('');

    document.querySelectorAll('.late-entry-item .remove-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const index = Number(btn.getAttribute('data-index'));
            const removed = lateEntries[index];
            lateEntries.splice(index, 1);

            if (removed) {
                const i = participants.indexOf(removed.name);
                const record = participantRecords.find(p => p.player_name === removed.name);
                if (record && hasPlayerMatchRecords(record.player_id)) {
                    lateEntries.splice(index, 0, removed);
                    alert('この途中参加者には対戦履歴があります。履歴を保持するため、削除ではなく参加者一覧の「棄権」を使用してください。');
                    return;
                }
                if (i >= 0) {
                    participants.splice(i, 1);
                }
                participantRecords = participantRecords.filter(p => p.player_name !== removed.name);
                const remainingIds = new Set(participantRecords.map(p => p.player_id));
                matchRecords = matchRecords.filter(m => remainingIds.has(m.player1_id) && (!m.player2_id || remainingIds.has(m.player2_id)));
            }

            updateParticipantList();
            updateLateEntryList();
            renderRound1Table();
            updateStandingsTable();
            saveAppState();
        });
    });
}

// ========== Match Edit ==========
function playerOptionsForRound(round, selectedId = '') {
    const options = getActivePlayersForRound(round).map(player => {
        const selected = selectedId === player.player_id ? 'selected' : '';
        return `<option value="${player.player_id}" ${selected}>${player.player_name}</option>`;
    });

    return ['<option value="">選択...</option>', ...options].join('');
}

function getEditDraftRows(round) {
    const rows = Array.from(editMatchTable.querySelectorAll('tbody tr'));
    return rows.map((row, index) => ({
        table_no: index + 1,
        player1_id: row.querySelector('.edit-p1')?.value || '',
        player2_id: row.querySelector('.edit-p2')?.value || '',
        bye_result: row.querySelector('.edit-bye-result')?.value || 'win1'
    }));
}

function refreshEditDraftSummary(round) {
    const summary = editMatchTable.querySelector('.edit-draft-summary');
    if (!summary) {
        return;
    }

    const draftRows = getEditDraftRows(round);
    const usedPlayers = new Set();
    draftRows.forEach(row => {
        if (row.player1_id) {
            usedPlayers.add(row.player1_id);
        }
        if (row.player2_id) {
            usedPlayers.add(row.player2_id);
        }
    });

    const unusedPlayers = getActivePlayersForRound(round)
        .filter(player => !usedPlayers.has(player.player_id))
        .map(player => player.player_name);

    if (unusedPlayers.length === 0) {
        summary.innerHTML = '<span class="summary-ok">全参加者が割り当て済みです</span>';
        return;
    }

    summary.innerHTML = `未割り当て: ${unusedPlayers.join(' / ')}`;
}

function bindEditTableEvents(round) {
    editMatchTable.querySelectorAll('.edit-p1, .edit-p2').forEach(select => {
        select.addEventListener('change', () => {
            const row = select.closest('tr');
            const byeResultSelect = row?.querySelector('.edit-bye-result');
            if (byeResultSelect) {
                const isBye = !(row?.querySelector('.edit-p2')?.value);
                byeResultSelect.disabled = !isBye;
            }
            refreshEditDraftSummary(round);
        });
    });

    editMatchTable.querySelectorAll('.remove-match-row-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const row = btn.closest('tr');
            row?.remove();
            renumberEditRows();
            refreshEditDraftSummary(round);
        });
    });
}

function renumberEditRows() {
    Array.from(editMatchTable.querySelectorAll('tbody tr')).forEach((row, index) => {
        row.setAttribute('data-table-no', String(index + 1));
        const label = row.querySelector('.table-no-label');
        if (label) {
            label.textContent = String(index + 1);
        }
    });
}

function createEditRowHtml(round, match = {}) {
    const activePlayers = getActivePlayersForRound(round);
    const byeResult = match.result && ['win1', 'draw', 'double_loss'].includes(match.result)
        ? match.result
        : 'win1';

    return `
        <tr data-table-no="${match.table_no || ''}">
            <td class="table-no-label">${match.table_no || ''}</td>
            <td>
                <select class="player-select edit-p1">
                    ${playerOptionsForRound(round, match.player1_id || '')}
                </select>
            </td>
            <td>
                <select class="player-select edit-p2">
                    <option value="">BYE</option>
                    ${activePlayers.map(player => {
                        const selected = match.player2_id === player.player_id ? 'selected' : '';
                        return `<option value="${player.player_id}" ${selected}>${player.player_name}</option>`;
                    }).join('')}
                </select>
            </td>
            <td>
                <select class="player-select edit-bye-result" ${(match.player2_id ? 'disabled' : '')}>
                    <option value="win1" ${byeResult === 'win1' ? 'selected' : ''}>不戦勝</option>
                    <option value="draw" ${byeResult === 'draw' ? 'selected' : ''}>不戦分</option>
                    <option value="double_loss" ${byeResult === 'double_loss' ? 'selected' : ''}>不戦敗</option>
                </select>
            </td>
            <td>${match.pairing_warning === 'rematch' ? '再戦警告' : (match.pairing_warning === 'repeat_bye' ? 'BYE重複警告' : '-')}</td>
            <td><button type="button" class="btn btn-secondary remove-match-row-btn">行削除</button></td>
        </tr>
    `;
}

function appendEditRow(round, match = {}) {
    const tbody = editMatchTable.querySelector('tbody');
    if (!tbody) {
        return;
    }
    tbody.insertAdjacentHTML('beforeend', createEditRowHtml(round, match));
    renumberEditRows();
    bindEditTableEvents(round);
    refreshEditDraftSummary(round);
}

function renderEditMatchTable(round) {
    if (!editMatchTable) {
        return;
    }

    if (!isRoundUnlocked(round)) {
        editMatchTable.innerHTML = '<p class="empty-message">このラウンドはまだ開放されていません</p>';
        return;
    }

    const matches = getRoundMatches(round);
    const rows = matches.map(match => createEditRowHtml(round, match)).join('');

    editMatchTable.innerHTML = `
        <div class="edit-draft-header">
            <button type="button" class="btn btn-primary" id="add-edit-row-btn">行を追加</button>
            <p class="edit-draft-summary"></p>
        </div>
        <table class="match-table">
            <thead>
                <tr>
                    <th>試合</th>
                    <th>プレイヤー1</th>
                    <th>プレイヤー2 / BYE</th>
                    <th>BYE結果</th>
                    <th>警告</th>
                    <th>操作</th>
                </tr>
            </thead>
            <tbody>${rows}</tbody>
        </table>
    `;

    const addRowBtn = document.getElementById('add-edit-row-btn');
    if (addRowBtn) {
        addRowBtn.addEventListener('click', () => appendEditRow(round));
    }

    bindEditTableEvents(round);
    renumberEditRows();
    refreshEditDraftSummary(round);
}

function saveEditRound(round) {
    const rows = Array.from(editMatchTable.querySelectorAll('tbody tr'));
    const activePlayers = getActivePlayersForRound(round);

    if (rows.length === 0) {
        alert('保存する組み合わせ行がありません');
        return;
    }

    const usedPlayers = new Set();
    const baseRoundMatches = getRoundMatches(round);
    const updated = [];

    for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index];
        const tableNo = index + 1;
        const p1 = row.querySelector('.edit-p1')?.value || '';
        const p2 = row.querySelector('.edit-p2')?.value || '';
        const byeResult = row.querySelector('.edit-bye-result')?.value || 'win1';

        if (!p1) {
            alert('プレイヤー1は必須です');
            return;
        }
        if (p2 && p1 === p2) {
            alert(`試合${tableNo}: 同一プレイヤー同士は設定できません`);
            return;
        }
        if (usedPlayers.has(p1)) {
            alert(`試合${tableNo}: プレイヤー1が重複しています`);
            return;
        }
        usedPlayers.add(p1);

        if (p2) {
            if (usedPlayers.has(p2)) {
                alert(`試合${tableNo}: プレイヤー2が重複しています`);
                return;
            }
            usedPlayers.add(p2);
        }

        const old = baseRoundMatches.find(m => Number(m.table_no) === tableNo);
        const samePair = old && old.player1_id === p1 && old.player2_id === p2;
        const isBye = !p2;
        const result = isBye
            ? byeResult
            : (samePair ? old.result : '');

        updated.push({
            round,
            table_no: tableNo,
            player1_id: p1,
            player2_id: p2,
            result,
            player1_forfeit: false,
            player2_forfeit: false,
            is_bye: isBye
        });
    }

    if (usedPlayers.size !== activePlayers.length) {
        const unassigned = activePlayers
            .filter(player => !usedPlayers.has(player.player_id))
            .map(player => player.player_name);
        alert(`未割り当ての参加者がいます: ${unassigned.join(' / ')}`);
        return;
    }

    const annotated = annotateRoundWarnings(round, updated, matchRecords.filter(m => Number(m.round) !== round));
    replaceRoundMatches(round, annotated);
    renderAllRoundPanes();
    updateStandingsTable();
    renderEditMatchTable(round);
    saveAppState();
    alert(`ラウンド${round}の組み合わせを保存しました`);
}

// ========== Matchups (Round 1) ==========
generateMatchupsBtn.addEventListener('click', () => {
    if (!isRoundUnlocked(currentRound)) {
        alert(`現在のラウンド${currentRound}はまだ開放されていません`);
        return;
    }
    generateRoundMatchups(currentRound);
});

quickEditMatchupsBtn.addEventListener('click', () => {
    switchPage('edit-matchups');
    editRoundSelect.value = String(currentRound);
    renderEditMatchTable(currentRound);
});

editRoundSelect.addEventListener('change', () => {
    renderEditMatchTable(Number(editRoundSelect.value));
});

saveEditsBtn.addEventListener('click', () => {
    saveEditRound(Number(editRoundSelect.value));
});

cancelEditsBtn.addEventListener('click', () => {
    switchPage('matchups');
    switchToRound(Number(editRoundSelect.value));
});

// ========== Keyboard Shortcuts ==========
participantInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.ctrlKey) {
        registerBtn.click();
    }
});

lateEntryNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        addLateEntryBtn.click();
    }
});

// ========== Initialization ==========
document.addEventListener('DOMContentLoaded', async () => {
    const matchupsPage = document.getElementById('matchups');
    if (matchupsPage) {
        const firstRoundTab = matchupsPage.querySelector('.tab-button[data-round="1"]');
        if (firstRoundTab) {
            firstRoundTab.classList.add('active');
        }
    }

    try {
        applyAppState(buildEmptyState());
        refreshUiFromState();
        await loadEventSummaries();
        if (eventSummaries.length > 0) {
            await selectEvent(eventSummaries[0].id);
        } else {
            setActiveEventMeta('', '');
            setSaveStatus('未選択');
        }
        switchPage('events');
    } catch (err) {
        console.warn('イベント一覧の読み込みに失敗しました', err);
        alert(`イベント一覧の読み込みに失敗しました: ${err.message}`);
        applyAppState(buildEmptyState());
        refreshUiFromState();
        setActiveEventMeta('', '');
        setSaveStatus('エラー', 'error');
    }
});

window.addEventListener('beforeunload', () => {
    if (activeEventId) {
        saveCurrentEventNow();
    }
});

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
        saveCurrentEventNow();
    }
});
