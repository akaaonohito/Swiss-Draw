'use strict';

const MAX_PARTICIPANTS = 32;
const MAX_ROUNDS = 5;
const OMW_FLOOR = 0.33;
const MATCH_RESULT_VALUES = ['win1', 'win2', 'draw', 'double_loss'];
const BYE_RESULT_VALUES = ['win1', 'draw', 'double_loss'];

const app = document.querySelector('.swiss-draw-app');
const storage = window.SwissDrawStorage;
const byId = id => app.querySelector('#' + id);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

let state = emptyEvent();
let activeEvent = null;
let events = [];
let page = storage.multiple ? 'events' : 'registration';
let viewedRound = 1;
let draft = null;
let busy = false;
let writeTimer;
let activeWrite;
let pendingWrite;
let writeError;
let timerInterval = null;
let timerLastRemaining = null;
let timerOverlayOpen = false;
let timerAudioContext = null;

function emptyEvent() {
    return { participantRecords: [], matchRecords: [], completedRounds: [], currentRound: 1,
        roundCount: null, phase: 'setup', eventName: '', timer: defaultTimerState() };
}

function normalizeDropRound(value) {
    const round = Number(value);
    return value == null || value === '' || !Number.isInteger(round) ? null : round;
}

function normalizeEvent(input = {}) {
    const defaults = emptyEvent();
    const lateEntries = Array.isArray(input.lateEntries) ? input.lateEntries : [];
    const records = Array.isArray(input.participantRecords) && input.participantRecords.length
        ? input.participantRecords
        : (Array.isArray(input.participants) ? input.participants.map((name, index) => ({
            player_id: 'P' + String(index + 1).padStart(3, '0'),
            player_name: typeof name === 'string' ? name : name?.player_name || name?.name,
            start_round: lateEntries.find(entry => entry?.name === name)?.round || 1,
            initial_match_points: lateEntries.find(entry => entry?.name === name)?.initial_match_points || 0
        })) : []);
    const participantRecords = records.filter(player => player?.player_id && player.player_name).map(player => ({
        player_id: String(player.player_id),
        player_name: String(player.player_name),
        start_round: Number(player.start_round) || 1,
        drop_round: normalizeDropRound(player.drop_round) ?? '',
        initial_match_points: Number(player.initial_match_points) || 0
    }));
    const matches = Array.isArray(input.matchRecords) ? input.matchRecords : (Array.isArray(input.matches) ? input.matches : []);
    const matchRecords = matches.filter(match => match && typeof match === 'object').map(match => ({
        ...match,
        round: Number(match.round),
        table_no: Number(match.table_no),
        player1_id: String(match.player1_id ?? ''),
        player2_id: String(match.player2_id ?? ''),
        is_bye: !match.player2_id
    }));
    const completed = Array.isArray(input.completedRounds) ? input.completedRounds : [];
    const completedRounds = [...new Set(completed.map(Number))]
        .filter(round => Number.isInteger(round) && round >= 1 && round <= MAX_ROUNDS)
        .sort((first, second) => first - second);
    const phase = ['setup', 'active', 'finished'].includes(input.phase) ? input.phase
        : (matchRecords.length || completedRounds.length ? 'active' : 'setup');
    const roundCount = Math.max(1, Math.min(MAX_ROUNDS, Math.trunc(Number(input.roundCount)) || MAX_ROUNDS));
    const currentRound = Math.max(1, Math.min(roundCount, Math.trunc(Number(input.currentRound)) || 1));
    return {
        ...defaults, participantRecords, matchRecords, completedRounds, phase, currentRound,
        roundCount: phase === 'setup' && !input.roundCount ? null : roundCount,
        eventName: String(input.eventName || ''),
        timer: normalizeTimerState(input.timer)
    };
}

function eventSnapshot() {
    return {
        ...state,
        participants: state.participantRecords.map(player => player.player_name),
        lateEntries: state.participantRecords.filter(player => player.start_round > 1).map(player => ({
            name: player.player_name, round: player.start_round, initial_match_points: player.initial_match_points
        }))
    };
}

function eventName() {
    return storage.multiple ? activeEvent?.name || '' : state.eventName;
}

function playerName(id) {
    return state.participantRecords.find(player => player.player_id === id)?.player_name || id;
}

function activePlayers(round) {
    return state.participantRecords.filter(player => player.start_round <= round &&
        (player.drop_round === '' || player.drop_round >= round));
}

function roundMatches(round) {
    return state.matchRecords.filter(match => match.round === round)
        .sort((first, second) => first.table_no - second.table_no);
}

function hasResult(match) {
    return (match.is_bye ? BYE_RESULT_VALUES : MATCH_RESULT_VALUES).includes(match.result);
}

function isCompleted(round) {
    return state.completedRounds.includes(round);
}

function canChangePairings(round) {
    return state.phase === 'active' && round === state.currentRound && !isCompleted(round) &&
        !state.matchRecords.some(match => match.round > round);
}

function canFinish() {
    return state.phase === 'active' && state.completedRounds.length > 0 &&
        (isCompleted(state.currentRound) || !roundMatches(state.currentRound).length);
}

function suggestedRoundCount() {
    return Math.min(MAX_ROUNDS, Math.max(1, Math.ceil(Math.log2(activePlayers(1).length || 1)),
        ...state.participantRecords.map(player => player.start_round)));
}

function lastCompletedRound() {
    return state.completedRounds.at(-1) || 0;
}

function matchContains(match, id) {
    return match.player1_id === id || match.player2_id === id;
}

function dropLabel(round) {
    return round === 0 ? '第1回戦前に棄権' : '第' + round + '回戦後に棄権';
}

function switchPage(nextPage, focus = true) {
    if (storage.multiple && !activeEvent && nextPage !== 'events') return;
    page = nextPage;
    draft = null;
    if (page === 'matchups') viewedRound = state.currentRound;
    render();
    if (focus) byId(page).querySelector('h1').focus();
}

function notify(message = '', kind = '') {
    const notice = byId('notice');
    notice.textContent = message;
    notice.dataset.kind = kind;
    notice.hidden = !message;
}

function setSaveStatus(message, error = false) {
    byId('save-status').textContent = message;
    byId('retry-save').hidden = !error;
    byId('retry-save').textContent = writeError?.status === 409 ? '最新データを読み込む' : '保存を再試行';
}

function scheduleSave(snapshot) {
    const previousSnapshots = pendingWrite?.snapshots || new Set();
    if (snapshot) previousSnapshots.add(snapshot);
    pendingWrite = { id: activeEvent?.id, state: structuredClone(eventSnapshot()), snapshots: previousSnapshots };
    setSaveStatus('保存中');
    clearTimeout(writeTimer);
    writeTimer = setTimeout(() => flushWrites().catch(() => {}), storage.multiple ? 225 : 0);
}

async function flushWrites() {
    clearTimeout(writeTimer);
    if (activeWrite) return activeWrite;
    activeWrite = (async () => {
        while (pendingWrite) {
            const write = pendingWrite;
            pendingWrite = null;
            try {
                const event = await storage.save(write.id, write.state, { snapshots: write.snapshots });
                updateEventSummary(event);
                writeError = null;
                setSaveStatus('保存済み');
                renderEvents();
            } catch (error) {
                for (const round of write.snapshots) pendingWrite?.snapshots.add(round);
                pendingWrite ||= write;
                writeError = error;
                setSaveStatus(error.message, true);
                throw error;
            }
        }
    })();
    try {
        await activeWrite;
    } finally {
        activeWrite = null;
    }
}

