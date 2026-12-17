package ai

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"sync"

	"kode-stream/internal/audit"
	"kode-stream/internal/common/models"
)

// The store imports this package, so these tests keep settings, session records and audit events in memory.

type memorySettings struct {
	mu       sync.Mutex
	settings Settings
}

func newMemorySettings() *memorySettings { return &memorySettings{} }

func (m *memorySettings) Load() (Settings, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.settings, nil
}

func (m *memorySettings) Save(settings Settings) (Settings, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.settings = settings
	return settings, nil
}

type memorySessionRecords struct {
	mu      sync.Mutex
	records []SessionRecord
}

func newMemorySessionRecords() *memorySessionRecords { return &memorySessionRecords{} }

func (m *memorySessionRecords) Get(id string) (SessionRecord, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, record := range m.records {
		if record.ID == id {
			return record, true, nil
		}
	}
	return SessionRecord{}, false, nil
}

func (m *memorySessionRecords) FindByIdempotency(workspaceID, key string) (SessionRecord, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	workspaceID, key = strings.TrimSpace(workspaceID), strings.TrimSpace(key)
	if workspaceID == "" || key == "" {
		return SessionRecord{}, false, nil
	}
	for _, record := range m.records {
		if record.WorkspaceID == workspaceID && record.IdempotencyKey == key {
			return record, true, nil
		}
	}
	return SessionRecord{}, false, nil
}

func (m *memorySessionRecords) List(workspaceID, branch string) ([]SessionRecord, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	workspaceID, branch = strings.TrimSpace(workspaceID), strings.TrimSpace(branch)
	result := []SessionRecord{}
	for _, record := range m.records {
		if (workspaceID == "" || record.WorkspaceID == workspaceID) && (branch == "" || record.RequestedBranch == branch) {
			result = append(result, record)
		}
	}
	sort.Slice(result, func(i, j int) bool {
		if result[i].StartedAt.Equal(result[j].StartedAt) {
			return result[i].ID < result[j].ID
		}
		return result[i].StartedAt.After(result[j].StartedAt)
	})
	return result, nil
}

func (m *memorySessionRecords) Upsert(record SessionRecord) (SessionRecord, error) {
	record = NormalizeSessionRecord(record)
	if err := ValidateSessionRecord(record); err != nil {
		return SessionRecord{}, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for i := range m.records {
		if m.records[i].ID == record.ID {
			m.records[i] = record
			return record, nil
		}
		if record.IdempotencyKey != "" && m.records[i].WorkspaceID == record.WorkspaceID && m.records[i].IdempotencyKey == record.IdempotencyKey {
			return SessionRecord{}, fmt.Errorf("idempotency key already belongs to session %q", m.records[i].ID)
		}
	}
	m.records = append(m.records, record)
	return record, nil
}

func (m *memorySessionRecords) Delete(id string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	id = strings.TrimSpace(id)
	for i, record := range m.records {
		if record.ID == id {
			m.records = append(m.records[:i], m.records[i+1:]...)
			return true, nil
		}
	}
	return false, nil
}

func (m *memorySessionRecords) Snapshot() ([]SessionRecord, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]SessionRecord(nil), m.records...), nil
}

type memoryAudit struct {
	mu     sync.Mutex
	events []models.AuditEvent
}

func newMemoryAudit() *memoryAudit { return &memoryAudit{} }

func (m *memoryAudit) Append(event models.AuditEvent) (models.AuditEvent, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.events = append(m.events, event)
	return event, nil
}

func (m *memoryAudit) Recent(limit int) ([]models.AuditEvent, error) {
	return m.QueryContext(context.Background(), audit.Query{Limit: limit})
}

func (m *memoryAudit) RecentContext(ctx context.Context, limit int) ([]models.AuditEvent, error) {
	return m.QueryContext(ctx, audit.Query{Limit: limit})
}

func (m *memoryAudit) QueryContext(_ context.Context, query audit.Query) ([]models.AuditEvent, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	result := []models.AuditEvent{}
	for index := len(m.events) - 1; index >= 0; index-- {
		event := m.events[index]
		if query.WorkspaceID != "" && event.WorkspaceID != query.WorkspaceID {
			continue
		}
		result = append(result, event)
		if query.Limit > 0 && len(result) == query.Limit {
			break
		}
	}
	return result, nil
}
