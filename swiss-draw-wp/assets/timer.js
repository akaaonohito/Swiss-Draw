'use strict';

const DEFAULT_TIMER_MINUTES = 25;
const MIN_TIMER_MINUTES = 1;
const MAX_TIMER_MINUTES = 180;
const TIMER_PRESET_MINUTES = [15, 25, 30, 50];
const TIMER_WARNING_SECONDS = 300;

/**
 * ラウンドタイマーの初期状態を返す。
 * @param {number} minutes 制限時間（分）
 */
function defaultTimerState(minutes = DEFAULT_TIMER_MINUTES) {
    const clampedMinutes = clampTimerMinutes(minutes);
    const durationSeconds = clampedMinutes * 60;
    return {
        durationSeconds,
        remainingSeconds: durationSeconds,
        running: false,
        endsAt: null,
        soundEnabled: true
    };
}

/**
 * 分単位の設定値を許容範囲に収める。
 * @param {number} value 分数
 */
function clampTimerMinutes(value) {
    const parsed = Math.trunc(Number(value));
    if (!Number.isFinite(parsed) || parsed < MIN_TIMER_MINUTES) return DEFAULT_TIMER_MINUTES;
    return Math.min(MAX_TIMER_MINUTES, parsed);
}

/**
 * 外部入力や保存データからタイマー状態を正規化する。
 * @param {object} input 保存済みタイマー状態
 */
function normalizeTimerState(input = {}) {
    const defaults = defaultTimerState();
    if (!input || typeof input !== 'object') return defaults;

    const rawDuration = Math.trunc(Number(input.durationSeconds));
    const minSeconds = MIN_TIMER_MINUTES * 60;
    const maxSeconds = MAX_TIMER_MINUTES * 60;
    const durationSeconds = Number.isFinite(rawDuration) && rawDuration >= minSeconds
        ? Math.min(maxSeconds, rawDuration)
        : defaults.durationSeconds;

    const rawRemaining = Math.trunc(Number(input.remainingSeconds));
    const remainingSeconds = Number.isFinite(rawRemaining)
        ? Math.max(-maxSeconds, Math.min(maxSeconds, rawRemaining))
        : durationSeconds;

    const endsAtNum = input.endsAt == null || input.endsAt === '' ? null : Number(input.endsAt);
    const hasEndsAt = endsAtNum !== null && Number.isFinite(endsAtNum) && endsAtNum > 0;
    const running = Boolean(input.running) && hasEndsAt;

    return {
        durationSeconds,
        remainingSeconds,
        running,
        endsAt: running ? endsAtNum : null,
        soundEnabled: input.soundEnabled !== undefined ? Boolean(input.soundEnabled) : true
    };
}

/**
 * 現在時刻における残り秒数（時間切れ後は負の秒数）を算出する。
 * @param {object} timer タイマー状態
 * @param {number} now 現在時刻（ミリ秒）
 */
function getTimerRemainingSeconds(timer, now = Date.now()) {
    if (!timer) return DEFAULT_TIMER_MINUTES * 60;
    if (timer.running && Number.isFinite(timer.endsAt)) {
        const diffMs = timer.endsAt - now;
        if (diffMs > 0) return Math.ceil(diffMs / 1000);
        const overtime = Math.floor((-diffMs) / 1000);
        return overtime === 0 ? 0 : -overtime;
    }
    return Math.trunc(Number(timer.remainingSeconds) || 0);
}

/**
 * 残り秒数（負値は超過時間）を表示文字列に整形する。
 * @param {number} seconds 秒数
 */
function formatTimerClock(seconds) {
    const safeSeconds = Math.trunc(Number(seconds) || 0);
    const prefix = safeSeconds < 0 ? '+' : '';
    const abs = Math.abs(safeSeconds);
    const minutes = Math.floor(abs / 60);
    const secs = abs % 60;
    return prefix + String(minutes).padStart(2, '0') + ':' + String(secs).padStart(2, '0');
}

/**
 * タイマーの表示状態（idle / running / paused / warning / overtime）を返す。
 * @param {object} timer タイマー状態
 * @param {number} now 現在時刻（ミリ秒）
 */
function getTimerPhase(timer, now = Date.now()) {
    const remaining = getTimerRemainingSeconds(timer, now);
    if (remaining <= 0) return 'overtime';
    const isStarted = timer.running || remaining !== timer.durationSeconds;
    if (isStarted && remaining <= TIMER_WARNING_SECONDS && timer.durationSeconds > TIMER_WARNING_SECONDS) {
        return 'warning';
    }
    if (timer.running) return 'running';
    return remaining === timer.durationSeconds ? 'idle' : 'paused';
}

/**
 * タイマーを開始した新しい状態を返す。
 * @param {object} timer タイマー状態
 * @param {number} now 現在時刻（ミリ秒）
 */
function startTimerState(timer, now = Date.now()) {
    const current = normalizeTimerState(timer);
    if (current.running) return current;
    return {
        ...current,
        running: true,
        endsAt: now + current.remainingSeconds * 1000
    };
}

/**
 * タイマーを一時停止した新しい状態を返す。
 * @param {object} timer タイマー状態
 * @param {number} now 現在時刻（ミリ秒）
 */
function pauseTimerState(timer, now = Date.now()) {
    const current = normalizeTimerState(timer);
    if (!current.running) return current;
    return {
        ...current,
        remainingSeconds: getTimerRemainingSeconds(current, now),
        running: false,
        endsAt: null
    };
}

/**
 * タイマーを指定時間（省略時は現在の制限時間）でリセットした新しい状態を返す。
 * @param {object} timer タイマー状態
 * @param {number} [durationSeconds] 新しい制限時間（秒）
 */
function resetTimerState(timer, durationSeconds) {
    const current = normalizeTimerState(timer);
    const nextDuration = durationSeconds !== undefined
        ? normalizeTimerState({ durationSeconds }).durationSeconds
        : current.durationSeconds;
    return {
        ...current,
        durationSeconds: nextDuration,
        remainingSeconds: nextDuration,
        running: false,
        endsAt: null
    };
}

/**
 * タイマーの残り時間を増減した新しい状態を返す（延長・調整用）。
 * @param {object} timer タイマー状態
 * @param {number} deltaSeconds 増減する秒数
 * @param {number} now 現在時刻（ミリ秒）
 */
function adjustTimerState(timer, deltaSeconds, now = Date.now()) {
    const current = normalizeTimerState(timer);
    const delta = Math.trunc(Number(deltaSeconds) || 0);
    if (!delta) return current;
    const maxSeconds = MAX_TIMER_MINUTES * 60;
    if (current.running && Number.isFinite(current.endsAt)) {
        const nextRemaining = Math.max(-maxSeconds, Math.min(maxSeconds, getTimerRemainingSeconds(current, now) + delta));
        return {
            ...current,
            remainingSeconds: nextRemaining,
            endsAt: now + nextRemaining * 1000
        };
    }
    const nextRemaining = Math.max(0, Math.min(maxSeconds, current.remainingSeconds + delta));
    return {
        ...current,
        remainingSeconds: nextRemaining
    };
}