function updateEventSummary(event) {
    if (!storage.multiple || !event) return;
    const savedState = normalizeEvent(event.state);
    const summary = {
        ...event,
        participantCount: savedState.participantRecords.length,
        currentRound: savedState.currentRound,
        roundCount: savedState.roundCount,
        phase: savedState.phase
    };
    events = [summary, ...events.filter(item => item.id !== event.id)];
    if (activeEvent?.id === event.id) activeEvent = summary;
}

function applyEvent(event) {
    activeEvent = event;
    state = normalizeEvent(event?.state);
    viewedRound = state.currentRound;
    draft = null;
    timerLastRemaining = getTimerRemainingSeconds(state.timer);
    closeTimerOverlay(false);
    byId('participant-input').value = '';
    byId('event-title').value = state.eventName;
    byId('late-entry-name').value = '';
    byId('late-entry-points').value = '0';
    byId('late-entry-round').value = '';
    byId('import-file').value = '';
    syncTimerLoop();
}

async function runExclusive(operation) {
    if (busy) return;
    busy = true;
    byId('workspace').inert = true;
    app.setAttribute('aria-busy', 'true');
    notify();
    try {
        await operation();
    } catch (error) {
        if (error.status === 409) {
            writeError = error;
            setSaveStatus(error.message, true);
        }
        notify(error.message, 'error');
    } finally {
        busy = false;
        byId('workspace').inert = false;
        app.removeAttribute('aria-busy');
        render();
        if (page !== 'events') byId(page).querySelector('h1').focus();
    }
}

async function openEvent(id) {
    await flushWrites();
    const event = await storage.get(id);
    updateEventSummary(event);
    applyEvent(event);
    setSaveStatus('保存済み');
    switchPage(state.phase === 'finished' ? 'standings' : state.phase === 'active' ? 'matchups' : 'registration', false);
}

function renderEvents() {
    if (!storage.multiple) return;
    byId('event-list').innerHTML = events.length ? events.map(event => {
        const status = event.phase === 'finished' ? '終了' : event.phase === 'active' ? '第' + event.currentRound + '回戦' : '準備中';
        return `<button type="button" class="sd-event" data-action="open-event" data-id="${escapeHtml(event.id)}">
            <strong>${escapeHtml(event.name)}</strong><span>${event.participantCount}人 ・ ${status}</span>
        </button>`;
    }).join('') : '<p class="sd-empty">イベントを作成すると、ここに表示されます。</p>';
    byId('event-actions').hidden = !activeEvent;
    byId('selected-event').textContent = activeEvent?.name || '';
}

function render() {
    app.querySelectorAll('[data-view]').forEach(section => { section.hidden = section.id !== page; });
    app.querySelectorAll('[data-nav]').forEach(button => {
        const selected = button.dataset.nav === page;
        button.hidden = button.dataset.nav === 'events' && !storage.multiple;
        button.disabled = storage.multiple && !activeEvent && button.dataset.nav !== 'events';
        if (selected) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    });
    byId('event-caption').textContent = eventName() || (storage.multiple ? 'イベント未選択' : 'イベント運営');
    byId('file-actions').hidden = storage.multiple;
    renderEvents();
    renderRegistration();
    renderMatchups();
    updateStandingsTable();
    renderTimerPanel();
    updateTimerDisplays();
    syncTimerLoop();
}

function renderRegistration() {
    const setup = state.phase === 'setup';
    const count = state.participantRecords.length;
    byId('registration-controls').hidden = !setup;
    byId('event-title-field').hidden = storage.multiple;
    byId('registration-progress').hidden = setup;
    byId('registration-progress').textContent = state.phase === 'finished'
        ? 'イベントは終了しました。最終結果は順位表で確認できます。'
        : 'イベント進行中です。棄権は対戦組み合わせ画面から登録できます。';
    byId('go-to-current').hidden = setup;
    byId('go-to-current').querySelector('button').textContent = state.phase === 'finished' ? '最終順位を見る' : '対戦組み合わせへ';
    byId('participant-count').textContent = count + ' / ' + MAX_PARTICIPANTS + '人';
    byId('start-btn').disabled = activePlayers(1).length < 2;
    byId('register-btn').disabled = count >= MAX_PARTICIPANTS;
    const countSelect = byId('round-count');
    countSelect.options[0].textContent = '自動（' + suggestedRoundCount() + '回戦）';
    countSelect.value = state.roundCount || '';
    byId('participant-list').innerHTML = count ? state.participantRecords.map(player => {
        const removable = state.phase !== 'finished' && !state.matchRecords.some(match => matchContains(match, player.player_id));
        const labels = [];
        if (player.start_round > 1) labels.push('第' + player.start_round + '回戦から参加');
        if (player.initial_match_points) labels.push('初期 ' + player.initial_match_points + '点');
        if (player.drop_round !== '') labels.push(dropLabel(player.drop_round));
        return `<li><span><strong>${escapeHtml(player.player_name)}</strong>${labels.length ? '<small>' + labels.join(' ・ ') + '</small>' : ''}</span>
            ${removable ? `<button type="button" class="sd-button sd-compact" data-action="remove-player" data-id="${escapeHtml(player.player_id)}"
                aria-label="${escapeHtml(player.player_name)}を登録から削除">削除</button>` : ''}</li>`;
    }).join('') : '<li class="sd-empty">登録済みの参加者がここに表示されます。</li>';

    const startingRound = state.phase === 'active' ? state.currentRound + Number(isCompleted(state.currentRound)) : 1;
    const roundInput = byId('late-entry-round');
    roundInput.min = startingRound;
    roundInput.max = state.roundCount || MAX_ROUNDS;
    if (!roundInput.value || Number(roundInput.value) < startingRound || Number(roundInput.value) > Number(roundInput.max)) {
        roundInput.value = startingRound;
    }
    byId('late-entry').hidden = state.phase === 'finished' || startingRound > Number(roundInput.max);
    byId('add-late-entry-btn').disabled = count >= MAX_PARTICIPANTS;
    byId('export-btn').disabled = !count;
    byId('registration-reset').hidden = state.phase === 'finished' || (!count && !eventName());
}

function addPlayers(names, startRound = 1, points = 0) {
    const uniqueNames = [...new Set(names)].filter(name => name &&
        !state.participantRecords.some(player => player.player_name === name));
    const accepted = uniqueNames.slice(0, MAX_PARTICIPANTS - state.participantRecords.length);
    if (!accepted.length) {
        notify('未登録の名前を入力してください。参加者は最大32人です。', 'error');
        return false;
    }
    const usedIds = new Set(state.participantRecords.map(player => player.player_id.toLowerCase()));
    for (const name of accepted) {
        let number = 1;
        const formatId = value => 'p' + String(value).padStart(3, '0');
        while (usedIds.has(formatId(number))) number += 1;
        const id = formatId(number);
        usedIds.add(id);
        state.participantRecords.push({ player_id: id, player_name: name, start_round: startRound,
            drop_round: '', initial_match_points: points });
    }
    const omitted = names.length - accepted.length;
    notify(accepted.length + '人を登録しました。' + (omitted ? ' 重複または定員超過の' + omitted + '件を除きました。' : ''));
    render();
    scheduleSave();
    return true;
}

