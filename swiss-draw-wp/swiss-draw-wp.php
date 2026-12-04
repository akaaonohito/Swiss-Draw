<?php
/**
 * Plugin Name: Swiss Draw Frontend Manager
 * Description: Frontend Swiss draw event manager with multiple event support.
 * Version: 1.1.0
 * Author: Swiss Draw
 * Text Domain: swiss-draw-wp
 */

if (!defined('ABSPATH')) {
    exit;
}

final class Swiss_Draw_WP_Plugin
{
    private const OPTION_KEY = 'swiss_draw_wp_events';
    private const REST_NAMESPACE = 'swiss-draw/v1';

    public function __construct()
    {
        add_action('wp_enqueue_scripts', [$this, 'register_assets']);
        add_action('rest_api_init', [$this, 'register_routes']);
        add_shortcode('swiss_draw', [$this, 'render_shortcode']);
    }

    public function register_assets(): void
    {
        $base_url = plugin_dir_url(__FILE__);
        $style_path = __DIR__ . '/assets/style.css';

        wp_register_style(
            'swiss-draw-wp',
            $base_url . 'assets/style.css',
            [],
            (string) filemtime($style_path)
        );

        $scripts = [
            'swiss-draw-storage' => 'wordpress.js',
            'swiss-draw-pairings' => 'pairings.js',
            'swiss-draw-standings' => 'standings.js',
            'swiss-draw-timer' => 'timer.js',
            'swiss-draw-wp' => 'script.js',
        ];
        foreach ($scripts as $handle => $file) {
            $deps = $handle === 'swiss-draw-wp' ? ['swiss-draw-storage', 'swiss-draw-pairings', 'swiss-draw-standings', 'swiss-draw-timer'] : [];
            wp_register_script($handle, $base_url . 'assets/' . $file, $deps, (string) filemtime(__DIR__ . '/assets/' . $file), true);
        }
    }

    public function render_shortcode(): string
    {
        wp_enqueue_style('swiss-draw-wp');
        wp_enqueue_script('swiss-draw-wp');
        wp_localize_script('swiss-draw-storage', 'SwissDrawWP', [
            'restUrl' => esc_url_raw(rest_url(self::REST_NAMESPACE)),
            'nonce' => wp_create_nonce('wp_rest'),
        ]);

        ob_start();
        include __DIR__ . '/templates/app.php';
        return ob_get_clean();
    }

    public function register_routes(): void
    {
        register_rest_route(self::REST_NAMESPACE, '/events', [
            [
                'methods' => WP_REST_Server::READABLE,
                'callback' => [$this, 'list_events'],
                'permission_callback' => [$this, 'can_manage_frontend'],
            ],
            [
                'methods' => WP_REST_Server::CREATABLE,
                'callback' => [$this, 'create_event'],
                'permission_callback' => [$this, 'can_manage_frontend'],
            ],
        ]);

        register_rest_route(self::REST_NAMESPACE, '/events/(?P<id>[A-Za-z0-9_-]+)', [
            [
                'methods' => WP_REST_Server::READABLE,
                'callback' => [$this, 'get_event'],
                'permission_callback' => [$this, 'can_manage_frontend'],
            ],
            [
                'methods' => WP_REST_Server::EDITABLE,
                'callback' => [$this, 'update_event'],
                'permission_callback' => [$this, 'can_manage_frontend'],
            ],
            [
                'methods' => WP_REST_Server::DELETABLE,
                'callback' => [$this, 'delete_event'],
                'permission_callback' => [$this, 'can_manage_frontend'],
            ],
        ]);
    }

    public function can_manage_frontend(): bool
    {
        return current_user_can('edit_posts');
    }

    public function list_events(): WP_REST_Response
    {
        $events = $this->get_events();
        $summary = array_map(static function (array $event): array {
            return [
                'id' => $event['id'],
                'name' => $event['name'],
                'createdAt' => $event['createdAt'] ?? '',
                'updatedAt' => $event['updatedAt'] ?? '',
                'participantCount' => count($event['state']['participantRecords'] ?? []),
                'currentRound' => $event['state']['currentRound'] ?? 1,
                'roundCount' => $event['state']['roundCount'] ?? null,
                'phase' => $event['state']['phase'] ?? (empty($event['state']['matchRecords']) ? 'setup' : 'active'),
            ];
        }, array_values($events));

        usort($summary, static function (array $a, array $b): int {
            return strcmp($b['updatedAt'], $a['updatedAt']);
        });

        return new WP_REST_Response(['events' => $summary]);
    }

