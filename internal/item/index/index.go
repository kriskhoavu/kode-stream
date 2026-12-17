package itemindex

import (
	"context"
	"time"

	"kode-stream/internal/common/models"
)

type Repository interface {
	ReplaceWorkspace(string, []models.ItemDetail, []models.ScanWarning, time.Time) error
	ReplaceWorkspaceBranch(string, string, []models.ItemDetail, models.BranchScanMetadata) error
	DeleteWorkspace(string) error
	Query(Query) ([]models.ItemSummary, error)
	BranchItems(string, string) ([]models.ItemSummary, error)
	// Callers that render a projection must not load a whole workspace index first.
	VisitContext(context.Context, Query, func(models.ItemSummary) bool) error
	BranchScan(string, string) (models.BranchScanMetadata, bool, error)
	Get(string) (models.ItemDetail, bool, error)
}

type Query struct {
	WorkspaceID      string
	Branch           string
	Status           string
	Text             string
	IncludeSnapshots bool
}