function removePlayer(id) {
    const record = state.participantRecords.find(player => player.player_id === id);
    if (!record || state.phase === 'finished' || state.matchRecords.some(match => matchContains(match, id))) return;
    state.participantRecords = state.participantRecords.filter(player => player.player_id !== id);
    render();
    scheduleSave();
    notify(record.player_name + 'の登録を削除しました。');
}

function startEvent() {
    if (state.phase !== 'setup' || activePlayers(1).length < 2) return;
    if (byId('participant-input').value.trim()) {
        notify('入力した参加者を先に登録してください。', 'error');
        byId('participant-input').focus();
        return;
    }
    const roundCount = state.roundCount || suggestedRoundCount();
    if (state.participantRecords.some(player => player.start_round > roundCount)) {
        notify('途中参加者の開始ラウンドまで含めて、予定ラウンド数を設定してください。', 'error');
        return;
    }
    state.roundCount = roundCount;
    state.phase = 'active';
    scheduleSave();
    switchPage('matchups');
}

function pointsBefore(round) {
    return new Map(calculateStandings(state.participantRecords, state.matchRecords.filter(match => match.round < round))
        .map(player => [player.player_id, player.match_points]));
}

function suggestedPairs(round, previousPairs = []) {
    const history = pairingHistory(round, state.matchRecords);
    return planSwissPairings(activePlayers(round).map(player => player.player_id), pointsBefore(round), history, previousPairs);
}

function unassignedPlayers(round, matches) {
    return activePlayers(round).filter(player => !matches.some(match => matchContains(match, player.player_id)));
}

function renderMatchups() {
    const round = viewedRound;
    const tabs = byId('round-tabs');
    const panel = byId('round-panel');
    if (state.phase === 'setup') {
        tabs.innerHTML = '';
        panel.innerHTML = '<div class="sd-empty">参加者を2人以上登録してイベントを開始すると、組み合わせを作成できます。<br><button type="button" class="sd-button" data-nav-action="registration">参加者登録へ</button></div>';
        return;
    }

    tabs.innerHTML = Array.from({ length: state.roundCount }, (_, index) => {
        const tab = index + 1;
        const enabled = tab <= state.currentRound && (state.phase !== 'finished' || isCompleted(tab) || roundMatches(tab).length);
        return `<button type="button" data-action="view-round" data-round="${tab}"
            ${enabled ? '' : 'disabled'} ${tab === round ? 'aria-current="true"' : ''}>第${tab}回戦</button>`;
    }).join('');

    const matches = roundMatches(round);
    const completed = isCompleted(round);
    const editable = canChangePairings(round);
    const missingResults = matches.filter(match => !hasResult(match)).length;
    const active = activePlayers(round);
    const missingPlayers = unassignedPlayers(round, matches);
    const description = completed ? '完了' : matches.length ? '結果入力 ' + (matches.length - missingResults) + ' / ' + matches.length + '卓' : '組み合わせ未作成';
    if (draft?.round === round) {
        renderDraft(panel);
        return;
    }
    panel.innerHTML = `
        <div class="sd-round-header">
            <div><h2>第${round}回戦</h2><p>${description} ・ ${active.length}人</p></div>
            <div class="sd-actions">
                ${editable && !matches.length ? '<button type="button" class="sd-button sd-primary" data-action="generate"' + (active.length ? '' : ' disabled') + '>組み合わせを作成</button>' : ''}
                ${editable && active.length ? '<button type="button" class="sd-button" data-action="edit-pairs">組み合わせを編集</button>' : ''}
                ${matches.length ? '<button type="button" class="sd-button" data-action="print">対戦表を印刷</button>' : ''}
                ${matches.some(match => !match.is_bye) ? '<button type="button" class="sd-button" data-action="print-slips">マッチスリップを印刷</button>' : ''}
                ${editable && matches.length && active.length ? '<button type="button" class="sd-button sd-danger" data-action="redo-pairs">ペアリングをやり直す</button>' : ''}
            </div>
        </div>
        ${matches.length ? matchTable(round, matches) :
          '<p class="sd-empty">' + (active.length ? '組み合わせを作成して、対戦を始めてください。' : 'このラウンドの参加者がいません。') + '</p>'}
        ${editable && matches.length && missingPlayers.length ? '<p class="sd-warning">組み合わせ未設定の参加者がいます。「組み合わせを編集」から割り当ててください。<br>' + missingPlayers.map(player => escapeHtml(player.player_name)).join('、') + '</p>' : ''}
        ${editable ? withdrawals(round, matches) : ''}
        <div class="sd-round-footer sd-actions">
            ${editable && matches.length ? '<button type="button" class="sd-button sd-primary" data-action="complete"' +
                (missingResults || missingPlayers.length ? ' disabled' : '') + '>第' + round + '回戦を完了</button>' : ''}
            ${canFinish() && viewedRound === state.currentRound ? '<button type="button" class="sd-button ' +
                (state.currentRound === state.roundCount && completed || !active.length ? 'sd-primary' : '') +
                '" data-action="finish">イベントを終了して順位表へ</button>' : ''}
            ${state.phase === 'finished' ? '<button type="button" class="sd-button sd-primary" data-nav-action="standings">最終順位を見る</button>' : ''}
        </div>`;
}

function matchTable(round, matches) {
    const points = pointsBefore(round);
    const history = pairingHistory(round, state.matchRecords);
    const profile = id => `<strong>${escapeHtml(playerName(id))}</strong><small>${points.get(id) || 0}点</small>`;
    return `<div class="sd-table-wrap"><table class="sd-table sd-matches"><thead><tr>
        <th scope="col">卓</th><th scope="col">プレイヤー1</th><th scope="col">プレイヤー2</th><th scope="col">対戦結果</th>
        </tr></thead><tbody>${matches.map(match => {
        const warning = pairingWarning(match.player1_id, match.player2_id, history);
        const entered = hasResult(match);
        const forfeited = match.player1_forfeit || match.player2_forfeit;
        const options = match.is_bye ? [['win1', '不戦勝'], ['draw', '不戦分'], ['double_loss', '不戦敗']]
            : [['win1', playerName(match.player1_id) + 'の勝ち'], ['win2', playerName(match.player2_id) + 'の勝ち'],
                ['draw', '引き分け'], ['double_loss', '両者負け']];
        options.unshift(['', '結果を選択']);
        return `<tr class="${entered ? 'sd-result-entered' : 'sd-result-pending'}">
            <th scope="row">${match.table_no}</th>
            <td>${profile(match.player1_id)}${match.player1_forfeit ? '<small class="sd-warn-text">この試合を棄権</small>' : ''}</td>
            <td>${match.is_bye ? '<span class="sd-muted">不戦（BYE）</span>' : profile(match.player2_id)}${match.player2_forfeit ? '<small class="sd-warn-text">この試合を棄権</small>' : ''}</td>
            <td><select class="sd-result" data-result="${match.table_no}" aria-label="${match.table_no}卓の対戦結果"
                ${forfeited && !isCompleted(round) ? 'disabled' : ''}>
                ${options.map(([value, label]) => `<option value="${value}" ${match.result === value ? 'selected' : ''}
                    ${!value && isCompleted(round) ? 'disabled' : ''}>${escapeHtml(label)}</option>`).join('')}
                </select>
                ${warning ? '<small class="sd-warn-text">' + (warning === 'rematch' ? '再戦' : '2回目以降の不戦') + '</small>' : ''}
            </td></tr>`;
    }).join('')}</tbody></table></div>`;
}

