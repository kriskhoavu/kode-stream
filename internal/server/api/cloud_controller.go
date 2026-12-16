package api

import (
	"kode-stream/internal/item/index"
	"kode-stream/internal/system"
	"kode-stream/internal/workspace/registry"
)

type cloudController struct {
	runtimeConfig system.RuntimeConfig
	available     bool
	workspaces    registry.Repository
	items         itemindex.Repository
}
