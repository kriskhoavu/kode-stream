package models

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// omitempty does not drop a zero time.Time. Without omitzero the API ships year 1, and the page counts from it.
func TestAWorkspaceThatWasNeverScannedHasNoScanTimeInItsJSON(t *testing.T) {
	encoded, err := json.Marshal(WorkspaceConfig{ID: "ws", Name: "One"})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "lastScannedAt") {
		t.Fatalf("zero scan time was serialized: %s", encoded)
	}
	scanned, err := json.Marshal(WorkspaceConfig{ID: "ws", Name: "One", LastScannedAt: time.Unix(1700000000, 0).UTC()})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(scanned), `"lastScannedAt":"2023-11-14T22:13:20Z"`) {
		t.Fatalf("scan time is missing: %s", scanned)
	}
}
