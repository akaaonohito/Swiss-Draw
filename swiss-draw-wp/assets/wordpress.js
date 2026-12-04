'use strict';

(() => {
    const config = window.SwissDrawWP;
    const revisions = new Map();

    async function request(path, method = 'GET', payload) {
        const url = new URL(config.restUrl, document.baseURI);
        if (url.searchParams.has('rest_route')) {
            url.searchParams.set('rest_route', url.searchParams.get('rest_route').replace(/\/$/, '') + path);
        } else {
            url.pathname = url.pathname.replace(/\/$/, '') + path;
        }
        const options = {
            method, headers: { 'X-WP-Nonce': config.nonce },
            credentials: 'same-origin'
        };
        if (payload) {
            options.headers['Content-Type'] = 'application/json';
            options.body = JSON.stringify(payload);
            options.keepalive = new TextEncoder().encode(options.body).length < 60000;
        }
        let response;
        try {
            response = await fetch(url, options);
        } catch {
            throw new Error('サーバーに接続できませんでした。');
        }
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            const message = response.status === 409 ? '別の画面で更新されました。最新データを読み込んでください。'
                : response.status === 401 || response.status === 403 ? 'イベントを管理できるアカウントでログインしてください。'
                    : data.message || 'サーバーとの通信に失敗しました。';
            const error = new Error(message);
            error.status = response.status;
            throw error;
        }
        if (data.id) revisions.set(data.id, Number(data.revision) || 0);
        return data;
    }

    window.SwissDrawStorage = {
        multiple: true,
        async list() { return (await request('/events')).events || []; },
        get(id) { return request('/events/' + encodeURIComponent(id)); },
        create(name, state) { return request('/events', 'POST', { name, state }); },
        save(id, state) { return request('/events/' + encodeURIComponent(id), 'PUT', { state, revision: revisions.get(id) }); },
        remove(id) { return request('/events/' + encodeURIComponent(id), 'DELETE', { revision: revisions.get(id) }); }
    };
})();
