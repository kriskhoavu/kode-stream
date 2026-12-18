package harness

import (
	"context"
	"fmt"
	"reflect"
	"slices"

	"kode-stream/internal/harness/domain"
	"kode-stream/internal/workspace/settingsfile"
)

// DeclaredWorkspace is a workspace a workspaces file declares. Its declared parts are applied on start and read-only on the board.
type DeclaredWorkspace struct {
	WorkspaceID string
	Harness     *settingsfile.Harness
	Parts       []string
	Ready       bool
	Error       string
}

type WorkspaceHealth struct {
	WorkspaceID string `json:"workspaceId"`
	Ready       bool   `json:"ready"`
	Error       string `json:"error,omitempty"`
}

type declaredState struct {
	harness *settingsfile.Harness
	parts   []string
}

// Declare applies each ready workspace's declared settings and remembers them, so a later save cannot change them.
func (s *Service) Declare(ctx context.Context, workspaces []DeclaredWorkspace) error {
	declared := map[string]declaredState{}
	health := make([]WorkspaceHealth, 0, len(workspaces))
	for _, workspace := range workspaces {
		health = append(health, WorkspaceHealth{WorkspaceID: workspace.WorkspaceID, Ready: workspace.Ready, Error: workspace.Error})
		if workspace.Ready {
			declared[workspace.WorkspaceID] = declaredState{harness: workspace.Harness, parts: workspace.Parts}
		}
	}
	s.mu.Lock()
	s.declared, s.hosted = declared, health
	s.mu.Unlock()
	if len(declared) == 0 {
		return nil
	}
	settings := s.settingsNow(ctx)
	ids := make([]string, 0, len(declared))
	for _, workspace := range workspaces {
		state, ok := declared[workspace.WorkspaceID]
		if !ok {
			continue
		}
		ids = append(ids, workspace.WorkspaceID)
		if state.harness != nil {
			applyFileParts(&settings, workspace.WorkspaceID, *state.harness, withoutProvider(state.parts))
		}
	}
	settings.OwnModels(ids)
	normalized, err := settings.Normalize()
	if err != nil {
		return err
	}
	if err := s.settleProfiles(&normalized); err != nil {
		return err
	}
	saved, err := s.repository.SaveSettings(ctx, normalized, settings.Revision)
	if err != nil {
		return err
	}
	s.emit(ctx, domain.Event{Kind: domain.EventSettingsUpdated, Actor: &domain.Actor{ActorID: "harness", DisplayName: "Kode Stream"}, Payload: payload(map[string]any{"revision": saved.Revision, "enabled": saved.Enabled, "declared": ids})})
	return nil
}

// Forget drops a workspace's own settings once the workspace has left the registry. A save refuses settings that name
// a workspace nobody registered, so a removed workspace must not stay in them.
func (s *Service) Forget(ctx context.Context, workspaceID string) error {
	settings := s.settingsNow(ctx)
	kept := slices.DeleteFunc(slices.Clone(settings.Workspaces), func(workspace domain.WorkspaceSettings) bool {
		return workspace.WorkspaceID == workspaceID
	})
	if len(kept) == len(settings.Workspaces) {
		return nil
	}
	settings.Workspaces = kept
	normalized, err := settings.Normalize()
	if err != nil {
		return err
	}
	saved, err := s.repository.SaveSettings(ctx, normalized, settings.Revision)
	if err != nil {
		return err
	}
	s.emit(ctx, domain.Event{Kind: domain.EventSettingsUpdated, Actor: &domain.Actor{ActorID: "harness", DisplayName: "Kode Stream"}, Payload: payload(map[string]any{"revision": saved.Revision, "enabled": saved.Enabled, "forgot": workspaceID})})
	return nil
}

// dropUnregistered removes the stored settings of workspaces the registry no longer holds. The dashboard's save builds
// on the stored settings, so without this one removed workspace would refuse every later save.
func (s *Service) dropUnregistered(settings *domain.Settings) {
	if s.workspaces == nil {
		return
	}
	settings.Workspaces = slices.DeleteFunc(slices.Clone(settings.Workspaces), func(workspace domain.WorkspaceSettings) bool {
		_, found, err := s.workspaces.Get(workspace.WorkspaceID)
		return err == nil && !found
	})
}

func withoutProvider(parts []string) []string {
	return slices.DeleteFunc(slices.Clone(parts), func(part string) bool { return part == settingsfile.PartProvider })
}

// DeclaredError names a setting a workspaces file declares, which the board may not change.
type DeclaredError struct{ Field string }

func (e DeclaredError) Error() string {
	return fmt.Sprintf("%s is declared in the workspaces file and cannot change here", e.Field)
}

func (s *Service) declaredParts() map[string]declaredState {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.declared
}

func (s *Service) hostedHealth() []WorkspaceHealth {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.hosted)
}

func (s *Service) checkDeclared(current, next domain.Settings) error {
	for id, state := range s.declaredParts() {
		before, _ := current.Workspace(id)
		after, _ := next.Workspace(id)
		prefix := "workspaces." + id + "."
		for _, part := range state.parts {
			switch part {
			case settingsfile.PartPipeline:
				if !reflect.DeepEqual([]*bool{before.Enabled, before.AutoStart, before.RequireReview, before.AskQuestions}, []*bool{after.Enabled, after.AutoStart, after.RequireReview, after.AskQuestions}) {
					return DeclaredError{Field: prefix + "pipeline"}
				}
			case settingsfile.PartTests:
				if !slices.Equal(before.VerificationCommands, after.VerificationCommands) {
					return DeclaredError{Field: prefix + "verificationCommands"}
				}
			case settingsfile.PartScope:
				if !slices.Equal(before.Scope, after.Scope) {
					return DeclaredError{Field: prefix + "scope"}
				}
			case settingsfile.PartModels:
				for role := range state.harness.Models {
					if before.Models[role] != after.Models[role] {
						return DeclaredError{Field: prefix + "models." + string(role)}
					}
				}
			case settingsfile.PartProcedure:
				for role := range state.harness.Procedure {
					if before.Procedure[role] != after.Procedure[role] {
						return DeclaredError{Field: prefix + "procedure." + string(role)}
					}
				}
			case settingsfile.PartSources:
				if !reflect.DeepEqual([]any{before.Jira, before.GitHub, before.Bitbucket, before.Local}, []any{after.Jira, after.GitHub, after.Bitbucket, after.Local}) {
					return DeclaredError{Field: prefix + "sources"}
				}
			}
		}
	}
	return nil
}
