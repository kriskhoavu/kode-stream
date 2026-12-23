import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SourceBadge } from './SourceBadge';

describe('SourceBadge', () => {
	it('draws the GitHub mark for a GitHub source and links to it', () => {
		const { container } = render(<SourceBadge kind="github" url="https://github.com/acme/repo/issues/1" />);
		expect(container.querySelector('svg.hx-source-github')).toHaveAttribute('aria-hidden', 'true');
		expect(screen.getByRole('link', { name: 'GitHub' })).toHaveAttribute('title', 'Open in GitHub');
	});

	it('keeps the ticket icon for another source', () => {
		const { container } = render(<SourceBadge kind="jira" />);
		expect(container.querySelector('svg.hx-source-github')).toBeNull();
		expect(container.querySelector('svg')).not.toBeNull();
		expect(screen.getByText('Jira')).toBeInTheDocument();
	});
});
