package hosted

import (
	"fmt"
	"strings"

	"kode-stream/internal/harness/domain"
)

// Check loads a workspaces file as the server does at start. It also refuses what the server accepts and then never
// uses: a Jira source in a workspace with no Jira connection.
func Check(path string) (File, error) {
	file, err := Load(path)
	if err != nil {
		return File{}, err
	}
	if len(file.Workspaces) == 0 {
		return File{}, fmt.Errorf("%s declares no workspace", EnvWorkspacesFile)
	}
	for _, workspace := range file.Workspaces {
		if workspace.Harness == nil || workspace.Jira != nil {
			continue
		}
		for _, source := range workspace.Harness.Sources {
			if domain.SourceKind(source.Kind) == domain.SourceJira {
				return File{}, fmt.Errorf("%s: workspace %s has a jira source and no jira connection, so the source polls nothing", EnvWorkspacesFile, workspace.ID)
			}
		}
	}
	return file, nil
}

// Summary is one line a person reads before an install: what the file declares for this workspace.
func (w Workspace) Summary() string {
	folders := make([]string, 0, len(w.Folders))
	for _, folder := range w.Folders {
		folders = append(folders, folder.Path)
	}
	parts := strings.Join(w.Parts(), ",")
	if parts == "" {
		parts = "none"
	}
	knowledge := w.Knowledge != nil && w.Knowledge.Enabled != nil && *w.Knowledge.Enabled
	return fmt.Sprintf("%s branch=%s folders=%s jira=%s knowledge=%s declared=%s", w.ID, w.DefaultBranch, strings.Join(folders, ","), yesNo(w.Jira != nil), yesNo(knowledge), parts)
}

func yesNo(value bool) string {
	if value {
		return "yes"
	}
	return "no"
}
