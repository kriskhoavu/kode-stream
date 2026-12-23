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
