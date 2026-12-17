package audit

import (
	"context"

	"kode-stream/internal/common/models"
)

type Repository interface {
	Append(models.AuditEvent) (models.AuditEvent, error)
	Recent(int) ([]models.AuditEvent, error)
	RecentContext(context.Context, int) ([]models.AuditEvent, error)
	QueryContext(context.Context, Query) ([]models.AuditEvent, error)
}

type Query struct {
	OwnerUserID string
	WorkspaceID string
	Limit       int
}

func NormalizeLegacyEvent(event models.AuditEvent) models.AuditEvent {
	if event.OwnerUserID == "" {
		event.OwnerUserID = LocalActor
	}
	if event.ActorUserID == "" {
		event.ActorUserID = LegacyActor
	}
	return event
}
