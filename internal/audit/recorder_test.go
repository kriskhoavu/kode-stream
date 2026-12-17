package audit

import (
	"context"
	"errors"
	"testing"

	"kode-stream/internal/common/models"
)

type failingAuditRepository struct{ err error }

// appendingAuditRepository keeps nothing: the recorder only needs an append that succeeds.
type appendingAuditRepository struct{}

func (appendingAuditRepository) Append(event models.AuditEvent) (models.AuditEvent, error) {
	return event, nil
}
func (appendingAuditRepository) Recent(int) ([]models.AuditEvent, error) { return nil, nil }
func (appendingAuditRepository) RecentContext(context.Context, int) ([]models.AuditEvent, error) {
	return nil, nil
}
func (appendingAuditRepository) QueryContext(context.Context, Query) ([]models.AuditEvent, error) {
	return nil, nil
}

func (f failingAuditRepository) Append(models.AuditEvent) (models.AuditEvent, error) {
	return models.AuditEvent{}, f.err
}
func (f failingAuditRepository) Recent(int) ([]models.AuditEvent, error) { return nil, nil }
func (f failingAuditRepository) RecentContext(context.Context, int) ([]models.AuditEvent, error) {
	return nil, nil
}
func (f failingAuditRepository) QueryContext(context.Context, Query) ([]models.AuditEvent, error) {
	return nil, nil
}

func TestRecorderMakesAppendFailureObservableAndInvalidatesOnlyOnSuccess(t *testing.T) {
	var failure AppendFailure
	recorder := NewRecorderWithReporter(failingAuditRepository{err: errors.New("disk full")}, FailureReporterFunc(func(value AppendFailure) { failure = value }))
	invalidations := 0
	recorder.AddInvalidator(func() { invalidations++ })
	if _, err := recorder.Append(models.AuditEvent{Operation: "write", WorkspaceID: "workspace"}); err == nil || invalidations != 0 {
		t.Fatalf("failed append err=%v invalidations=%d", err, invalidations)
	}
	if failure.Operation != "write" || failure.WorkspaceID != "workspace" || failure.OwnerUserID != LocalActor || !errors.Is(failure.Err, recorder.source.(failingAuditRepository).err) {
		t.Fatalf("structured failure = %#v", failure)
	}
	recorder = NewRecorder(appendingAuditRepository{})
	recorder.AddInvalidator(func() { invalidations++ })
	event, err := recorder.Append(models.AuditEvent{Operation: "write", Status: models.AuditStatusSuccess})
	if err != nil || invalidations != 1 || event.ActorUserID != LocalActor || event.OwnerUserID != LocalActor {
		t.Fatalf("event=%#v err=%v invalidations=%d", event, err, invalidations)
	}
}
