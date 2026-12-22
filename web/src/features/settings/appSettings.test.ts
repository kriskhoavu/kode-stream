import { afterEach, describe, expect, it } from 'vitest';
import { preferenceKey } from '../../shared/preferences/store';
import { defaultAppSettings, loadAppSettings } from './appSettings';
import { themeIds } from '../../app/theme';

const storageKey = preferenceKey('planManager.appSettings');

function store(settings: unknown) {
  localStorage.setItem(storageKey, JSON.stringify(settings));
}

afterEach(() => localStorage.clear());

describe('app settings', () => {
  it('defaults the theme to lattice when nothing is stored', () => {
    expect(loadAppSettings().theme).toBe('lattice');
  });

  it('round-trips every theme', () => {
    for (const theme of themeIds) {
      store({ theme });
      expect(loadAppSettings().theme).toBe(theme);
    }
  });

  it('takes the theme from a header backdrop stored before themes', () => {
    store({ headerBackdrop: 'none' });
    expect(loadAppSettings().theme).toBe('plain');
    store({ headerBackdrop: 'neon' });
    expect(loadAppSettings().theme).toBe('neon');
    store({ theme: 'aurora', headerBackdrop: 'neon' });
    expect(loadAppSettings().theme).toBe('aurora');
  });

  it('keeps the statuses stored beside the theme', () => {
    store({ visibleWorkstreamStatuses: ['in_progress'], theme: 'neon' });
    const settings = loadAppSettings();

    expect(settings.visibleWorkstreamStatuses).toEqual(['in_progress']);
    expect(settings.theme).toBe('neon');
  });

  it('shows agent faces unless they were turned off', () => {
    expect(loadAppSettings().agentFaces).toBe(true);
    store({ agentFaces: false });
    expect(loadAppSettings().agentFaces).toBe(false);
    store({ agentFaces: 'no' });
    expect(loadAppSettings().agentFaces).toBe(true);
  });

  it('survives a corrupt settings blob', () => {
    localStorage.setItem(storageKey, '{not json');
    expect(loadAppSettings()).toEqual(defaultAppSettings);
  });
});
