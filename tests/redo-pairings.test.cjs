const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const path = require('node:path');

function createHarness(confirmResponses = []) {
    const confirmMessages = [];
    const notices = [];
    let confirmIndex = 0;

    const makeEl = (id = '') => ({
        id,
        hidden: false,
        disabled: false,
        value: '',
        textContent: '',
        innerHTML: '',
        dataset: {},
        className: '',
        inert: false,
        options: [{ textContent: '' }],
        focus() {},
        click() {},
        setAttribute() {},
        removeAttribute() {},
        querySelector() { return makeEl(); },
        querySelectorAll() { return []; },
        addEventListener() {},
        remove() {}
    });

    const elements = new Map();
    const getEl = id => {
        if (!elements.has(id)) elements.set(id, makeEl(id));
        return elements.get(id);
    };

    const appEl = {
        ...makeEl('app'),
        querySelector(selector) {
            if (selector.startsWith('#')) return getEl(selector.slice(1));
            return makeEl();
        },
        querySelectorAll() { return []; }
    };

    const document = {
        visibilityState: 'visible',
        body: {
            classList: { add() {}, remove() {} },
            append() {}
        },
        querySelector(selector) {
            return selector === '.swiss-draw-app' ? appEl : null;
        },
        createElement() { return makeEl(); },
        addEventListener() {}
    };

    const window = {
        SwissDrawStorage: {
            multiple: false,
            async get() { return null; },
            async save(_id, savedState) { return { state: savedState }; }
        },
        print() {},
        addEventListener() {}
    };

    const context = vm.createContext({
        window,
        document,
        structuredClone,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        confirm(message) {
            confirmMessages.push(message);
            const result = confirmResponses[confirmIndex];
            confirmIndex += 1;
            return result !== undefined ? result : true;
        }
    });

    const assetDir = path.join(__dirname, '../swiss-draw-wp/assets');
    for (const file of ['pairings.js', 'standings.js', 'timer.js', 'script.js']) {
        vm.runInContext(readFileSync(path.join(assetDir, file), 'utf8'), context, { filename: file });
    }

    const originalNotify = context.notify;
    context.notify = (message, kind) => {
        notices.push({ message, kind });
        return originalNotify(message, kind);
    };

    const ready = new Promise(resolve => setImmediate(resolve));
    return { context, confirmMessages, notices, ready };
}

function sampleState(overrides = {}) {
    return {
        eventName: 'テスト大会',
        phase: 'active',
        currentRound: 1,
        roundCount: 3,
        completedRounds: [],
        participantRecords: [
            { player_id: 'p001', player_name: '選手A', start_round: 1, drop_round: '', initial_match_points: 0 },
            { player_id: 'p002', player_name: '選手B', start_round: 1, drop_round: '', initial_match_points: 0 },
            { player_id: 'p003', player_name: '選手C', start_round: 1, drop_round: '', initial_match_points: 0 },
            { player_id: 'p004', player_name: '選手D', start_round: 1, drop_round: '', initial_match_points: 0 }
        ],
        matchRecords: [
            { round: 1, table_no: 1, player1_id: 'p001', player2_id: 'p002', is_bye: false, result: '' },
            { round: 1, table_no: 2, player1_id: 'p003', player2_id: 'p004', is_bye: false, result: '' }
        ],
        ...overrides
    };
}

test('対戦開始前は1回の確認でキャンセルでき、承認すればやり直される', async () => {
    const cancelHarness = createHarness([false]);
    await cancelHarness.ready;
    cancelHarness.context.applyEvent({ state: sampleState() });
    cancelHarness.context.redoPairings(1);

    assert.equal(cancelHarness.confirmMessages.length, 1);
    assert.match(cancelHarness.confirmMessages[0], /ペアリングをやり直しますか/);
    const kept = cancelHarness.context.roundMatches(1);
    assert.equal(kept[0].player1_id, 'p001');
    assert.equal(kept[0].player2_id, 'p002');

    const okHarness = createHarness([true]);
    await okHarness.ready;
    okHarness.context.applyEvent({ state: sampleState() });
    okHarness.context.redoPairings(1);

    assert.equal(okHarness.confirmMessages.length, 1);
    assert.equal(okHarness.context.roundMatches(1).length, 2);
    assert.ok(okHarness.notices.some(n => n.message.includes('ペアリングをやり直しました')));
});

test('対戦結果が入力済みの場合は2段階の強い警告を表示し、やり直しで結果がクリアされる', async () => {
    const matchesWithResult = [
        { round: 1, table_no: 1, player1_id: 'p001', player2_id: 'p002', is_bye: false, result: 'win1' },
        { round: 1, table_no: 2, player1_id: 'p003', player2_id: 'p004', is_bye: false, result: '' }
    ];

    // 2段階目でキャンセルした場合は元データを保持する
    const abortHarness = createHarness([true, false]);
    await abortHarness.ready;
    abortHarness.context.applyEvent({ state: sampleState({ matchRecords: matchesWithResult }) });
    abortHarness.context.redoPairings(1);

    assert.equal(abortHarness.confirmMessages.length, 2);
    assert.match(abortHarness.confirmMessages[0], /【警告】/);
    assert.match(abortHarness.confirmMessages[0], /1卓分/);
    assert.match(abortHarness.confirmMessages[1], /最終確認/);
    assert.equal(abortHarness.context.roundMatches(1)[0].result, 'win1');

    // 両方承認した場合はやり直され、通常対戦の結果がクリアされる
    const proceedHarness = createHarness([true, true]);
    await proceedHarness.ready;
    proceedHarness.context.applyEvent({ state: sampleState({ matchRecords: matchesWithResult }) });
    proceedHarness.context.redoPairings(1);

    assert.equal(proceedHarness.confirmMessages.length, 2);
    assert.ok(proceedHarness.context.roundMatches(1).every(match => match.result === ''));
});

test('結果未入力でもラウンドタイマーが開始済みなら対戦開始後として2段階の警告が出る', async () => {
    const harness = createHarness([true, false]);
    await harness.ready;
    const runningTimer = harness.context.startTimerState(harness.context.defaultTimerState(25));
    harness.context.applyEvent({ state: sampleState({ timer: runningTimer }) });
    harness.context.redoPairings(1);
    harness.context.updateTimerState(harness.context.pauseTimerState(runningTimer));

    assert.equal(harness.confirmMessages.length, 2);
    assert.match(harness.confirmMessages[0], /【警告】/);
    assert.match(harness.confirmMessages[0], /ラウンドタイマーが進行中/);
    assert.match(harness.confirmMessages[1], /最終確認/);
});

test('完了済みラウンドではペアリングやり直しは実行されない', async () => {
    const harness = createHarness([true, true]);
    await harness.ready;
    harness.context.applyEvent({
        state: sampleState({
            currentRound: 2,
            completedRounds: [1],
            matchRecords: [
                { round: 1, table_no: 1, player1_id: 'p001', player2_id: 'p002', is_bye: false, result: 'win1' },
                { round: 1, table_no: 2, player1_id: 'p003', player2_id: 'p004', is_bye: false, result: 'win2' }
            ]
        })
    });
    harness.context.redoPairings(1);
    assert.equal(harness.confirmMessages.length, 0);
    assert.equal(harness.context.roundMatches(1)[0].result, 'win1');
});
