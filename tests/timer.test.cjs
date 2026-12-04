const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const path = require('node:path');

const context = vm.createContext({});
const code = readFileSync(path.join(__dirname, '../swiss-draw-wp/assets/timer.js'), 'utf8');
vm.runInContext(code, context);
const {
    defaultTimerState,
    clampTimerMinutes,
    normalizeTimerState,
    getTimerRemainingSeconds,
    formatTimerClock,
    getTimerPhase,
    startTimerState,
    pauseTimerState,
    resetTimerState,
    adjustTimerState
} = context;

test('初期状態と分数クランプが正しく機能する', () => {
    const initial = defaultTimerState();
    assert.equal(initial.durationSeconds, 1500);
    assert.equal(initial.remainingSeconds, 1500);
    assert.equal(initial.running, false);
    assert.equal(initial.endsAt, null);
    assert.equal(initial.soundEnabled, true);

    assert.equal(clampTimerMinutes(0), 25);
    assert.equal(clampTimerMinutes(-5), 25);
    assert.equal(clampTimerMinutes(250), 180);
    assert.equal(clampTimerMinutes(50), 50);
});

test('開始・経過・超過・一時停止の残り秒数計算が正確である', () => {
    const base = 1_700_000_000_000;
    const started = startTimerState(defaultTimerState(1), base);
    assert.equal(started.running, true);
    assert.equal(started.endsAt, base + 60_000);

    assert.equal(getTimerRemainingSeconds(started, base), 60);
    assert.equal(getTimerRemainingSeconds(started, base + 59_500), 1);
    assert.equal(getTimerRemainingSeconds(started, base + 60_000), 0);
    assert.equal(getTimerRemainingSeconds(started, base + 60_500), 0);
    assert.equal(getTimerRemainingSeconds(started, base + 61_000), -1);
    assert.equal(getTimerRemainingSeconds(started, base + 125_200), -65);

    const paused = pauseTimerState(started, base + 20_000);
    assert.equal(paused.running, false);
    assert.equal(paused.endsAt, null);
    assert.equal(paused.remainingSeconds, 40);
});

test('タイマー表示フォーマットと状態フェーズが正しく遷移する', () => {
    assert.equal(formatTimerClock(1500), '25:00');
    assert.equal(formatTimerClock(59), '00:59');
    assert.equal(formatTimerClock(0), '00:00');
    assert.equal(formatTimerClock(-5), '+00:05');
    assert.equal(formatTimerClock(-125), '+02:05');
    assert.equal(formatTimerClock(5400), '90:00');

    const base = 1_700_000_000_000;
    const idle = defaultTimerState(25);
    assert.equal(getTimerPhase(idle, base), 'idle');

    const running = startTimerState(idle, base);
    assert.equal(getTimerPhase(running, base + 10_000), 'running');
    assert.equal(getTimerPhase(running, base + 1200_000), 'warning');
    assert.equal(getTimerPhase(running, base + 1500_000), 'overtime');

    const paused = pauseTimerState(running, base + 10_000);
    assert.equal(getTimerPhase(paused, base + 20_000), 'paused');

    // 制限時間が5分以下の場合は残り5分警告にしない
    const shortTimer = startTimerState(defaultTimerState(5), base);
    assert.equal(getTimerPhase(shortTimer, base + 10_000), 'running');
});

test('動作中・停止中の+1分/-1分調整とリセットが正しく動作する', () => {
    const base = 1_700_000_000_000;
    const idle = defaultTimerState(25);
    const minusStopped = adjustTimerState(idle, -60, base);
    assert.equal(minusStopped.remainingSeconds, 1440);

    const running = startTimerState(idle, base);
    const extended = adjustTimerState(running, 60, base + 30_000);
    assert.equal(getTimerRemainingSeconds(extended, base + 30_000), 1530);

    const reset = resetTimerState(extended, 30 * 60);
    assert.equal(reset.durationSeconds, 1800);
    assert.equal(reset.remainingSeconds, 1800);
    assert.equal(reset.running, false);
    assert.equal(reset.endsAt, null);
});

test('破損した保存データも安全に正規化される', () => {
    const broken = normalizeTimerState({
        durationSeconds: -10,
        remainingSeconds: 'invalid',
        running: true,
        endsAt: null,
        soundEnabled: false
    });
    assert.equal(broken.durationSeconds, 1500);
    assert.equal(broken.remainingSeconds, 1500);
    assert.equal(broken.running, false);
    assert.equal(broken.endsAt, null);
    assert.equal(broken.soundEnabled, false);
});
