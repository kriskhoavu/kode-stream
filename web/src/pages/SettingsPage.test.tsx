import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../shared/api';
import { defaultAppSettings } from '../features/settings/appSettings';
import { SettingsPage } from './SettingsPage';

vi.mock('../features/workstream/HarnessSettingsSection', () => ({ HarnessSettingsSection: () => <section aria-label="Headless settings" /> }));

vi.mock('../shared/api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../shared/api')>();
  return { ...original, api: { ...original.api, aiSettings: vi.fn(), aiCapabilities: vi.fn(), saveAISettings: vi.fn(), harnessStatus: vi.fn() } };
});

describe('SettingsPage AI settings', () => {
  beforeEach(() => vi.mocked(api.harnessStatus).mockResolvedValue({ profiles: [] } as never));
  afterEach(() => vi.clearAllMocks());

  it('runs a provider on an available profile of its engine, or on the CLI\'s own sign-in', async () => {
    const field = [{ name: 'apiKey', required: true, secret: true, found: true }];
    vi.mocked(api.harnessStatus).mockResolvedValue({ profiles: [
      { id: 'codex-api', engine: 'codex', title: 'Codex on an OpenAI API key', billing: 'billed', state: 'available', fields: field, used: false },
      { id: 'codex-gateway', engine: 'codex', title: 'Codex through a gateway', billing: 'billed', state: 'not_configured', fields: field, used: false },
      { id: 'claude-api', engine: 'claudecode', title: 'Claude Code on an Anthropic API key', billing: 'billed', state: 'available', fields: field, used: false }
    ] } as never);
    vi.mocked(api.aiSettings).mockResolvedValue({
      defaultProvider: 'codex', defaultTerminal: 'terminal',
      providers: { codex: { enabled: true, executable: 'codex', args: [] }, copilot: { enabled: true, executable: 'copilot', args: [] } },
      terminals: { terminal: { enabled: true, executable: '/Terminal.app', args: [] } }
    });
    vi.mocked(api.aiCapabilities).mockResolvedValue([]);
    vi.mocked(api.saveAISettings).mockImplementation(async (value) => value);
    render(<SettingsPage settings={defaultAppSettings} onChange={vi.fn()} />);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Settings areas' })).getByRole('button', { name: /AI tools/ }));
    const select = await screen.findByLabelText('Codex provider profile');
    expect(within(select).getByRole('option', { name: "The CLI's own sign-in" })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: 'codex-gateway (not configured)' })).toBeDisabled();
    expect(within(select).queryByRole('option', { name: /claude-api/ })).toBeNull();
    expect(screen.queryByLabelText('Copilot provider profile')).toBeNull();
    fireEvent.change(select, { target: { value: 'codex-api' } });
    fireEvent.click(screen.getByRole('button', { name: /save ai settings/i }));
    await waitFor(() => expect(api.saveAISettings).toHaveBeenCalledWith(expect.objectContaining({
      providers: expect.objectContaining({ codex: expect.objectContaining({ profile: 'codex-api' }) })
    })));
  });

  it('saves the model of a chat and the bound on its turns', async () => {
    vi.mocked(api.aiSettings).mockResolvedValue({ defaultProvider: '', defaultTerminal: '', providers: {}, terminals: {}, chat: { model: '', turnsTogether: 3 } });
    vi.mocked(api.aiCapabilities).mockResolvedValue([]);
    vi.mocked(api.saveAISettings).mockImplementation(async (value) => value);
    render(<SettingsPage settings={defaultAppSettings} onChange={vi.fn()} />);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Settings areas' })).getByRole('button', { name: /AI tools/ }));
    const chat = within(await screen.findByRole('group', { name: 'Chat' }));
    fireEvent.change(chat.getByLabelText('Model'), { target: { value: 'haiku' } });
    fireEvent.change(chat.getByLabelText('Turns that run together'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /save ai settings/i }));
    await waitFor(() => expect(api.saveAISettings).toHaveBeenCalledWith(expect.objectContaining({ chat: { model: 'haiku', turnsTogether: 5 } })));
  });

  it('shows detection and saves executable overrides', async () => {
    const settings = {
      defaultProvider: 'codex', defaultTerminal: 'terminal',
      providers: { codex: { enabled: true, executable: 'codex', args: ['Read {contextFile}'] } },
      terminals: { terminal: { enabled: true, executable: '/Terminal.app', args: [] } }
    };
    vi.mocked(api.aiSettings).mockResolvedValue(settings);
    vi.mocked(api.aiCapabilities).mockResolvedValue([
      { id: 'codex', kind: 'provider', detected: true, configured: true, executable: '/bin/codex' },
      { id: 'terminal', kind: 'terminal', detected: false, configured: true, executable: '/Terminal.app', reason: 'configured path was not found' }
    ]);
    vi.mocked(api.saveAISettings).mockImplementation(async (value) => value);
    render(<SettingsPage settings={defaultAppSettings} onChange={vi.fn()} />);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Settings areas' })).getByRole('button', { name: /AI tools/ }));
    expect(await screen.findByText('Detected')).toBeInTheDocument();
    const executable = screen.getAllByLabelText('Executable')[0];
    fireEvent.change(executable, { target: { value: '/custom/codex' } });
    fireEvent.click(screen.getByRole('button', { name: /save ai settings/i }));
    await waitFor(() => expect(api.saveAISettings).toHaveBeenCalledWith(expect.objectContaining({
      providers: { codex: expect.objectContaining({ executable: '/custom/codex' }) }
    })));
  });

  it('renders AI templates when persisted args are null', async () => {
    vi.mocked(api.aiSettings).mockResolvedValue({
      defaultProvider: 'codex', defaultTerminal: 'terminal',
      providers: { codex: { enabled: true, executable: 'codex', args: null as unknown as string[] } },
      terminals: { terminal: { enabled: true, executable: '/Terminal.app', args: null as unknown as string[] } }
    });
    vi.mocked(api.aiCapabilities).mockResolvedValue([]);

    render(<SettingsPage settings={defaultAppSettings} onChange={vi.fn()} />);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Settings areas' })).getByRole('button', { name: /AI tools/ }));

    expect(await screen.findByText('Codex')).toBeInTheDocument();
    expect(screen.getAllByLabelText('Arguments, one per line')[0]).toHaveValue('');
  });
});

