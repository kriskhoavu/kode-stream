package storage

import (
	"context"
	"os"
)

// StorageStatus describes the store: where its file is, how large it is and which migration it holds.
type StorageStatus struct {
	Path     string          `json:"path"`
	Bytes    int64           `json:"bytes"`
	Database *DatabaseHealth `json:"database,omitempty"`
}

type StorageStatusService struct {
	config Config
	sql    *SQLStore
}

func NewStorageStatusService(config Config, sql *SQLStore) *StorageStatusService {
	return &StorageStatusService{config: config, sql: sql}
}

func (s *StorageStatusService) Status(ctx context.Context) StorageStatus {
	status := StorageStatus{Path: s.config.SQLitePath, Bytes: storeBytes(s.config.SQLitePath)}
	if s.sql != nil {
		health := s.sql.Health(ctx)
		status.Database = &health
	}
	return status
}

// storeBytes is the store's size on disk: the file and its write-ahead log.
func storeBytes(path string) int64 {
	var total int64
	for _, name := range []string{path, path + "-wal"} {
		if info, err := os.Stat(name); err == nil {
			total += info.Size()
		}
	}
	return total
}
