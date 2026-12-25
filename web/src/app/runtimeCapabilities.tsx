import { createContext, useContext } from 'react';
import type { Capability, RuntimeContext } from '../lib/types';

// A server nobody signs in to: everyone is an admin and every capability is on.
export const openRuntimeContext: RuntimeContext = {
  role: 'admin',
  capabilities: {
    read: true,
    write: true,
    workspace_registration: true,
    git: true,
    system: true,
    terminal: true,
    ai: true,
    host: true,
    verification: true,
    harness: true,
    chat: true
  }
};

const RuntimeContextValue = createContext<RuntimeContext>(openRuntimeContext);

export const RuntimeContextProvider = RuntimeContextValue.Provider;

export function useRuntimeContext(): RuntimeContext {
  return useContext(RuntimeContextValue);
}

// The server refuses a route whose capability is off. This only hides the control that would be refused.
export function useCapability(capability: Capability): boolean {
  return useContext(RuntimeContextValue).capabilities[capability] !== false;
}

// A remote session reaches the server through remote access. It holds what the machine's own browser holds, and the
// server refuses it only the routes that manage remote access.
export function useRemoteSession(): boolean {
  return useContext(RuntimeContextValue).remote === true;
}

// Remote access as the server reports it on both listeners: undefined on a server started without it.
export function useRemoteAccess() {
  return useContext(RuntimeContextValue).remoteAccess;
}

// A server people sign in to names the person. Remote access exists only on a server nobody signs in to.
export function useSignedIn(): boolean {
  return useContext(RuntimeContextValue).user !== undefined;
}