function planMatches(round, pairs, existing = [], { preserveResults = true } = {}) {
    const history = pairingHistory(round, state.matchRecords);
    const previous = new Map(existing.map(match => [pairKey(match.player1_id, match.player2_id), match]));
    const forfeits = new Set(existing.flatMap(match => [
        match.player1_forfeit ? match.player1_id : '', match.player2_forfeit ? match.player2_id : ''
    ]).filter(Boolean));
    return pairs.map(([first, second], index) => {
        const old = preserveResults ? previous.get(pairKey(first, second)) : null;
        let result = old?.result ?? (second ? '' : 'win1');
        if (old && old.player1_id !== first) {
            if (result === 'win1') result = 'win2';
            else if (result === 'win2') result = 'win1';
        }
        const match = { round, table_no: index + 1, player1_id: first, player2_id: second, is_bye: !second,
            result, player1_forfeit: forfeits.has(first), player2_forfeit: forfeits.has(second),
            pairing_warning: pairingWarning(first, second, history) };
        if (match.player1_forfeit || match.player2_forfeit) updateForfeitResult(match);
        return match;
    });
}

function pairingSignature(pairs) {
    return pairs.map(([first, second]) => pairKey(first, second)).sort().join('|');
}

function redoPairings(round) {
    const existing = roundMatches(round);
    if (!canChangePairings(round) || !existing.length || !activePlayers(round).length) return;

    const currentSignature = pairingSignature(existing.map(match => [match.player1_id, match.player2_id]));
    let nextPairs = suggestedPairs(round);
    for (let attempt = 0; attempt < 5; attempt += 1) {
        if (pairingSignature(nextPairs) !== currentSignature) break;
        nextPairs = suggestedPairs(round);
    }

    const matches = planMatches(round, nextPairs, existing, { preserveResults: false });
    const repeats = matches.filter(match => match.pairing_warning === 'rematch').length;
    const enteredResults = existing.filter(match => !match.is_bye && !match.player1_forfeit && !match.player2_forfeit && hasResult(match)).length;
    const timerPhase = getTimerPhase(state.timer);
    const timerStarted = timerPhase !== 'idle';
    const matchStarted = enteredResults > 0 || timerStarted;

    if (matchStarted) {
        const warnings = ['【警告】第' + round + '回戦はすでに対戦が開始されている可能性があります。'];
        if (enteredResults) warnings.push('・入力済みの対戦結果（' + enteredResults + '卓分）がすべてクリアされます。');
        if (timerStarted) {
            const clock = formatTimerClock(getTimerRemainingSeconds(state.timer));
            warnings.push('・ラウンドタイマーが進行中です（' + timerStatusLabel(timerPhase) + '：' + clock + '）。');
        }
        if (repeats) warnings.push('・再戦なしでは全員を割り当てられないため、' + repeats + '卓が再戦になります。');
        warnings.push('対戦開始後にペアリングをやり直すと、現在の卓割りや進行状況が失われます。本当にやり直しますか？');
        if (!confirm(warnings.join('\n'))) return;
        if (!confirm('最終確認：第' + round + '回戦の現在の組み合わせと入力済み結果を破棄して、新しくペアリングをやり直します。元に戻せません。実行しますか？')) return;
    } else {
        const messages = ['第' + round + '回戦のペアリングをやり直しますか？', '現在の組み合わせは破棄され、新しい組み合わせが作成されます。'];
        if (repeats) messages.push('再戦なしでは全員を割り当てられないため、' + repeats + '卓が再戦になります。');
        if (!confirm(messages.join('\n'))) return;
    }

    state.matchRecords = [...state.matchRecords.filter(match => match.round !== round), ...matches];
    draft = null;
    render();
    scheduleSave();
    notify('第' + round + '回戦のペアリングをやり直しました。' + (timerStarted ? '必要に応じてラウンドタイマーをリセットしてください。' : ''));
    byId('round-panel').querySelector('[data-result]:not(:disabled)')?.focus();
}

function savePairings(round, pairs, existing = []) {
    const matches = planMatches(round, pairs, existing);
    const repeats = matches.filter(match => match.pairing_warning === 'rematch').length;
    const removedResults = existing.filter(match => !match.is_bye && hasResult(match) && !matches.some(next =>
        pairKey(next.player1_id, next.player2_id) === pairKey(match.player1_id, match.player2_id))).length;
    const messages = [];
    if (repeats) messages.push('再戦なしでは全員を割り当てられないため、' + repeats + '卓が再戦になります。');
    if (removedResults) messages.push('対戦相手が変わる' + removedResults + '卓の入力済み結果がクリアされます。');
    if (messages.length && !confirm(messages.join('\n') + '\nこの組み合わせを保存しますか？')) return;

    state.matchRecords = [...state.matchRecords.filter(match => match.round !== round), ...matches];
    draft = null;
    render();
    scheduleSave();
    notify('第' + round + '回戦の組み合わせを保存しました。');
}

function beginDraft(round, automatic = false) {
    const matches = roundMatches(round);
    const active = activePlayers(round).map(player => player.player_id);
    const assigned = matches.flatMap(match => [match.player1_id, match.player2_id]).filter(Boolean);
    const sameRoster = assigned.length === active.length && new Set(assigned).size === active.length &&
        active.every(id => assigned.includes(id)) && matches.length === Math.ceil(active.length / 2);
    const previousPairs = matches.map(match => [match.player1_id, match.player2_id]);
    const plan = suggestedPairs(round, automatic ? [] : previousPairs);
    const history = pairingHistory(round, state.matchRecords);
    draft = {
        round,
        minRepeats: plan.filter(([first, second]) => pairingWarning(first, second, history) === 'rematch').length,
        pairs: !automatic && sameRoster ? previousPairs : plan
    };
    renderMatchups();
    byId('round-panel').querySelector('select')?.focus();
}

function renderDraft(panel) {
    const { round, pairs, minRepeats } = draft;
    const history = pairingHistory(round, state.matchRecords);
    const repeats = pairs.filter(([first, second]) => pairingWarning(first, second, history) === 'rematch').length;
    const players = activePlayers(round);
    const selector = (row, seat, id) => id ? `<select data-seat="${row}-${seat}" aria-label="${row + 1}卓 プレイヤー${seat + 1}">
        ${players.map(player => `<option value="${escapeHtml(player.player_id)}" ${id === player.player_id ? 'selected' : ''}>${escapeHtml(player.player_name)}</option>`).join('')}
        </select>` : '不戦（BYE）';
    const rows = pairs.map(([first, second], row) => {
        const warning = pairingWarning(first, second, history);
        return `<tr><th scope="row">${row + 1}</th><td>${selector(row, 0, first)}</td><td>${selector(row, 1, second)}</td>
            <td>${warning === 'rematch' ? '再戦' : warning === 'repeat_bye' ? '2回目以降の不戦' : ''}</td></tr>`;
    }).join('');
    panel.innerHTML = `<div class="sd-round-header"><div><h2>第${round}回戦の組み合わせを編集</h2>
        <p>別の選手を選ぶと、2人の席が入れ替わります。</p></div></div>
        <div class="sd-table-wrap"><table class="sd-table sd-edit-table"><thead><tr><th scope="col">卓</th>
        <th scope="col">プレイヤー1</th><th scope="col">プレイヤー2</th><th scope="col">確認</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
        ${repeats ? `<p class="sd-warning">${repeats > minRepeats ? '再戦を' + (minRepeats ? minRepeats + '卓まで減らせます' : '避けられます') +
            '。入れ替えるか「自動案を使う」を選んでください。' : '再戦のある卓を確認してから保存してください。'}</p>` : ''}
        <div class="sd-actions sd-round-footer">
            <button type="button" class="sd-button sd-primary" data-action="save-pairs" ${repeats > minRepeats ? 'disabled' : ''}>組み合わせを保存</button>
            <button type="button" class="sd-button" data-action="suggest-pairs">自動案を使う</button>
            <button type="button" class="sd-button" data-action="cancel-pairs">キャンセル</button>
        </div>`;
}

