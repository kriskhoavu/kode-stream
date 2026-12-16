# Deployment Adapter Class Diagrams

Kode Stream has no single `DeploymentMode` interface. Each deployment concern varies behind its own small abstraction.

## Runtime And Store

`RuntimeConfig` holds the three settings that describe a server and resolves capabilities. No server setting chooses
the store: every server keeps its state in one SQLite file. `OpenAppOwnedState` opens that store and composes the
repositories that services use.

```mermaid
classDiagram
  direction LR

  class RuntimeConfig {
    +string AuthMode
    +[]Capability Disabled
    +string WorkspacesFile
    +string BindAddress
    +SignIn() bool
    +Capabilities(role) map~Capability,bool~
    +HostedCapabilities(role) map~Capability,bool~
  }
  class AuthMode {
    <<enumeration>>
    none
    oauth2_proxy
  }
  class OpenAppOwnedState {
    <<function>>
    +OpenAppOwnedState(paths, git, getenv) AppOwnedState
  }
  class AppOwnedState {
    +Config Config
    +SQLStore *SQLStore
    +Harness Repository
    +StatusService *StorageStatusService
  }
  class SQLStore {
    +Health(ctx) DatabaseHealth
    +Close() error
  }

  RuntimeConfig --> AuthMode : AuthMode
  OpenAppOwnedState --> AppOwnedState : composes
  AppOwnedState --> SQLStore : one store
```
