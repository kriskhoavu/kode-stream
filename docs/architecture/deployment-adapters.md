# Deployment Adapter Class Diagrams

Three settings describe a server, and every server keeps its state in one store.

## Runtime And Store

`RuntimeConfig` holds the settings that describe a server and resolves capabilities. `OpenAppOwnedState` opens the
store, one SQLite file in the data directory, and composes the repositories that services use.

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