function swapSeats(select) {
    const seat = select.dataset.seat;
    const [row, column] = seat.split('-').map(Number);
    const pair = draft.pairs[row];
    const other = draft.pairs.find(item => item.includes(select.value));
    const otherSeat = other.indexOf(select.value);
    [pair[column], other[otherSeat]] = [other[otherSeat], pair[column]];
    renderMatchups();
    byId('round-panel').querySelector('[data-seat="' + seat + '"]').focus();
}

function withdrawals(round, matches) {
    const available = state.participantRecords.filter(player => player.start_round <= round);
    if (!available.length) return '';
    const rows = available.map(player => {
        const match = matches.find(row => matchContains(row, player.player_id));
        const detail = player.drop_round !== '' ? dropLabel(player.drop_round)
            : !match ? 'この回戦から欠場' : hasResult(match) && !match.is_bye &&
                !match.player1_forfeit && !match.player2_forfeit ? '対戦結果を確定済み' : match.table_no + '卓';
        return `<li><span><strong>${escapeHtml(player.player_name)}</strong><small>${detail}</small></span>
            <button type="button" class="sd-button sd-compact" data-action="drop-player" data-id="${escapeHtml(player.player_id)}"
                aria-label="${escapeHtml(player.player_name)}の${player.drop_round === '' ? '棄権を登録' : '棄権を取り消す'}">
                ${player.drop_round === '' ? '棄権する' : '棄権を取り消す'}</button></li>`;
    }).join('');
    return `<details class="sd-withdrawals"><summary>途中棄権・復帰</summary>
        <p>結果未入力の対戦と自動で付いた不戦勝は、棄権した選手の負けになります。対戦相手がいる試合の入力済み結果は保持します。</p>
        <ul class="sd-roster">${rows}</ul></details>`;
}

function updateForfeitResult(match) {
    if (match.player1_forfeit && (match.player2_forfeit || match.is_bye)) match.result = 'double_loss';
    else if (match.player1_forfeit) match.result = 'win2';
    else if (match.player2_forfeit) match.result = 'win1';
    else match.result = match.is_bye ? 'win1' : '';
}

function toggleWithdrawal(round, id) {
    if (!canChangePairings(round)) return;
    const player = state.participantRecords.find(record => record.player_id === id);
    if (!player) return;
    const match = roundMatches(round).find(row => matchContains(row, id));
    const field = match?.player1_id === id ? 'player1_forfeit' : 'player2_forfeit';
    const restoring = player.drop_round !== '';
    if (restoring) {
        if (!confirm(player.player_name + 'の棄権を取り消しますか？')) return;
        player.drop_round = '';
        if (match?.[field]) {
            match[field] = false;
            updateForfeitResult(match);
        }
    } else {
        const forfeit = match && (!hasResult(match) || match.is_bye && match.result === 'win1' ||
            match.player1_forfeit || match.player2_forfeit);
        const description = forfeit ? 'この対戦を棄権扱いとし、次のラウンド以降は組み合わせから外します。'
            : match ? '入力済みの結果を保持し、次のラウンド以降は組み合わせから外します。'
                : 'このラウンド以降は組み合わせから外します。';
        if (!confirm(player.player_name + 'の棄権を登録します。' + description)) return;
        player.drop_round = match ? round : round - 1;
        if (forfeit) {
            match[field] = true;
            updateForfeitResult(match);
        }
    }
    render();
    byId('round-panel').querySelector('.sd-withdrawals').open = true;
    const button = [...byId('round-panel').querySelectorAll('[data-action="drop-player"]')].find(item => item.dataset.id === id);
    button?.focus();
    scheduleSave();
    notify(player.player_name + (restoring ? 'の棄権を取り消しました。' : 'の棄権を登録しました。'));
}

function saveResult(round, select) {
    const match = roundMatches(round).find(row => row.table_no === Number(select.dataset.result));
    if (!match) return;
    const result = select.value;
    if (isCompleted(round) && (!result || !confirm('第' + round + '回戦の結果を修正しますか？ 順位と勝ち点が再計算されます。'))) {
        select.value = match.result;
        return;
    }
    match.result = result;
    match.player1_forfeit = false;
    match.player2_forfeit = false;
    scheduleSave();
    renderMatchups();
    updateStandingsTable();
    byId('round-panel').querySelector('[data-result="' + match.table_no + '"]')?.focus();
}

function completeRound(round) {
    const matches = roundMatches(round);
    if (!canChangePairings(round) || !matches.length || matches.some(match => !hasResult(match)) ||
        unassignedPlayers(round, matches).length) return;
    state.completedRounds.push(round);
    if (round < state.roundCount) {
        state.currentRound = round + 1;
        viewedRound = state.currentRound;
        state.timer = resetTimerState(state.timer);
        timerLastRemaining = state.timer.remainingSeconds;
    } else if (state.timer.running) {
        state.timer = pauseTimerState(state.timer);
    }
    scheduleSave(round);
    render();
    notify('第' + round + '回戦を完了しました。' + (round === state.roundCount ? 'イベントを終了すると最終順位が表示されます。' : ''));
    byId('round-panel').querySelector('.sd-primary:not(:disabled)')?.focus();
}

function finishEvent() {
    if (!canFinish()) return;
    if (lastCompletedRound() < state.roundCount &&
        !confirm('予定の' + state.roundCount + '回戦のうち、第' + lastCompletedRound() + '回戦までの結果で終了しますか？')) return;
    state.phase = 'finished';
    state.currentRound = lastCompletedRound();
    if (state.timer.running) state.timer = pauseTimerState(state.timer);
    closeTimerOverlay(false);
    scheduleSave();
    notify('イベントを終了しました。');
    switchPage('standings');
}

