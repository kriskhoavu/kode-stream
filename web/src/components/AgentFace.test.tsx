import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentFace, faceMood, providerTone, roleTone } from './AgentFace';

afterEach(cleanup);

// Vitest hands a test an empty stylesheet, so the CSS is read from disk, from the repository root where tests run.
async function readCss(): Promise<string> {
	const fs: { readFileSync(path: string, encoding: 'utf8'): string } = await import('node:fs' as string);
	return fs.readFileSync('web/src/components/agent-face.css', 'utf8');
}

describe('AgentFace', () => {
	it('reads each state as one mood', () => {
		expect(faceMood('working')).toBe('working');
		expect(faceMood('starting')).toBe('working');
		expect(faceMood('waiting')).toBe('waiting');
		expect(faceMood('reporter')).toBe('waiting');
		expect(faceMood('failed')).toBe('troubled');
		expect(faceMood('needs_fix')).toBe('troubled');
		expect(faceMood('done')).toBe('happy');
		expect(faceMood('manual')).toBe('happy');
		for (const status of ['not_started', 'idle', 'stopped', 'skipped', 'up_next'] as const) expect(faceMood(status)).toBe('sleepy');
	});

	it('is decoration unless it is given a label, and floats a z only while asleep', () => {
		const { container, rerender } = render(<AgentFace status="working" tone="var(--info)" />);
		const face = container.querySelector('.agent-face')!;
		expect(face).toHaveAttribute('aria-hidden', 'true');
		expect(face).toHaveAttribute('data-mood', 'working');
		expect(face.querySelector('.agent-face-z')).toBeNull();
		rerender(<AgentFace status="idle" tone="var(--info)" label="Planner, idle" />);
		expect(screen.getByRole('img', { name: 'Planner, idle' })).toHaveAttribute('data-mood', 'sleepy');
		expect(screen.getByRole('img').querySelector('.agent-face-z')).not.toBeNull();
	});

	it('gives each role and provider a colour from the theme', () => {
		expect(roleTone('planner')).toBe('var(--accent-2)');
		expect(roleTone('coder')).toBe('var(--accent)');
		expect(roleTone('qa_fixer')).toBe('var(--success)');
		expect(roleTone('code_reviewer')).toBe(roleTone('plan_reviewer'));
		expect(providerTone('codex')).toBe('var(--success)');
		expect(providerTone('claude')).toBe('var(--accent-2)');
	});

	it('uses theme tokens only, holds still under reduced motion and hides under plain status', async () => {
		const css = await readCss();
		expect(css).toContain('.agent-face-eye');
		expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
		expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none/);
		expect(css).toContain('.plain-agent-status .agent-face { display: none; }');
	});
});