    public function create_event(WP_REST_Request $request): WP_REST_Response
    {
        $name = sanitize_text_field((string) $request->get_param('name'));
        if ($name === '') {
            return new WP_REST_Response(['message' => 'イベント名を入力してください'], 400);
        }

        $id = wp_generate_uuid4();
        $now = current_time('mysql', true);
        $state_param = $request->get_param('state');
        $state = $this->sanitize_state(is_array($state_param) ? $state_param : []);

        $event = [
            'id' => $id,
            'name' => $name,
            'createdAt' => $now,
            'updatedAt' => $now,
            'revision' => 1,
            'state' => $state,
        ];

        return $this->mutate_events(static function (array &$events) use ($event): WP_REST_Response {
            $events[$event['id']] = $event;
            return new WP_REST_Response($event, 201);
        });
    }

    public function get_event(WP_REST_Request $request): WP_REST_Response
    {
        $events = $this->get_events();
        $id = sanitize_key((string) $request['id']);

        if (!isset($events[$id])) {
            return new WP_REST_Response(['message' => 'イベントが見つかりません'], 404);
        }

        return new WP_REST_Response($events[$id]);
    }

    public function update_event(WP_REST_Request $request): WP_REST_Response
    {
        $id = sanitize_key((string) $request['id']);
        $revision = (int) $request->get_param('revision');
        $name = sanitize_text_field((string) $request->get_param('name'));
        $state = $request->has_param('state') ? $this->sanitize_state((array) $request->get_param('state')) : null;
        return $this->mutate_events(function (array &$events) use ($id, $revision, $name, $state): WP_REST_Response {
            $error = $this->check_revision($events, $id, $revision);
            if ($error) {
                return $error;
            }
            if ($name !== '') {
                $events[$id]['name'] = $name;
            }
            if ($state !== null) {
                $events[$id]['state'] = $state;
            }
            $events[$id]['updatedAt'] = current_time('mysql', true);
            $events[$id]['revision'] = $revision + 1;
            return new WP_REST_Response($events[$id]);
        });
    }

    public function delete_event(WP_REST_Request $request): WP_REST_Response
    {
        $id = sanitize_key((string) $request['id']);
        $revision = (int) $request->get_param('revision');
        return $this->mutate_events(function (array &$events) use ($id, $revision): WP_REST_Response {
            $error = $this->check_revision($events, $id, $revision);
            if ($error) {
                return $error;
            }
            unset($events[$id]);
            return new WP_REST_Response(['deleted' => true]);
        });
    }

    private function check_revision(array $events, string $id, int $revision): ?WP_REST_Response
    {
        if (!isset($events[$id])) {
            return new WP_REST_Response(['message' => 'イベントが見つかりません'], 404);
        }
        if ((int) ($events[$id]['revision'] ?? 0) !== $revision) {
            return new WP_REST_Response(['message' => 'イベントが別の画面で更新されました'], 409);
        }
        return null;
    }

    private function read_event_option(): ?string
    {
        global $wpdb;
        return $wpdb->get_var($wpdb->prepare(
            "SELECT option_value FROM {$wpdb->options} WHERE option_name = %s",
            self::OPTION_KEY
        ));
    }

    private function get_events(): array
    {
        $events = maybe_unserialize($this->read_event_option());
        return is_array($events) ? $events : [];
    }

    private function mutate_events(callable $mutation): WP_REST_Response
    {
        global $wpdb;
        // Compare against the version read from the database so writes to different events can retry safely.
        for ($attempt = 0; $attempt < 5; $attempt++) {
            $previous = $this->read_event_option();
            $events = maybe_unserialize($previous);
            $events = is_array($events) ? $events : [];
            $response = $mutation($events);
            if ($response->get_status() >= 400) {
                return $response;
            }
            $value = maybe_serialize($events);
            if ($previous === null) {
                $written = $wpdb->query($wpdb->prepare(
                    "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'no')",
                    self::OPTION_KEY,
                    $value
                ));
            } else {
                $written = $wpdb->query($wpdb->prepare(
                    "UPDATE {$wpdb->options} SET option_value = %s WHERE option_name = %s AND BINARY option_value = %s",
                    $value,
                    self::OPTION_KEY,
                    $previous
                ));
            }
            if ($written === 1) {
                wp_cache_delete(self::OPTION_KEY, 'options');
                wp_cache_delete('alloptions', 'options');
                wp_cache_delete('notoptions', 'options');
                return $response;
            }
            if ($written === false) {
                break;
            }
        }
        return new WP_REST_Response(['message' => 'サーバーに保存できませんでした。もう一度お試しください。'], 503);
    }

