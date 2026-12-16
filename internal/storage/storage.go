package storage

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"

	"kode-stream/internal/ai"
	"kode-stream/internal/audit"
	"kode-stream/internal/canvas"
	appgit "kode-stream/internal/git"
	harnessdomain "kode-stream/internal/harness/domain"
	itemindex "kode-stream/internal/item/index"
	"kode-stream/internal/knowledge"
	"kode-stream/internal/navigation"
	"kode-stream/internal/system"
	"kode-stream/internal/workspace/registry"
)

// EnvSQLitePath moves the store. It defaults to kode-stream.db in the data directory.
const EnvSQLitePath = "KODE_STREAM_SQLITE_PATH"

// Start refuses the settings of the stores that went, so that a stale setting is not ignored.
var removedSettings = []struct{ name, reason string }{
	{"KODE_STREAM_STORAGE_OPTION", "The store is SQLite, one file in the data directory"},
	{"KODE_STREAM_STORAGE_DRIVER", "The store is SQLite, one file in the data directory"},
	{"KODE_STREAM_DATABASE_URL", "The store is SQLite, one file in the data directory, and it starts empty: nothing is read from Postgres"},
	{"KODE_STREAM_MIGRATIONS", "The store applies its migrations at start"},
}

type Config struct {
	SQLitePath string
}

type AppOwnedState struct {
	Config         Config
	Workspaces     registry.Repository
	Items          itemindex.Repository
	ImportStatus   ImportStatusRepository
	Audit          audit.Repository
	Navigation     navigation.Repository
	AISettings     ai.SettingsStore
	Canvas         canvas.Repository
	SessionRecords ai.SessionRecordRepository
	Knowledge      *knowledge.Store
	SQLStore       *SQLStore
	StatusService  *StorageStatusService
	Harness        harnessdomain.Repository
}

type ImportStatusRepository interface {
	ImportCompleted(string) (bool, error)
	MarkImportCompleted(string, time.Time) error
}

type SQLStore struct {
	db               *sql.DB
	migrationVersion int
}

type DatabaseHealth struct {
	Configured       bool   `json:"configured"`
	OK               bool   `json:"ok"`
	MigrationVersion int    `json:"migrationVersion"`
	Error            string `json:"error,omitempty"`
}

func ResolveConfig(paths system.Paths, getenv func(string) string) (Config, error) {
	for _, setting := range removedSettings {
		if strings.TrimSpace(getenv(setting.name)) != "" {
			return Config{}, fmt.Errorf("%s is not a setting: unset it. %s. %s moves the file", setting.name, setting.reason, EnvSQLitePath)
		}
	}
	config := Config{SQLitePath: strings.TrimSpace(getenv(EnvSQLitePath))}
	if config.SQLitePath == "" {
		config.SQLitePath = paths.SQLiteDatabaseFile
	}
	if config.SQLitePath == "" {
		return Config{}, fmt.Errorf("the store needs a data directory or %s", EnvSQLitePath)
	}
	return config, nil
}

// OpenAppOwnedState opens the store and, on its first start over a data directory written before the store, imports
// that directory's files. The files stay in place.
func OpenAppOwnedState(paths system.Paths, git *appgit.GitAdapter, getenv func(string) string) (*AppOwnedState, error) {
	config, err := ResolveConfig(paths, getenv)
	if err != nil {
		return nil, err
	}
	sqlStore, err := openSQLStore(config.SQLitePath)
	if err != nil {
		return nil, err
	}
	state := &AppOwnedState{
		Config:         config,
		Workspaces:     newSQLiteWorkspaceRepository(sqlStore, paths, git),
		Items:          &SQLiteItemRepository{db: sqlStore.db},
		ImportStatus:   &SQLiteImportStatusRepository{db: sqlStore.db},
		Audit:          &SQLiteAuditRepository{db: sqlStore.db, now: time.Now},
		Navigation:     &SQLiteNavigationRepository{db: sqlStore.db, now: time.Now},
		AISettings:     &SQLiteAISettingsRepository{db: sqlStore.db},
		Canvas:         &SQLiteCanvasRepository{db: sqlStore.db, now: time.Now},
		SessionRecords: &SQLiteSessionRecordRepository{db: sqlStore.db},
		Knowledge:      knowledge.NewStore(paths.KnowledgeIndexFile),
		SQLStore:       sqlStore,
		Harness:        newSQLHarnessRepository(sqlStore),
	}
	if err := ImportLegacyFiles(paths, git, state); err != nil {
		_ = sqlStore.Close()
		return nil, err
	}
	state.StatusService = NewStorageStatusService(config, sqlStore)
	return state, nil
}

func (s *SQLStore) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func (s *SQLStore) Health(ctx context.Context) DatabaseHealth {
	if s == nil || s.db == nil {
		return DatabaseHealth{}
	}
	health := DatabaseHealth{Configured: true, OK: false, MigrationVersion: s.migrationVersion}
	if err := s.db.PingContext(ctx); err != nil {
		health.Error = err.Error()
		return health
	}
	version, err := currentMigrationVersion(ctx, s.db)
	if err != nil {
		health.Error = err.Error()
		return health
	}
	health.OK = true
	health.MigrationVersion = version
	s.migrationVersion = version
	return health
}

func openSQLStore(path string) (*SQLStore, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", sqliteDataSource(path))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(sqliteConnections)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("the store at %s is unavailable: %w", path, err)
	}
	version, err := ensureMigrations(ctx, db, sqliteMigrations())
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	return &SQLStore{db: db, migrationVersion: version}, nil
}

// sqliteConnections is the size of the SQLite pool. Reads run beside one write. The measurement in
// shared_server_measure_test.go chose it: eight connections claimed a little faster and made the slowest read slower.
const sqliteConnections = 4

// sqliteDataSource sets each connection of the pool. Write-ahead logging lets reads run while a write is open. Every
// transaction takes the write lock when it begins, so a transaction that reads and then writes, such as a claim, never
// shares a row with another, and a writer waits up to the busy timeout for the lock.
func sqliteDataSource(path string) string {
	return path + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_txlock=immediate"
}
