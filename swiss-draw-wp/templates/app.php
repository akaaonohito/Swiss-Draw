<div class="swiss-draw-app">
    <div class="container">
        <aside class="sidebar">
            <div class="logo">
                <span class="logo-icon">SD</span>
                <span class="logo-text">スイスドロー</span>
            </div>
            <nav class="nav-menu">
                <ul>
                    <li><a href="#" data-page="events" class="nav-link active"><span class="nav-icon">EV</span><span>イベント</span></a></li>
                    <li><a href="#" data-page="registration" class="nav-link"><span class="nav-icon">PL</span><span>参加者登録</span></a></li>
                    <li><a href="#" data-page="matchups" class="nav-link"><span class="nav-icon">RD</span><span>対戦組み合わせ</span></a></li>
                    <li><a href="#" data-page="edit-matchups" class="nav-link"><span class="nav-icon">ED</span><span>組み合わせ編集</span></a></li>
                    <li><a href="#" data-page="standings" class="nav-link"><span class="nav-icon">RK</span><span>順位表</span></a></li>
                </ul>
            </nav>
        </aside>

        <main class="main-content">
            <section id="events" class="page active">
                <div class="page-header">
                    <h1>イベント管理</h1>
                    <p class="page-subtitle">イベントを作成し、並行中のイベントを切り替えて進行できます</p>
                </div>

                <div class="event-toolbar">
                    <div class="input-section event-create">
                        <label for="event-name-input">新規イベント名</label>
                        <div class="event-create-row">
                            <input type="text" id="event-name-input" class="text-field" placeholder="例: 6月店舗大会 A">
                            <button class="btn btn-primary" id="create-event-btn">イベント作成</button>
                        </div>
                    </div>
                    <div class="active-event-card">
                        <span class="section-subtitle">選択中</span>
                        <strong id="active-event-name">未選択</strong>
                        <span id="save-status" class="save-status">未保存</span>
                    </div>
                </div>

                <div class="event-actions">
                    <button class="btn btn-success" id="reset-pairings-btn" disabled>参加者を引き継いで対戦リセット</button>
                    <button class="btn btn-danger" id="delete-event-btn" disabled>イベント削除</button>
                </div>

                <div class="participant-list-section">
                    <h2>イベント一覧</h2>
                    <div id="event-list" class="event-list">
                        <p class="empty-message">イベントを作成してください</p>
                    </div>
                </div>
            </section>

            <section id="registration" class="page">
                <div class="page-header">
                    <h1>イベント参加者登録</h1>
                    <p class="page-subtitle">参加者をまとめて登録してください</p>
                </div>

                <div class="registration-container">
                    <div class="input-section">
                        <label for="participant-input">参加者を入力（1行1人、改行で複数登録）</label>
                        <textarea id="participant-input" class="participant-textarea" placeholder="例：&#10;田中太郎&#10;鈴木花子&#10;佐藤次郎"></textarea>
                    </div>

                    <button class="btn btn-primary" id="register-btn">参加者を登録</button>

                    <div class="participant-list-section">
                        <h2>登録済み参加者 (<span id="participant-count">0</span>人)</h2>
                        <div id="participant-list" class="participant-list">
                            <p class="empty-message">参加者を登録してください</p>
                        </div>
                    </div>

                    <div class="action-buttons">
                        <button class="btn btn-success" id="start-btn" disabled>スイスドロー開始</button>
                        <button class="btn btn-secondary" id="reset-btn">参加者・対戦をリセット</button>
                    </div>

                    <div class="late-entry-section">
                        <h2>途中参加者登録</h2>
                        <p class="section-subtitle">スイスドロー開始後に参加する選手を登録</p>

                        <div class="late-entry-input">
                            <input type="text" id="late-entry-name" class="late-entry-field" placeholder="参加者名を入力">
                            <input type="number" id="late-entry-round" class="late-entry-field round-field" placeholder="開始ラウンド" min="1" value="1">
                            <input type="number" id="late-entry-points" class="late-entry-field points-field" placeholder="初期付与点" min="0" value="0">
                            <button class="btn btn-primary" id="add-late-entry-btn">追加</button>
                        </div>

                        <p class="section-subtitle">例: 遅刻参加に不戦勝相当を与えるなら 3 点、不戦敗なら 0 点のまま登録できます。</p>

                        <div id="late-entry-list" class="late-entry-list">
                            <p class="empty-message">途中参加者がいません</p>
                        </div>
                    </div>
                </div>
            </section>

            <section id="matchups" class="page">
                <div class="page-header">
                    <h1>対戦組み合わせ</h1>
                    <p class="page-subtitle">ラウンド毎の対戦組み合わせを管理</p>
                </div>

                <div class="match-controls">
                    <button class="btn btn-primary" id="generate-matchups-btn">自動組み合わせ生成</button>
                    <button class="btn btn-secondary" id="edit-matchups-btn">組み合わせ編集</button>
                </div>

                <div class="tabs-container">
                    <div class="tabs-header">
                        <div id="round-tabs" class="tabs-list">
                            <button class="tab-button active" data-round="1">ラウンド 1</button>
                            <button class="tab-button" data-round="2">ラウンド 2</button>
                            <button class="tab-button" data-round="3">ラウンド 3</button>
                            <button class="tab-button" data-round="4">ラウンド 4</button>
                            <button class="tab-button" data-round="5">ラウンド 5</button>
                        </div>
                    </div>
                    <div id="round-content" class="tabs-content">
                        <div class="tab-pane active" data-round="1"></div>
                        <div class="tab-pane" data-round="2"></div>
                        <div class="tab-pane" data-round="3"></div>
                        <div class="tab-pane" data-round="4"></div>
                        <div class="tab-pane" data-round="5"></div>
                    </div>
                </div>
            </section>

            <section id="edit-matchups" class="page">
                <div class="page-header">
                    <h1>対戦組み合わせ編集</h1>
                    <p class="page-subtitle">各ラウンドの対戦組み合わせを手動で編集。行追加で途中参加者やBYEの救済も可能です。</p>
                </div>

                <div class="edit-controls">
                    <select id="edit-round-select" class="round-select">
                        <option value="1">ラウンド 1</option>
                        <option value="2">ラウンド 2</option>
                        <option value="3">ラウンド 3</option>
                        <option value="4">ラウンド 4</option>
                        <option value="5">ラウンド 5</option>
                    </select>
                    <button class="btn btn-success" id="save-edits-btn">変更を保存</button>
                    <button class="btn btn-secondary" id="cancel-edits-btn">キャンセル</button>
                </div>

                <div id="edit-match-table" class="edit-match-table">
                    <p class="empty-message">編集するラウンドを選択してください</p>
                </div>
            </section>

            <section id="standings" class="page">
                <div class="page-header">
                    <h1>順位表</h1>
                    <p class="page-subtitle">現在の順位</p>
                </div>

                <div class="standings-container">
                    <table class="standings-table">
                        <thead>
                            <tr>
                                <th class="rank-col">順位</th>
                                <th class="name-col">選手名</th>
                                <th class="point-col">ポイント</th>
                                <th class="match-col">試合数</th>
                                <th class="omw-col">OMW%</th>
                                <th class="gw-col">GW%</th>
                                <th class="ogw-col">OGW%</th>
                            </tr>
                        </thead>
                        <tbody id="standings-body">
                            <tr><td colspan="7" class="empty-message">順位データがありません</td></tr>
                        </tbody>
                    </table>
                </div>
            </section>
        </main>
    </div>
</div>
