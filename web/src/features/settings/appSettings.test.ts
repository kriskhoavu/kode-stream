import { afterEach, describe, expect, it } from 'vitest';
import { preferenceKey } from '../../shared/preferences/store';
import { defaultAppSettings, loadAppSettings } from './appSettings';
import { backdropVariants, defaultBackdropVariant } from '../../components/HeaderBackdrop';

const storageKey = preferenceKey('planManager.appSettings');

function store(settings: unknown) {
  localStorage.setItem(storageKey, JSON.stringify(settings));
}

afterEach(() => localStorage.clear());

describe('app settings', () => {
  it('defaults the backdrop to the built-in default when nothing is stored', () => {
    expect(loadAppSettings().headerBackdrop).toBe(defaultBackdropVariant);
  });

  it('round-trips every valid variant', () => {
    for (const variant of backdropVariants) {
      store({ headerBackdrop: variant });
      expect(loadAppSettings().headerBackdrop).toBe(variant);
    }
  });

  it('falls back to the default when the stored variant is absent, unknown or not a string', () => {
    for (const stored of [undefined, 'sunset', 42, null, { name: 'neon' }, ['neon']]) {
      store({ headerBackdrop: stored });
      expect(loadAppSettings().headerBackdrop).toBe(defaultBackdropVariant);
    }
  });

  it('adds the backdrop without disturbing the statuses stored beside it', () => {
    store({ visibleWorkstreamStatuses: ['in_progress'], headerBackdrop: 'neon' });
    const settings = loadAppSettings();

    expect(settings.visibleWorkstreamStatuses).toEqual(['in_progress']);
    expect(settings.headerBackdrop).toBe('neon');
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
