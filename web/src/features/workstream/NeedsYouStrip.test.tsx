import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NeedsYouStrip } from './NeedsYouStrip';
import { initialHarnessState } from '../harness/harnessState';
import { status } from '../harness/testData';

afterEach(cleanup);

describe('NeedsYouStrip', () => {
	it('says why no agent run starts when the budget is spent or an engine has no configured profile', () => {
		const state = {
			...initialHarnessState,
			status: status({
				mode: 'cloud',
				budget: { dailyUsd: 20, billedTodayUsd: 21.5, reached: true },
				engines: [{ id: 'claudecode', available: true, problem: 'Engine claudecode has no configured profile. Give one of claude-api, claude-subscription in the providers file.' }]
			})
		};
		render(<NeedsYouStrip state={state} onApprove={vi.fn()} onReject={vi.fn()} />);
		expect(screen.getByText(/\$21\.50 of \$20\.00 billed today/)).toBeTruthy();
		expect(screen.getByText(/Engine claudecode has no configured profile/)).toBeTruthy();
		expect(screen.getByRole('heading', { name: /Needs you/ }).textContent).toContain('2');
	});

	it('names a stopped or not configured profile that a role uses, and no profile that none uses', () => {
		const field = (found: boolean) => [{ name: 'apiKey', required: true, secret: true, found }];
		const state = {
			...initialHarnessState,
			status: status({
				mode: 'cloud',
				profiles: [
					{ id: 'claude-api', engine: 'claudecode', title: 'Claude Code on an Anthropic API key', billing: 'billed', state: 'stopped', fields: field(true), used: true, problem: 'Profile claude-api failed authentication with apiKey. Replace them in the providers file and restart Kode Stream.' },
					{ id: 'codex-api', engine: 'codex', title: 'Codex on an OpenAI API key', billing: 'billed', state: 'not_configured', fields: field(false), used: true, problem: 'Profile codex-api is not configured: the providers file has no apiKey.' },
					{ id: 'opencode-openai', engine: 'opencode', title: 'OpenCode on an OpenAI API key', billing: 'billed', state: 'not_configured', fields: field(false), used: false, problem: 'Profile opencode-openai is not configured: the providers file has no apiKey.' }
				]
			})
		};
		render(<NeedsYouStrip state={state} onApprove={vi.fn()} onReject={vi.fn()} />);
		expect(screen.getByText(/Profile claude-api failed authentication with apiKey/)).toBeTruthy();
		expect(screen.getByText(/Profile codex-api is not configured: the providers file has no apiKey/)).toBeTruthy();
		expect(screen.queryByText(/opencode-openai/)).toBeNull();
		expect(screen.getByRole('heading', { name: /Needs you/ }).textContent).toContain('2');
	});

	it('shows nothing when nothing waits and the server can start runs', () => {
		const state = { ...initialHarnessState, status: status({ budget: { dailyUsd: 20, billedTodayUsd: 3, reached: false } }) };
		const { container } = render(<NeedsYouStrip state={state} onApprove={vi.fn()} onReject={vi.fn()} />);
		expect(container.textContent).toBe('');
	});
});
