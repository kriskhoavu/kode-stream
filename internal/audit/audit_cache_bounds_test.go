package audit

import (
	"context"
	"strconv"
	"testing"
	"time"
)

func TestCachedEventReaderBoundsDistinctQueries(t *testing.T) {
	store := appendingAuditRepository{}
	cache := NewCachedEventReader(store, time.Minute, time.Now)
	for index := range maxCachedAuditQueries + 20 {
		query := Query{OwnerUserID: strconv.Itoa(index), Limit: 1}
		if _, err := cache.QueryContext(context.Background(), query); err != nil {
			t.Fatal(err)
		}
	}
	if len(cache.items) > maxCachedAuditQueries {
		t.Fatalf("cached audit queries grew beyond the bound: %d", len(cache.items))
	}
}
