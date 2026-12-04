const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const path = require('node:path');

function createHarness() {
    const printedSheets = [];
    const notices = [];
    const classSet = new Set();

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
            return null;
        },
        querySelectorAll() { return []; }
    };

    const document = {
        visibilityState: 'visible',
        body: {
            classList: {
                add(name) { classSet.add(name); },
                remove(name) { classSet.delete(name); }
            },
            append(sheet) { printedSheets.push(sheet); }
        },
        querySelector(selector) {
            return selector === '.swiss-draw-app' ? appEl : null;
        },
        createElement() {
            return makeEl();
        },
        addEventListener() {}
    };

    const window = {
        SwissDrawStorage: {
            multiple: false,
            async get() { return null; },
            async save(_id, savedState) { return { state: savedState }; }
        },
        print() {
            assert.equal(classSet.has('swiss-draw-printing'), true);
        },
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
        confirm: () => true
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
    return { context, printedSheets, notices, classSet, ready };
}

test('マッチスリップ印刷はBYEを除外し、8卓ごとにページ分割される', async () => {
    const { context, printedSheets, classSet, ready } = createHarness();
    await ready;
    const participants = Array.from({ length: 19 }, (_, index) => ({
        player_id: 'p' + String(index + 1).padStart(3, '0'),
        player_name: index === 0 ? '<Alice & Bob>' : '選手' + (index + 1),
        start_round: 1,
        drop_round: '',
        initial_match_points: index === 0 ? 3 : 0
    }));
    const matches = [];
    for (let table = 1; table <= 9; table += 1) {
        matches.push({
            round: 1,
            table_no: table,
            player1_id: participants[(table - 1) * 2].player_id,
            player2_id: participants[(table - 1) * 2 + 1].player_id,
            is_bye: false,
            result: ''
        });
    }
    matches.push({
        round: 1,
        table_no: 10,
        player1_id: participants[18].player_id,
        player2_id: '',
        is_bye: true,
        result: 'win1'
    });

    context.applyEvent({
        state: {
            eventName: '店舗大会',
            phase: 'active',
            currentRound: 1,
            roundCount: 4,
            participantRecords: participants,
            matchRecords: matches,
            completedRounds: []
        }
    });

    context.printMatchSlips(1);
    assert.equal(classSet.has('swiss-draw-printing'), false);
    assert.equal(printedSheets.length, 1);

    const sheet = printedSheets[0];
    assert.equal(sheet.className, 'swiss-draw-print-sheet sd-print-slips');
    const pageMatches = sheet.innerHTML.match(/class="sd-slip-page"/g) || [];
    const cardMatches = sheet.innerHTML.match(/class="sd-slip-card"/g) || [];
    assert.equal(pageMatches.length, 2);
    assert.equal(cardMatches.length, 9);
    assert.match(sheet.innerHTML, /&lt;Alice &amp; Bob&gt;/);
    assert.doesNotMatch(sheet.innerHTML, /卓 10/);
});

test('順位表印刷は途中順位と最終順位を適切に出力する', async () => {
    const { context, printedSheets, ready } = createHarness();
    await ready;
    context.applyEvent({
        state: {
            eventName: '週末杯',
            phase: 'finished',
            currentRound: 2,
            roundCount: 2,
            completedRounds: [1, 2],
            participantRecords: [
                { player_id: 'p001', player_name: '田中 太郎', start_round: 1, drop_round: '', initial_match_points: 0 },
                { player_id: 'p002', player_name: '鈴木 花子', start_round: 1, drop_round: 1, initial_match_points: 0 }
            ],
            matchRecords: [
                { round: 1, table_no: 1, player1_id: 'p001', player2_id: 'p002', is_bye: false, result: 'win1' }
            ]
        }
    });

    context.printStandings();
    assert.equal(printedSheets.length, 1);
    const sheet = printedSheets[0];
    assert.equal(sheet.className, 'swiss-draw-print-sheet sd-print-standings');
    assert.match(sheet.innerHTML, /<h1>最終順位表<\/h1>/);
    assert.match(sheet.innerHTML, /週末杯/);
    assert.match(sheet.innerHTML, /田中 太郎/);
    assert.match(sheet.innerHTML, /鈴木 花子（第1回戦後に棄権）/);
});

test('ブラウザ版index.htmlとWordPress版app.phpのマークアップが一致している', () => {
    const html = readFileSync(path.join(__dirname, '../index.html'), 'utf8').replace(/\r\n/g, '\n');
    const php = readFileSync(path.join(__dirname, '../swiss-draw-wp/templates/app.php'), 'utf8').replace(/\r\n/g, '\n').trim();
    const start = html.indexOf('<div class="swiss-draw-app">');
    const end = html.lastIndexOf('</body>');
    assert.equal(html.slice(start, end).trim(), php);
});
