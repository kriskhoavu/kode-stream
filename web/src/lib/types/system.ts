
export interface SystemConfigPaths {
  dataDir: string;
  defaultDataDir: string;
  cloneRootDir: string;
  registryFile?: string;
  dataDirEnvironmentLocked?: boolean;
  restartRequired?: boolean;
}

export interface DatabaseHealth {
  ok: boolean;
  migrationVersion: number;
  error?: string;
}

// StorageStatus describes the store: where its file is, how large it is and which migration it holds.
export interface StorageStatus {
  path: string;
  bytes: number;
  database?: DatabaseHealth;
}
