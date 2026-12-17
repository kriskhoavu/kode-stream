package storage

import (
	"database/sql"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"kode-stream/internal/ai"
)

type SQLiteAISettingsRepository struct {
	db *sql.DB
	mu sync.Mutex
}

func (r *SQLiteAISettingsRepository) Load() (ai.Settings, error) {
	var raw string
	err := r.db.QueryRow(`SELECT settings_json FROM ai_settings WHERE id = 'default'`).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return ai.Settings{}, nil
	}
	if err != nil {
		return ai.Settings{}, err
	}
	var settings ai.Settings
	return settings, json.Unmarshal([]byte(raw), &settings)
}

func (r *SQLiteAISettingsRepository) Save(settings ai.Settings) (ai.Settings, error) {
	raw, err := encodeJSON(settings)
	if err != nil {
		return ai.Settings{}, err
	}
	_, err = r.db.Exec(`INSERT INTO ai_settings (id, settings_json, updated_at) VALUES ('default', ?, ?) ON CONFLICT(id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`, raw, formatTime(time.Now().UTC()))
	return settings, err
}
