package ports

import "context"

// PlanOnBranch is a key's plan that a branch other than the workspace's checkout holds.
type PlanOnBranch struct {
	// Branch names the branch as the board shows it: "feature/X" or "origin/feature/X".
	Branch string
	Commit string
	// Path is the plan's folder in the repository.
	Path string
}

// Plans finds where a key's plan lives.
type Plans interface {
	// A plan on the checkout, or no plan, is not found.
	PlanOnBranch(ctx context.Context, workspaceID, key string) (PlanOnBranch, bool, error)
	// PlanAt says whether the folder is a plan of the key that the board shows, and names the branch that shows it.
	PlanAt(ctx context.Context, workspaceID, key, path string) (branch string, found bool, err error)
}

// StartPoint is where a run's worktree starts. The zero value is the workspace's baseline.
type StartPoint struct {
	Name   string
	Commit string
}
