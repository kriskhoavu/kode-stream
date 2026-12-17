package navigation

import "kode-stream/internal/common/models"

type Repository interface {
	Filters() ([]models.SavedFilter, error)
	SaveFilter(models.SavedFilter) (models.SavedFilter, error)
	DeleteFilter(string) (bool, error)
	Recents(int) ([]models.RecentItem, error)
	RecordRecent(models.RecentItem) error
}

// HTTP controllers use this owner-scoped interface when it is implemented.
type OwnedRepository interface {
	Repository
	FiltersForOwner(string) ([]models.SavedFilter, error)
	SaveFilterForOwner(string, models.SavedFilter) (models.SavedFilter, error)
	DeleteFilterForOwner(string, string) (bool, error)
	RecentsForOwner(string, int) ([]models.RecentItem, error)
	RecordRecentForOwner(string, models.RecentItem) error
}

const LocalOwner = "local"
