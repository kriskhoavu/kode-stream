package ai

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestCapabilityDiscoverySkipsSymlinkEscapesAndHonorsCancellation(t *testing.T) {
	workspace := t.TempDir()
	root := filepath.Join(workspace, ".skills")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "safe.md"), []byte("# Safe"), 0o644); err != nil {
		t.Fatal(err)
	}
	external := filepath.Join(t.TempDir(), "secret.md")
	if err := os.WriteFile(external, []byte("# Private capability"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(external, filepath.Join(root, "escape.md")); err != nil {
		t.Fatal(err)
	}
	skills, _ := discoverProviderCapabilitiesContext(context.Background(), "unknown", workspace)
	if len(skills) != 1 || skills[0].SourcePath != ".skills/safe.md" {
		t.Fatalf("skills=%#v", skills)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	skills, agents := discoverProviderCapabilitiesContext(ctx, "unknown", workspace)
	if len(skills) != 0 || len(agents) != 0 {
		t.Fatalf("cancelled discovery returned skills=%#v agents=%#v", skills, agents)
	}
}

func TestCapabilityDiscoveryRejectsSymlinkedRootOutsideWorkspaceAnchor(t *testing.T) {
	workspace := t.TempDir()
	external := t.TempDir()
	if err := os.WriteFile(filepath.Join(external, "private.md"), []byte("# Private"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(external, filepath.Join(workspace, ".skills")); err != nil {
		t.Fatal(err)
	}
	skills, agents := discoverProviderCapabilitiesContext(context.Background(), "unknown", workspace)
	if len(skills) != 0 || len(agents) != 0 {
		t.Fatalf("escaped root was discovered: skills=%#v agents=%#v", skills, agents)
	}
}

func TestCapabilityDiscoveryBoundsFanoutAndOversizedMetadataDeterministically(t *testing.T) {
	workspace := t.TempDir()
	root := filepath.Join(workspace, ".skills")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	for index := range maxCapabilityEntries + 20 {
		name := fmt.Sprintf("skill-%03d.md", index)
		if err := os.WriteFile(filepath.Join(root, name), []byte("# "+name), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(root, "huge.md"), make([]byte, maxCapabilityFileBytes+1), 0o644); err != nil {
		t.Fatal(err)
	}
	skills, _ := discoverProviderCapabilitiesContext(context.Background(), "unknown", workspace)
	if len(skills) != maxCapabilityResults {
		t.Fatalf("skills=%d, want %d", len(skills), maxCapabilityResults)
	}
	for index := 1; index < len(skills); index++ {
		if capabilitySortKey(skills[index-1]) > capabilitySortKey(skills[index]) {
			t.Fatalf("capabilities are not stable: %#v", skills)
		}
	}
}

func TestSettingsRejectTemplateMapFanout(t *testing.T) {
	providers := make(map[string]LaunchTemplate, maxTemplatesPerKind+1)
	for index := range maxTemplatesPerKind + 1 {
		providers[fmt.Sprintf("provider-%d", index)] = LaunchTemplate{Enabled: true, Executable: "tool"}
	}
	if err := Validate(Settings{Providers: providers, Terminals: map[string]LaunchTemplate{}}); err == nil {
		t.Fatal("template fanout was accepted")
	}
}
