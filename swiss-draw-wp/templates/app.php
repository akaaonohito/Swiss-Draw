<div class="swiss-draw-app">
    <div class="sd-shell" id="workspace">
        <header class="sd-top">
            <div class="sd-bar">
                <div class="sd-brand">
                    <span class="sd-brand-mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
                    <div><strong>スイスドロー</strong><small id="event-caption">イベント運営</small></div>
                </div>
                <div class="sd-save">
                    <button type="button" class="sd-header-timer" id="header-timer" data-nav-action="matchups" hidden></button>
                    <span id="save-status" role="status"></span>
                    <button type="button" class="sd-button sd-compact" id="retry-save" data-action="retry-save" hidden>保存を再試行</button>
                </div>
            </div>
            <nav class="sd-nav" aria-label="大会運営">
                <button type="button" data-nav="events" hidden>イベント</button>
                <button type="button" data-nav="registration">参加者登録</button>
                <button type="button" data-nav="matchups">対戦組み合わせ</button>
                <button type="button" data-nav="standings">順位表</button>
            </nav>
        </header>

        <div class="sd-content">
            <div class="sd-notice" id="notice" role="status" hidden></div>

            <section id="events" data-view hidden>
                <div class="sd-page-header">
                    <h1 tabindex="-1">イベント管理</h1>
                    <p>イベントを作成するか、一覧から進行するイベントを選んでください。</p>
                </div>
                <div class="sd-grid">
                    <form class="sd-card sd-stack" id="create-event">
                        <h2>新規イベント</h2>
                        <label for="event-name-input">イベント名</label>
                        <input type="text" id="event-name-input" placeholder="例　12月の店舗大会" required>
                        <div><button type="submit" class="sd-button sd-primary">イベントを作成</button></div>
                    </form>
                    <div class="sd-card sd-stack">
                        <h2>イベント一覧</h2>
                        <div class="sd-event-list" id="event-list"></div>
                    </div>
                </div>
                <div class="sd-card sd-stack sd-section-gap" id="event-actions" hidden>
                    <h2 id="selected-event"></h2>
                    <div class="sd-actions">
                        <button type="button" class="sd-button" data-action="reset-pairings">参加者を引き継いで対戦リセット</button>
                        <button type="button" class="sd-button sd-danger" data-action="delete-event">イベントを削除</button>
                    </div>
                </div>
            </section>

            <section id="registration" data-view>
                <div class="sd-page-header">
                    <h1 tabindex="-1">参加者登録</h1>
                    <p>最大32人・5回戦までの大会を進行できます。</p>
                </div>
                <div class="sd-grid">
                    <div class="sd-card sd-stack">
                        <div class="sd-stack" id="registration-controls">
                            <div class="sd-field" id="event-title-field">
                                <label for="event-title">イベント名（任意）</label>
                                <input type="text" id="event-title" placeholder="例　12月の店舗大会">
                            </div>
                            <form class="sd-stack" id="registration-form">
                                <div class="sd-field">
                                    <label for="participant-input">参加者名（1行に1人）</label>
                                    <textarea id="participant-input" rows="5" placeholder="田中 太郎&#10;鈴木 花子&#10;佐藤 次郎" required></textarea>
                                </div>
                                <div><button type="submit" class="sd-button" id="register-btn">参加者を登録</button></div>
                            </form>
                            <div class="sd-start">
                                <div class="sd-field">
                                    <label for="round-count">予定ラウンド数</label>
                                    <select id="round-count" aria-describedby="round-count-help">
                                        <option value="">自動</option>
                                        <option value="1">1回戦</option>
                                        <option value="2">2回戦</option>
                                        <option value="3">3回戦</option>
                                        <option value="4">4回戦</option>
                                        <option value="5">5回戦</option>
                                    </select>
                                    <small id="round-count-help">第1回戦の参加者を2人以上登録すると開始できます。</small>
                                </div>
                                <button type="button" class="sd-button sd-primary" id="start-btn" data-action="start" disabled>イベントを開始</button>
                            </div>
                        </div>
                        <p id="registration-progress" hidden></p>
                        <div id="go-to-current" hidden><button type="button" class="sd-button sd-primary" data-action="go-to-current">対戦組み合わせへ</button></div>
                    </div>
                    <div class="sd-card sd-stack">
                        <div class="sd-card-header"><h2>登録済みの参加者</h2><span id="participant-count">0 / 32人</span></div>
                        <ul class="sd-roster" id="participant-list"></ul>
                    </div>
                </div>
                <details class="sd-card sd-section-gap" id="late-entry">
                    <summary>途中参加者を追加</summary>
                    <form class="sd-late-form" id="late-entry-form">
                        <div class="sd-field"><label for="late-entry-name">参加者名</label><input id="late-entry-name" type="text" required></div>
                        <div class="sd-field"><label for="late-entry-round">参加開始ラウンド</label><input id="late-entry-round" type="number" min="1" max="5" required></div>
                        <div class="sd-field"><label for="late-entry-points">初期付与点</label><input id="late-entry-points" type="number" value="0" min="0" step="1" required></div>
                        <button type="submit" class="sd-button" id="add-late-entry-btn">途中参加者を登録</button>
                    </form>
                </details>
                <details class="sd-card sd-section-gap" id="file-actions">
                    <summary>データの入出力</summary>
                    <div class="sd-actions sd-detail-actions">
                        <button type="button" class="sd-button" data-action="import">CSV・JSONを取り込む</button>
                        <input type="file" id="import-file" accept=".json,.csv" hidden>
                        <button type="button" class="sd-button" id="export-btn" data-action="export">CSVを書き出す</button>
                        <button type="button" class="sd-button sd-danger" id="registration-reset" data-action="reset-event" hidden>イベントをリセット</button>
                    </div>
                </details>
            </section>

            <section id="matchups" data-view hidden>
                <div class="sd-page-header">
                    <h1 tabindex="-1">対戦組み合わせ</h1>
                    <p>組み合わせを作成し、すべての結果を入力してからラウンドを完了します。</p>
                </div>
                <div id="round-timer" class="sd-card sd-timer-card" aria-label="ラウンドタイマー" hidden></div>
                <div id="round-tabs" class="sd-round-tabs" role="group" aria-label="表示するラウンド"></div>
                <div id="round-panel" class="sd-card" aria-label="ラウンドの対戦表"></div>
            </section>

            <section id="standings" data-view hidden>
                <div class="sd-page-header sd-page-header-row">
                    <div>
                        <h1 id="standings-title" tabindex="-1">順位表</h1>
                        <p id="standings-description"></p>
                    </div>
                    <div class="sd-actions">
                        <button type="button" class="sd-button" id="print-standings-btn" data-action="print-standings" disabled>順位表を印刷</button>
                    </div>
                </div>
                <div class="sd-card">
                    <div class="sd-table-wrap">
                        <table class="sd-table sd-standings">
                            <thead><tr><th scope="col">順位</th><th scope="col">参加者名</th><th scope="col">勝ち点</th>
                                <th scope="col">勝・分・負</th><th scope="col">対戦相手の勝率</th></tr></thead>
                            <tbody id="standings-body"></tbody>
                        </table>
                    </div>
                </div>
                <div class="sd-actions sd-final-actions" id="final-actions" hidden>
                    <button type="button" class="sd-button sd-danger" data-action="reset-event">イベントをリセット</button>
                </div>
            </section>
        </div>
    </div>
    <div id="timer-overlay" class="sd-timer-overlay" role="dialog" aria-modal="true" aria-label="ラウンドタイマー モニター表示" hidden>
        <div class="sd-timer-overlay-inner">
            <div class="sd-timer-overlay-caption" id="timer-overlay-caption"></div>
            <div class="sd-timer-overlay-badge" id="timer-overlay-badge"></div>
            <div class="sd-timer-overlay-clock" id="timer-overlay-clock"></div>
            <div class="sd-actions sd-timer-overlay-actions">
                <button type="button" class="sd-button sd-primary" id="timer-overlay-toggle" data-action="timer-toggle">開始</button>
                <button type="button" class="sd-button" data-action="timer-adjust" data-delta="60">+1分</button>
                <button type="button" class="sd-button" data-action="timer-adjust" data-delta="-60">-1分</button>
                <button type="button" class="sd-button" data-action="timer-reset">リセット</button>
                <button type="button" class="sd-button" data-action="timer-overlay-close">閉じる</button>
            </div>
        </div>
    </div>
</div>
