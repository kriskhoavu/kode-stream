package api

import (
	"kode-stream/internal/item/index"
	"kode-stream/internal/remote"
	"kode-stream/internal/system"
	"kode-stream/internal/workspace/registry"
)

type authController struct {
	runtimeConfig system.RuntimeConfig
	available     bool
	workspaces    registry.Repository
	items         itemindex.Repository
	// remoteRefusals counts the remote requests gate 5 refused.
	remoteRefusals *remote.Refusals
}
