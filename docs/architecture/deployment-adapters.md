# Deployment Adapter Class Diagrams

Kode Stream has no single `DeploymentMode` interface. Each deployment concern varies behind its own small abstraction.

## Runtime And Storage

`RuntimeConfig` holds the three settings that describe a server and resolves capabilities. It supplies policy to
storage configuration. `StorageProvider` is the persistence seam.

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
  class StorageConfigResolver {
    <<function>>
    +ResolveConfig(runtime, paths, getenv) Config
  }
  class StorageProvider {
    <<interface>>
    +Name() string
    +Repositories() RepositoryBundle
    +SQLStore() *SQLStore
    +Close() error
  }
  class DataDirProvider
  class SQLiteProvider
  class PostgresProvider

  RuntimeConfig --> AuthMode : AuthMode
  StorageConfigResolver --> RuntimeConfig : reads
  StorageConfigResolver --> StorageProvider : selects
  DataDirProvider ..|> StorageProvider
  SQLiteProvider ..|> StorageProvider
  PostgresProvider ..|> StorageProvider
```
