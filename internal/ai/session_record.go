package ai

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

const StateInterrupted = "interrupted"

type SessionPlanRef struct {
	ItemID         string `json:"itemId" yaml:"itemId"`
	ItemPath       string `json:"itemPath" yaml:"itemPath"`
	Identifier     string `json:"identifier,omitempty" yaml:"identifier,omitempty"`
	BranchKey      string `json:"branchKey" yaml:"branchKey"`
	ObservedCommit string `json:"observedCommit,omitempty" yaml:"observedCommit,omitempty"`
}

type SessionRecord struct {
	ID              string          `json:"id" yaml:"id"`
	WorkspaceID     string          `json:"workspaceId" yaml:"workspaceId"`
	PlanRef         *SessionPlanRef `json:"planRef,omitempty" yaml:"planRef,omitempty"`
	Provider        string          `json:"provider" yaml:"provider"`
	Intent          string          `json:"intent" yaml:"intent"`
	RequestedBranch string          `json:"requestedBranch" yaml:"requestedBranch"`
	ObservedCommit  string          `json:"observedCommit,omitempty" yaml:"observedCommit,omitempty"`
	IdempotencyKey  string          `json:"-" yaml:"idempotencyKey,omitempty"`
	State           string          `json:"state" yaml:"state"`
	StartedAt       time.Time       `json:"startedAt" yaml:"startedAt"`
	EndedAt         time.Time       `json:"endedAt,omitempty" yaml:"endedAt,omitempty"`
	ExitCode        *int            `json:"exitCode,omitempty" yaml:"exitCode,omitempty"`
	LastKnownAt     time.Time       `json:"lastKnownAt" yaml:"lastKnownAt"`
}

type SessionRecordRepository interface {
	Get(id string) (SessionRecord, bool, error)
	FindByIdempotency(workspaceID, key string) (SessionRecord, bool, error)
	List(workspaceID, branch string) ([]SessionRecord, error)
	Upsert(SessionRecord) (SessionRecord, error)
	Delete(id string) (bool, error)
	Snapshot() ([]SessionRecord, error)
}

func ValidateSessionRecord(record SessionRecord) error {
	if strings.TrimSpace(record.ID) == "" || strings.TrimSpace(record.WorkspaceID) == "" {
		return errors.New("session record identity is incomplete")
	}
	if strings.TrimSpace(record.Provider) == "" || strings.TrimSpace(record.Intent) == "" || strings.TrimSpace(record.RequestedBranch) == "" {
		return errors.New("session record context is incomplete")
	}
	switch record.State {
	case StateStarting, StateRunning, StateExited, StateCancelled, StateFailed, StateInterrupted:
	default:
		return fmt.Errorf("unsupported session record state %q", record.State)
	}
	if record.StartedAt.IsZero() || record.LastKnownAt.IsZero() {
		return errors.New("session record timestamps are required")
	}
	if record.PlanRef != nil {
		if strings.TrimSpace(record.PlanRef.ItemID) == "" || strings.TrimSpace(record.PlanRef.ItemPath) == "" || strings.TrimSpace(record.PlanRef.BranchKey) == "" {
			return errors.New("session plan reference is incomplete")
		}
		if record.PlanRef.BranchKey != record.RequestedBranch {
			return errors.New("session plan branch differs from requested branch")
		}
	}
	return nil
}

// NormalizeSessionRecord trims what a caller sent before the store validates and keeps it.
func NormalizeSessionRecord(record SessionRecord) SessionRecord {
	record.ID = strings.TrimSpace(record.ID)
	record.WorkspaceID = strings.TrimSpace(record.WorkspaceID)
	record.Provider = strings.TrimSpace(record.Provider)
	record.Intent = strings.TrimSpace(record.Intent)
	record.RequestedBranch = strings.TrimSpace(record.RequestedBranch)
	record.ObservedCommit = strings.TrimSpace(record.ObservedCommit)
	record.IdempotencyKey = strings.TrimSpace(record.IdempotencyKey)
	if record.PlanRef != nil {
		plan := *record.PlanRef
		plan.ItemID = strings.TrimSpace(plan.ItemID)
		plan.ItemPath = strings.TrimSpace(plan.ItemPath)
		plan.Identifier = strings.TrimSpace(plan.Identifier)
		plan.BranchKey = strings.TrimSpace(plan.BranchKey)
		plan.ObservedCommit = strings.TrimSpace(plan.ObservedCommit)
		record.PlanRef = &plan
	}
	return record
}
