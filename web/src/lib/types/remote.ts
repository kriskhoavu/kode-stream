/** Whether the remote listener answers, and where. The server reports it on both listeners. */
export interface RemoteAccessState {
  on: boolean;
  url?: string;
  /** When an unknown device last tried to connect or a browser last paired. Only the machine's own browser gets it. */
  activityAt?: string;
}

/** Remote access as the machine's own browser sees it. */
export interface RemoteAccessView extends RemoteAccessState {
  /** The server was started with remote access. */
  enabled: boolean;
  /** Why the remote listener closed, when it did. */
  closed?: string;
  logins: string[];
  /** Set while a pairing is open. */
  pairingExpiresAt?: string;
  /** The devices that tried to connect and were refused, the newest first. */
  attempts: RemoteAttempt[];
}

/** One source address that tried to connect and was refused. The device is empty when Tailscale did not name it. */
export interface RemoteAttempt {
  address: string;
  login: string;
  deviceId: string;
  deviceName: string;
  reason: string;
  firstSeenAt: string;
  lastSeenAt: string;
  count: number;
}

/** A pairing link. The code is in its fragment, and it works once. */
export interface RemotePairing {
  url: string;
  expiresAt: string;
}

/** A paired browser. */
export interface RemoteSession {
  id: string;
  login: string;
  deviceId: string;
  deviceName: string;
  createdAt: string;
  lastSeenAt: string;
}

export interface RemotePairResult {
  deviceName: string;
  login: string;
}