function updateStandingsTable() {
    const standings = calculateStandings(state.participantRecords, state.matchRecords);
    byId('standings-title').textContent = state.phase === 'finished' ? '最終順位' : '順位表';
    byId('standings-description').textContent = state.phase === 'finished' ? '全' + state.completedRounds.length + '回戦の集計'
        : '入力済みの対戦結果を集計しています。';
    byId('standings-body').innerHTML = standings.length ? standings.map((row, index) => {
        return `<tr><th scope="row">${index + 1}</th>
            <td><strong>${escapeHtml(row.player_name)}</strong>${row.drop_round === null ? '' : '<small>' + dropLabel(row.drop_round) + '</small>'}</td>
            <td><strong>${row.match_points}</strong>${row.initial_match_points ? '<small>初期 +' + row.initial_match_points + '点</small>' : ''}</td>
            <td>${row.wins}－${row.draws}－${row.losses}</td><td>${row.omw_percent}%</td></tr>`;
    }).join('') : '<tr><td colspan="5" class="sd-empty">順位データがありません。</td></tr>';
    const printStandingsButton = byId('print-standings-btn');
    if (printStandingsButton) printStandingsButton.disabled = !standings.length;
    byId('final-actions').hidden = state.phase !== 'finished';
}

async function resetEvent(keepPlayers = false) {
    const target = eventName() ? '「' + eventName() + '」の' : 'このイベントの';
    const question = keepPlayers ? '対戦・結果・ラウンド履歴を削除し、参加者を引き継ぎます。'
        : '参加者・対戦・結果・保存履歴をすべて削除します。';
    if (!confirm(target + question + '\n元に戻せません。リセットしますか？')) return;
    await flushWrites();
    const next = emptyEvent();
    if (keepPlayers) next.participantRecords = state.participantRecords.map(player => ({
        ...player, start_round: 1, drop_round: '', initial_match_points: 0
    }));
    const saved = await storage.save(activeEvent?.id, next, { reset: true });
    updateEventSummary(saved);
    applyEvent(saved || { state: next });
    setSaveStatus(keepPlayers ? '保存済み' : 'リセット済み');
    switchPage('registration', false);
    notify(keepPlayers ? '参加者を引き継ぎ、対戦履歴をリセットしました。' : 'イベントをリセットしました。');
}

function ensureAudioContext() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        if (!timerAudioContext) timerAudioContext = new AudioCtx();
        if (timerAudioContext.state === 'suspended') timerAudioContext.resume().catch(() => {});
        return timerAudioContext;
    } catch {
        return null;
    }
}

function playTimerChime(kind) {
    if (!state.timer?.soundEnabled) return;
    const ctx = ensureAudioContext();
    if (!ctx) return;
    try {
        const now = ctx.currentTime;
        const notes = kind === 'overtime'
            ? [[880, 0, 0.22], [880, 0.3, 0.22], [1174.66, 0.62, 0.55]]
            : [[880, 0, 0.16], [659.25, 0.22, 0.28]];
        for (const [freq, offset, duration] of notes) {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, now + offset);
            gain.gain.setValueAtTime(0.0001, now + offset);
            gain.gain.exponentialRampToValueAtTime(0.2, now + offset + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + duration);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + offset);
            osc.stop(now + offset + duration + 0.02);
        }
    } catch {
        // 音声再生非対応環境では無音のまま継続
    }
}

function timerStatusLabel(phase) {
    if (phase === 'overtime') return '時間切れ（延長中）';
    if (phase === 'warning') return '残り5分以内';
    if (phase === 'running') return '計測中';
    if (phase === 'paused') return '一時停止中';
    return '待機中';
}

function renderTimerPanel() {
    const container = byId('round-timer');
    if (!container) return;
    const show = state.phase === 'active';
    container.hidden = !show;
    if (!show) return;
    const timer = normalizeTimerState(state.timer);
    const currentMinutes = Math.round(timer.durationSeconds / 60);
    const presets = TIMER_PRESET_MINUTES.map(minutes => `
        <button type="button" class="sd-button sd-compact sd-timer-preset ${currentMinutes === minutes ? 'sd-preset-active' : ''}"
            data-action="timer-preset" data-minutes="${minutes}">${minutes}分</button>`).join('');
    container.innerHTML = `
        <div class="sd-timer-main">
            <div class="sd-timer-readout">
                <div class="sd-timer-meta">
                    <strong>ラウンドタイマー</strong>
                    <span class="sd-timer-badge" id="timer-state-badge"></span>
                </div>
                <div class="sd-timer-clock" id="timer-clock" role="timer" aria-live="off"></div>
            </div>
            <div class="sd-actions sd-timer-controls">
                <button type="button" class="sd-button sd-primary" id="timer-toggle-btn" data-action="timer-toggle">開始</button>
                <button type="button" class="sd-button" data-action="timer-adjust" data-delta="60">+1分</button>
                <button type="button" class="sd-button" data-action="timer-adjust" data-delta="-60">-1分</button>
                <button type="button" class="sd-button" data-action="timer-reset">リセット</button>
                <button type="button" class="sd-button" id="timer-sound-btn" data-action="timer-sound" aria-pressed="${timer.soundEnabled ? 'true' : 'false'}">
                    ${timer.soundEnabled ? '通知音 ON' : '通知音 OFF'}
                </button>
                <button type="button" class="sd-button" data-action="timer-fullscreen">モニター表示</button>
            </div>
        </div>
        <div class="sd-timer-setup">
            <span class="sd-timer-setup-label">制限時間</span>
            <div class="sd-actions sd-timer-presets">${presets}</div>
            <form class="sd-timer-custom" id="timer-custom-form">
                <label class="sd-sr-only" for="timer-minutes-input">制限時間（分）</label>
                <input type="number" id="timer-minutes-input" min="${MIN_TIMER_MINUTES}" max="${MAX_TIMER_MINUTES}" step="1" value="${currentMinutes}">
                <span>分</span>
                <button type="submit" class="sd-button sd-compact">設定</button>
            </form>
        </div>`;
}

function updateTimerDisplays() {
    const timer = normalizeTimerState(state.timer);
    const remaining = getTimerRemainingSeconds(timer);
    const phase = getTimerPhase(timer);
    const clock = formatTimerClock(remaining);
    const status = timerStatusLabel(phase);

    if (timer.running && timerLastRemaining !== null) {
        if (timerLastRemaining > TIMER_WARNING_SECONDS && remaining <= TIMER_WARNING_SECONDS &&
            timer.durationSeconds > TIMER_WARNING_SECONDS) {
            playTimerChime('warning');
        }
        if (timerLastRemaining > 0 && remaining <= 0) {
            playTimerChime('overtime');
        }
    }
    timerLastRemaining = remaining;

    const panel = byId('round-timer');
    if (panel && !panel.hidden) {
        panel.dataset.timerPhase = phase;
        const clockEl = byId('timer-clock');
        const badgeEl = byId('timer-state-badge');
        const toggleBtn = byId('timer-toggle-btn');
        if (clockEl) clockEl.textContent = clock;
        if (badgeEl) badgeEl.textContent = status;
        if (toggleBtn) toggleBtn.textContent = timer.running ? '一時停止' : '開始';
    }

    const headerTimer = byId('header-timer');
    if (headerTimer) {
        const showHeader = state.phase === 'active' && phase !== 'idle';
        headerTimer.hidden = !showHeader;
        if (showHeader) {
            headerTimer.dataset.timerPhase = phase;
            headerTimer.textContent = (phase === 'overtime' ? '時間切れ ' : '残り ') + clock;
        }
    }

    const overlay = byId('timer-overlay');
    if (overlay && !overlay.hidden) {
        overlay.dataset.timerPhase = phase;
        const caption = byId('timer-overlay-caption');
        const overlayClock = byId('timer-overlay-clock');
        const overlayBadge = byId('timer-overlay-badge');
        const overlayToggle = byId('timer-overlay-toggle');
        if (caption) caption.textContent = (eventName() ? eventName() + ' ／ ' : '') + '第' + state.currentRound + '回戦';
        if (overlayClock) overlayClock.textContent = clock;
        if (overlayBadge) overlayBadge.textContent = status;
        if (overlayToggle) overlayToggle.textContent = timer.running ? '一時停止' : '開始';
    }
}