describe('SettingsPage theme', () => {
  afterEach(() => vi.clearAllMocks());

  it('offers every theme with the current one selected', () => {
    vi.mocked(api.aiSettings).mockResolvedValue(null as never);
    vi.mocked(api.aiCapabilities).mockResolvedValue([]);
    render(<SettingsPage settings={{ ...defaultAppSettings, theme: 'neon' }} onChange={vi.fn()} />);

    const group = screen.getByRole('radiogroup', { name: 'Theme' });
    const options = within(group).getAllByRole('radio');

    expect(options.map((option) => option.getAttribute('aria-label'))).toEqual(['Plain', 'Lattice', 'Neon', 'Aurora', 'Lantern River']);
    expect(within(group).getByRole('radio', { name: /neon/i })).toBeChecked();
    expect(within(group).getByRole('radio', { name: /lattice/i })).not.toBeChecked();
  });

  it('reports the chosen theme without disturbing the other settings', () => {
    vi.mocked(api.aiSettings).mockResolvedValue(null as never);
    vi.mocked(api.aiCapabilities).mockResolvedValue([]);
    const onChange = vi.fn();
    const settings = { ...defaultAppSettings, theme: 'lattice' as const, visibleWorkstreamStatuses: ['draft' as const] };
    render(<SettingsPage settings={settings} onChange={onChange} />);

    fireEvent.click(screen.getByRole('radio', { name: 'Plain' }));

    expect(onChange).toHaveBeenCalledWith({ ...settings, theme: 'plain' });
  });

  it('turns agent faces off and on', () => {
    vi.mocked(api.aiSettings).mockResolvedValue(null as never);
    vi.mocked(api.aiCapabilities).mockResolvedValue([]);
    const onChange = vi.fn();
    render(<SettingsPage settings={defaultAppSettings} onChange={onChange} />);
    const toggle = screen.getByRole('checkbox', { name: 'Agent faces' });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith({ ...defaultAppSettings, agentFaces: false });
  });
});

describe('SettingsPage areas', () => {
  afterEach(() => vi.clearAllMocks());

  it('shows one area at a time, chosen from the menu or, on a phone, the select', () => {
    vi.mocked(api.aiSettings).mockResolvedValue(null as never);
    vi.mocked(api.aiCapabilities).mockResolvedValue([]);
    render(<SettingsPage settings={defaultAppSettings} onChange={vi.fn()} />);
    const menu = screen.getByRole('navigation', { name: 'Settings areas' });

    expect(within(menu).getByRole('button', { name: /Appearance/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Headless settings' })).not.toBeInTheDocument();

    fireEvent.click(within(menu).getByRole('button', { name: /Headless/ }));
    expect(screen.getByRole('region', { name: 'Headless settings' })).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Theme' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox', { name: 'Settings area' }), { target: { value: 'appearance' } });
    expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBeInTheDocument();
  });
});
