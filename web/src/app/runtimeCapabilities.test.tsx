import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ItemGitPanel } from '../features/item-git/ItemGitPanel';
import type { ItemGit } from '../features/item-git/useItemGit';
import type { RuntimeContext } from '../lib/types';
import { openRuntimeContext, RuntimeContextProvider } from './runtimeCapabilities';

const shared: RuntimeContext = {
  role: 'admin',
  capabilities: { read: true, write: false, workspace_registration: false, git: false, system: true, terminal: false, ai: false, host: false, verification: false, harness: true, chat: false }
};

describe('runtime capabilities', () => {
  it('hides Git actions when the server turns Git off', () => {
    const git = { status: { branch: 'main', ahead: 0, behind: 0, changes: [] }, busy: '' } as unknown as ItemGit;
    render(<RuntimeContextProvider value={shared}><ItemGitPanel git={git} className="git" activityOpenPreference="test.git" branchPlaceholder="branch" unavailable={{ className: 'off', hint: '' }} /></RuntimeContextProvider>);
    expect(screen.getByText('Git is off on this server')).toBeTruthy();
    expect(screen.queryByText('main')).toBeNull();
  });

  it('keeps every control where nobody signs in', () => {
    expect(Object.values(openRuntimeContext.capabilities).every(Boolean)).toBe(true);
  });
});
