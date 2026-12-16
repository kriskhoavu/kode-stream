package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"

	"kode-stream/internal/common/models"
	gitadapter "kode-stream/internal/git"
	"kode-stream/internal/harness"
	"kode-stream/internal/storage"
	"kode-stream/internal/system"
	"kode-stream/internal/workspace/hosted"
	"kode-stream/internal/workspace/registry"
	"kode-stream/internal/workspace/settingsfile"
)

const exportedTests = "make verify"

// A settings file is exported from one workspace and imported into another, on a server nobody signs in to and on a
// shared server. Its harness block has the shape of a workspaces file's, so the exported block loads as one.
func TestASettingsFileExportsImportsAndLoadsAsAWorkspacesFileHarnessBlock(t *testing.T) {
	for name, config := range map[string]system.RuntimeConfig{
		"without sign-in": {AuthMode: system.AuthModeNone},
		"shared server":   testCloudRuntimeConfig(),
	} {
		t.Run(name, func(t *testing.T) {
			dataDir := t.TempDir()
			reg := registry.New(filepath.Join(dataDir, "workspaces.yaml"), gitadapter.New())
			workspace := func(name string) models.WorkspaceConfig {
				root := t.TempDir()
				for _, args := range [][]string{{"init", "-q", "-b", "main", root}, {"-C", root, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "init"}} {
					if output, err := exec.Command("git", args...).CombinedOutput(); err != nil {
						t.Fatalf("git %v: %v: %s", args, err, output)
					}
				}
				if err := os.MkdirAll(filepath.Join(root, "plans"), 0o755); err != nil {
					t.Fatal(err)
				}
				created, err := reg.Create(models.WorkspaceInput{Name: name, Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
				if err != nil {
					t.Fatal(err)
				}
				return created
			}
			source, target := workspace("Source"), workspace("Target")
			repository, closeStore, err := storage.OpenSQLiteHarness(filepath.Join(dataDir, "harness.sqlite"))
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = closeStore() })
			service := harness.New(harness.Dependencies{Repository: repository, Workspaces: reg, Config: harness.Config{SharedServer: config.SignIn()}})
			handler := withTestRuntime(New(Dependencies{WorkspaceRepository: reg, Harness: service}), config).Routes()
			post := func(path, body string) *httptest.ResponseRecorder {
				response := httptest.NewRecorder()
				request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
				if config.SignIn() {
					request = cloudRequestWithBody(http.MethodPost, path, "editor", body)
				}
				handler.ServeHTTP(response, request)
				return response
			}

			// The source's settings file comes from its repository: a person wrote it.
			written := settingsfile.File{Version: 1, Harness: &settingsfile.Harness{Tests: []string{exportedTests}}}
			if err := settingsfile.Write(source.Path, written); err != nil {
				t.Fatal(err)
			}
			if imported := post("/api/workspaces/"+source.ID+"/settings-file/import", `{"parts":["tests"]}`); imported.Code != http.StatusOK {
				t.Fatalf("import = %d %s", imported.Code, imported.Body.String())
			}
			// The target takes the source's file, then exports what it now holds.
			data, err := os.ReadFile(filepath.Join(source.Path, settingsfile.Path))
			if err != nil {
				t.Fatal(err)
			}
			if err := os.MkdirAll(filepath.Dir(filepath.Join(target.Path, settingsfile.Path)), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(target.Path, settingsfile.Path), data, 0o644); err != nil {
				t.Fatal(err)
			}
			if imported := post("/api/workspaces/"+target.ID+"/settings-file/import", `{"parts":["tests"]}`); imported.Code != http.StatusOK {
				t.Fatalf("import into the target = %d %s", imported.Code, imported.Body.String())
			}
			if err := os.Remove(filepath.Join(target.Path, settingsfile.Path)); err != nil {
				t.Fatal(err)
			}
			if exported := post("/api/workspaces/"+target.ID+"/settings-file/export", `{"parts":["tests"]}`); exported.Code != http.StatusOK || !strings.Contains(exported.Body.String(), `"tests"`) {
				t.Fatalf("export = %d %s", exported.Code, exported.Body.String())
			}
			file, exists, err := settingsfile.Load(target.Path)
			if err != nil || !exists || file.Harness == nil || !slices.Equal(file.Harness.Tests, []string{exportedTests}) {
				t.Fatalf("exported file = %#v exists=%v err=%v", file, exists, err)
			}

			block, err := yaml.Marshal(file.Harness)
			if err != nil {
				t.Fatal(err)
			}
			indented := "      " + strings.ReplaceAll(strings.TrimSpace(string(block)), "\n", "\n      ")
			declared, err := hosted.Parse([]byte("version: 1\nworkspaces:\n  - id: target\n    remoteUrl: /srv/git/target.git\n    harness:\n" + indented + "\n"))
			if err != nil {
				t.Fatalf("the exported harness block does not load as a workspaces file's: %v\n%s", err, indented)
			}
			got, _ := json.Marshal(declared.Workspaces[0].Harness)
			want, _ := json.Marshal(file.Harness)
			if string(got) != string(want) {
				t.Fatalf("workspaces file harness = %s, settings file harness = %s", got, want)
			}
		})
	}
}