    private function sanitize_state(array $state): array
    {
        $participants = array_filter((array) ($state['participants'] ?? []), 'is_scalar');
        $participant_records = array_filter((array) ($state['participantRecords'] ?? []), 'is_array');
        $late_entries = array_filter((array) ($state['lateEntries'] ?? []), 'is_array');
        $match_records = array_filter((array) ($state['matchRecords'] ?? []), 'is_array');
        $round_count = absint($state['roundCount'] ?? 0);
        $phase = $state['phase'] ?? ($match_records ? 'active' : 'setup');

        return [
            'participants' => array_values(array_map('sanitize_text_field', $participants)),
            'participantRecords' => array_values(array_map([$this, 'sanitize_participant'], $participant_records)),
            'lateEntries' => array_values(array_map([$this, 'sanitize_late_entry'], $late_entries)),
            'matchRecords' => array_values(array_map([$this, 'sanitize_match'], $match_records)),
            'currentRound' => max(1, min(5, absint($state['currentRound'] ?? 1))),
            'roundCount' => $round_count ? min(5, $round_count) : null,
            'phase' => in_array($phase, ['setup', 'active', 'finished'], true) ? $phase : 'setup',
            'completedRounds' => array_values(array_filter(array_map('absint', (array) ($state['completedRounds'] ?? [])), static function (int $round): bool {
                return $round >= 1 && $round <= 5;
            })),
            'timer' => $this->sanitize_timer(is_array($state['timer'] ?? null) ? $state['timer'] : []),
        ];
    }

    private function sanitize_timer(array $timer): array
    {
        $min_seconds = 60;
        $max_seconds = 180 * 60;
        $duration = absint($timer['durationSeconds'] ?? 1500);
        if ($duration < $min_seconds || $duration > $max_seconds) {
            $duration = 1500;
        }
        $remaining = isset($timer['remainingSeconds']) && is_numeric($timer['remainingSeconds'])
            ? max(-$max_seconds, min($max_seconds, intval($timer['remainingSeconds'])))
            : $duration;
        $ends_at = isset($timer['endsAt']) && is_numeric($timer['endsAt']) && (float) $timer['endsAt'] > 0
            ? (float) $timer['endsAt']
            : null;
        $running = !empty($timer['running']) && $ends_at !== null;

        return [
            'durationSeconds' => $duration,
            'remainingSeconds' => $remaining,
            'running' => $running,
            'endsAt' => $running ? $ends_at : null,
            'soundEnabled' => array_key_exists('soundEnabled', $timer) ? (bool) $timer['soundEnabled'] : true,
        ];
    }

    private function sanitize_participant(array $participant): array
    {
        $drop_round = $participant['drop_round'] ?? '';
        return [
            'player_id' => sanitize_key((string) ($participant['player_id'] ?? '')),
            'player_name' => sanitize_text_field((string) ($participant['player_name'] ?? '')),
            'start_round' => max(1, min(5, absint($participant['start_round'] ?? 1))),
            'drop_round' => $drop_round === '' ? '' : min(5, absint($drop_round)),
            'initial_match_points' => intval($participant['initial_match_points'] ?? 0),
        ];
    }

    private function sanitize_late_entry(array $entry): array
    {
        return [
            'name' => sanitize_text_field((string) ($entry['name'] ?? '')),
            'round' => max(1, min(5, absint($entry['round'] ?? 1))),
            'initial_match_points' => intval($entry['initial_match_points'] ?? 0),
        ];
    }

    private function sanitize_match(array $match): array
    {
        $allowed_results = ['', 'win1', 'win2', 'draw', 'double_loss'];
        $result = sanitize_key((string) ($match['result'] ?? ''));

        return [
            'round' => max(1, min(5, absint($match['round'] ?? 1))),
            'table_no' => absint($match['table_no'] ?? 1),
            'player1_id' => sanitize_key((string) ($match['player1_id'] ?? '')),
            'player2_id' => sanitize_key((string) ($match['player2_id'] ?? '')),
            'result' => in_array($result, $allowed_results, true) ? $result : '',
            'player1_forfeit' => (bool) ($match['player1_forfeit'] ?? false),
            'player2_forfeit' => (bool) ($match['player2_forfeit'] ?? false),
            'is_bye' => (bool) ($match['is_bye'] ?? false),
            'pairing_warning' => sanitize_key((string) ($match['pairing_warning'] ?? '')),
        ];
    }
}

new Swiss_Draw_WP_Plugin();