function syncTimerLoop() {
    if (state.timer?.running && state.phase === 'active') {
        if (!timerInterval) {
            timerInterval = setInterval(() => updateTimerDisplays(), 250);
        }
    } else if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
}

function openTimerOverlay() {
    const overlay = byId('timer-overlay');
    if (!overlay || state.phase !== 'active') return;
    timerOverlayOpen = true;
    overlay.hidden = false;
    updateTimerDisplays();
    overlay.querySelector('[data-action="timer-overlay-close"]')?.focus();
}

function closeTimerOverlay(restoreFocus = true) {
    const overlay = byId('timer-overlay');
    if (!overlay || overlay.hidden) return;
    timerOverlayOpen = false;
    overlay.hidden = true;
    if (restoreFocus) byId('round-timer')?.querySelector('[data-action="timer-fullscreen"]')?.focus();
}

function updateTimerState(nextTimer, rerenderPanel = false) {
    state.timer = normalizeTimerState(nextTimer);
    timerLastRemaining = getTimerRemainingSeconds(state.timer);
    if (rerenderPanel) renderTimerPanel();
    updateTimerDisplays();
    syncTimerLoop();
    scheduleSave();
}

function openPrintSheet(sheetClass, innerHtml) {
    const sheet = document.createElement('section');
    sheet.className = 'swiss-draw-print-sheet ' + sheetClass;
    sheet.innerHTML = innerHtml;
    document.body.append(sheet);
    document.body.classList.add('swiss-draw-printing');
    try {
        window.print();
    } finally {
        document.body.classList.remove('swiss-draw-printing');
        sheet.remove();
    }
}

function printPairings(round) {
    const matches = roundMatches(round);
    if (!matches.length) return;
    openPrintSheet('sd-print-pairings', `<header><h1>対戦組み合わせ表</h1><p>${eventName() ? escapeHtml(eventName()) + '　／　' : ''}第${round}回戦</p></header>
        <table><thead><tr><th>卓</th><th>プレイヤー1</th><th>プレイヤー2</th></tr></thead><tbody>
        ${matches.map(match => `<tr><th scope="row">${match.table_no}</th><td><span>${escapeHtml(playerName(match.player1_id))}</span></td>
            <td><span>${match.is_bye ? '不戦（BYE）' : escapeHtml(playerName(match.player2_id))}</span></td></tr>`).join('')}
        </tbody></table>`);
}

function printMatchSlips(round) {
    const matches = roundMatches(round).filter(match => !match.is_bye);
    if (!matches.length) {
        notify('印刷対象の対戦卓がありません。', 'error');
        return;
    }
    const points = pointsBefore(round);
    const titlePrefix = eventName() ? escapeHtml(eventName()) + ' ／ ' : '';
    const pages = [];
    for (let index = 0; index < matches.length; index += 8) {
        const chunk = matches.slice(index, index + 8);
        const cards = chunk.map(match => {
            const p1Name = escapeHtml(playerName(match.player1_id));
            const p2Name = escapeHtml(playerName(match.player2_id));
            const p1Points = points.get(match.player1_id) || 0;
            const p2Points = points.get(match.player2_id) || 0;
            return `<article class="sd-slip-card">
                <header class="sd-slip-head">
                    <span class="sd-slip-meta">${titlePrefix}第${round}回戦</span>
                    <strong class="sd-slip-table">卓 ${match.table_no}</strong>
                </header>
                <table class="sd-slip-grid">
                    <thead><tr><th>プレイヤー</th><th>勝</th><th>負</th><th>分</th></tr></thead>
                    <tbody>
                        <tr>
                            <td class="sd-slip-player"><strong>${p1Name}</strong><small>${p1Points}点</small></td>
                            <td class="sd-slip-box">□</td><td class="sd-slip-box">□</td><td class="sd-slip-box">□</td>
                        </tr>
                        <tr>
                            <td class="sd-slip-player"><strong>${p2Name}</strong><small>${p2Points}点</small></td>
                            <td class="sd-slip-box">□</td><td class="sd-slip-box">□</td><td class="sd-slip-box">□</td>
                        </tr>
                    </tbody>
                </table>
                <div class="sd-slip-foot">
                    <div>□ 両者負け　　□ 次戦から棄権（名前：＿＿＿＿＿＿）</div>
                    <div class="sd-slip-sign">確認サイン　P1：＿＿＿＿＿＿　P2：＿＿＿＿＿＿</div>
                </div>
            </article>`;
        }).join('');
        pages.push(`<div class="sd-slip-page">${cards}</div>`);
    }
    openPrintSheet('sd-print-slips', pages.join(''));
}

function printStandings() {
    const standings = calculateStandings(state.participantRecords, state.matchRecords);
    if (!standings.length) {
        notify('印刷する順位データがありません。', 'error');
        return;
    }
    const title = state.phase === 'finished' ? '最終順位表' : '途中順位表';
    const progress = state.phase === 'finished'
        ? '全' + state.completedRounds.length + '回戦 集計'
        : (state.completedRounds.length ? '第' + state.completedRounds.at(-1) + '回戦完了時点' : '第' + state.currentRound + '回戦 進行中');
    const meta = [eventName(), progress, standings.length + '名'].filter(Boolean).map(escapeHtml).join('　／　');
    const rows = standings.map((row, index) => `<tr>
        <th scope="row">${index + 1}</th>
        <td><span>${escapeHtml(row.player_name)}${row.drop_round === null ? '' : '（' + escapeHtml(dropLabel(row.drop_round)) + '）'}</span></td>
        <td class="sd-print-num"><strong>${row.match_points}</strong>${row.initial_match_points ? ' <small>(+' + row.initial_match_points + ')</small>' : ''}</td>
        <td class="sd-print-num">${row.wins}－${row.draws}－${row.losses}</td>
        <td class="sd-print-num">${row.omw_percent}%</td>
    </tr>`).join('');
    openPrintSheet('sd-print-standings', `<header><h1>${title}</h1><p>${meta}</p></header>
        <table>
            <thead><tr><th>順位</th><th>参加者名</th><th>勝ち点</th><th>勝・分・負</th><th>対戦相手の勝率</th></tr></thead>
            <tbody>${rows}</tbody>
        </table>`);
}

app.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    const nextPage = button.dataset.nav || button.dataset.navAction;
    if (nextPage) {
        if (nextPage === page || (draft && !confirm('編集中の変更を破棄しますか？'))) return;
        notify();
        switchPage(nextPage);
        return;
    }
    const id = button.dataset.id;
    const round = viewedRound;
    const action = button.dataset.action;
    notify();
    switch (action) {
        case 'open-event': runExclusive(() => openEvent(id)); break;
        case 'reset-pairings': runExclusive(() => resetEvent(true)); break;
        case 'reset-event': runExclusive(() => resetEvent()); break;
        case 'delete-event':
            if (confirm('「' + activeEvent.name + '」を削除します。元に戻せません。削除しますか？')) {
                runExclusive(async () => {
                    await flushWrites();
                    await storage.remove(activeEvent.id);
                    events = events.filter(event => event.id !== activeEvent.id);
                    applyEvent(null);
                    setSaveStatus('イベント未選択');
                    notify('イベントを削除しました。');
                });
            }
            break;
        case 'retry-save':
            if (writeError?.status === 409) {
                if (confirm('未保存の変更を破棄して最新データを読み込みますか？')) {
                    runExclusive(async () => {
                        const loaded = await storage.get(activeEvent?.id);
                        pendingWrite = null;
                        writeError = null;
                        updateEventSummary(loaded);
                        applyEvent(loaded);
                        setSaveStatus(loaded ? '保存済み' : '');
                        switchPage(state.phase === 'finished' ? 'standings' : state.phase === 'active' ? 'matchups' : 'registration', false);
                    });
                }
            } else flushWrites().catch(error => notify(error.message, 'error'));
            break;
        case 'go-to-current': switchPage(state.phase === 'finished' ? 'standings' : 'matchups'); break;
        case 'start': startEvent(); break;
        case 'remove-player': removePlayer(id); break;
        case 'view-round':
            if (draft && !confirm('編集中の変更を破棄しますか？')) break;
            viewedRound = Number(button.dataset.round);
            draft = null;
            renderMatchups();
            byId('round-tabs').querySelector('[aria-current]').focus();
            break;
        case 'generate':
            if (canChangePairings(round) && !roundMatches(round).length && activePlayers(round).length) {
                savePairings(round, suggestedPairs(round));
                byId('round-panel').querySelector('[data-result]:not(:disabled)')?.focus();
            }
            break;
        case 'edit-pairs': if (canChangePairings(round)) beginDraft(round); break;
        case 'redo-pairs': redoPairings(round); break;
        case 'suggest-pairs': beginDraft(round, true); break;
        case 'save-pairs': savePairings(round, draft.pairs, roundMatches(round)); break;
        case 'cancel-pairs':
            draft = null;
            renderMatchups();
            byId('round-panel').querySelector('[data-action="edit-pairs"]')?.focus();
            break;
        case 'drop-player': toggleWithdrawal(round, id); break;
        case 'print': printPairings(round); break;
        case 'print-slips': printMatchSlips(round); break;
        case 'print-standings': printStandings(); break;
        case 'timer-toggle':
            ensureAudioContext();
            updateTimerState(state.timer.running ? pauseTimerState(state.timer) : startTimerState(state.timer));
            break;
        case 'timer-reset':
            if (state.timer.running && !confirm('計測中のタイマーをリセットしますか？')) break;
            updateTimerState(resetTimerState(state.timer));
            break;
        case 'timer-preset':
            if (state.timer.running && !confirm('計測中のタイマーを変更してリセットしますか？')) break;
            updateTimerState(resetTimerState(state.timer, clampTimerMinutes(button.dataset.minutes) * 60), true);
            break;
        case 'timer-adjust':
            updateTimerState(adjustTimerState(state.timer, Number(button.dataset.delta)));
            break;
        case 'timer-sound':
            ensureAudioContext();
            updateTimerState({ ...state.timer, soundEnabled: !state.timer.soundEnabled }, true);
            break;
        case 'timer-fullscreen':
            openTimerOverlay();
            break;
        case 'timer-overlay-close':
            closeTimerOverlay();
            break;
        case 'complete': completeRound(round); break;
        case 'finish': finishEvent(); break;
        case 'import': byId('import-file').click(); break;
        case 'export': storage.export(eventSnapshot()); notify('参加者・対戦・順位のCSVのダウンロードを開始しました。'); break;
    }
});

app.addEventListener('submit', event => {
    event.preventDefault();
    if (busy) return;
    const form = event.target;
    if (form.id === 'create-event') {
        const input = byId('event-name-input');
        if (!input.value.trim()) return;
        runExclusive(async () => {
            await flushWrites();
            const created = await storage.create(input.value.trim(), emptyEvent());
            input.value = '';
            updateEventSummary(created);
            applyEvent(created);
            setSaveStatus('保存済み');
            switchPage('registration', false);
        });
    } else if (form.id === 'registration-form' && state.phase === 'setup') {
        const input = byId('participant-input');
        const names = input.value.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
        if (addPlayers(names)) input.value = '';
        input.focus();
    } else if (form.id === 'late-entry-form' && state.phase !== 'finished') {
        const name = byId('late-entry-name');
        const round = Number(byId('late-entry-round').value);
        const points = Number(byId('late-entry-points').value);
        if (addPlayers([name.value.trim()], round, points)) {
            name.value = '';
            byId('late-entry-points').value = '0';
            name.focus();
            if (state.phase === 'active' && round === state.currentRound && roundMatches(round).length) {
                notify('途中参加者を登録しました。対戦組み合わせの編集で追加してください。');
            }
        }
    } else if (form.id === 'timer-custom-form' && state.phase === 'active') {
        if (state.timer.running && !confirm('計測中のタイマーを変更してリセットしますか？')) return;
        const minutesInput = byId('timer-minutes-input');
        const minutes = clampTimerMinutes(minutesInput?.value);
        updateTimerState(resetTimerState(state.timer, minutes * 60), true);
        notify('制限時間を' + minutes + '分に設定しました。');
    }
});

document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && timerOverlayOpen) closeTimerOverlay();
});

byId('participant-input').addEventListener('keydown', event => {
    if (event.ctrlKey && event.key === 'Enter' && !event.isComposing && !byId('register-btn').disabled) {
        event.preventDefault();
        byId('registration-form').requestSubmit();
    }
});

app.addEventListener('change', event => {
    if (busy) return;
    const input = event.target;
    if (input.dataset.result) saveResult(viewedRound, input);
    if (input.dataset.seat) swapSeats(input);
    if (input.id === 'round-count') {
        state.roundCount = Number(input.value) || null;
        renderRegistration();
        scheduleSave();
    }
    if (input.id === 'event-title') {
        state.eventName = input.value.trim();
        byId('event-caption').textContent = eventName() || 'イベント運営';
        scheduleSave();
    }
    if (input.id === 'import-file' && input.files[0]) {
        const file = input.files[0];
        runExclusive(async () => {
            try {
                const next = normalizeEvent(await storage.import(file, eventSnapshot()));
                if (state.matchRecords.length && !confirm('現在のイベントのデータを、取り込んだデータに置き換えますか？')) return;
                applyEvent({ state: next });
                scheduleSave();
                switchPage(state.phase === 'finished' ? 'standings' : state.phase === 'active' ? 'matchups' : 'registration', false);
                notify('データを取り込みました。');
            } finally {
                input.value = '';
            }
        });
    }
});

function saveBeforeLeaving() {
    if (pendingWrite && !writeError) flushWrites().catch(() => {});
}

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveBeforeLeaving();
});
window.addEventListener('pagehide', saveBeforeLeaving);

runExclusive(async () => {
    if (storage.multiple) {
        events = await storage.list();
        setSaveStatus('イベント未選択');
    } else {
        const loaded = await storage.get();
        applyEvent(loaded);
        if (loaded) setSaveStatus('保存済み');
        if (state.phase === 'active') page = 'matchups';
        if (state.phase === 'finished') page = 'standings';
    }
});
