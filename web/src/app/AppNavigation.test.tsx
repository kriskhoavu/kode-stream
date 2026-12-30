import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LeftNav, type DrawerTools } from './AppNavigation';

afterEach(cleanup);

function nav(tools?: DrawerTools) {
	render(<LeftNav route={{ name: 'settings' }} navigate={vi.fn()} collapsed={false} onToggle={vi.fn()} drawer={{ open: true, onClose: vi.fn() }} tools={tools} />);
}

describe('what the top bar offers, in the drawer', () => {
	it('is not there without the tools', () => {
		nav();
		expect(screen.queryByRole('group', { name: 'Kode Stream' })).not.toBeInTheDocument();
	});

	it('searches, shows the activity, changes the mode and opens Settings', () => {
		const tools = { mode: 'light', onSearch: vi.fn(), onActivity: vi.fn(), onMode: vi.fn(), onSettings: vi.fn() };
		nav(tools);
		const group = within(screen.getByRole('group', { name: 'Kode Stream' }));
		fireEvent.click(group.getByRole('button', { name: 'Global search' }));
		fireEvent.click(group.getByRole('button', { name: 'Recent activity' }));
		fireEvent.click(group.getByRole('button', { name: 'Switch to dark mode' }));
		fireEvent.click(group.getByRole('button', { name: 'Settings' }));
		expect(tools.onSearch).toHaveBeenCalledTimes(1);
		expect(tools.onActivity).toHaveBeenCalledTimes(1);
		expect(tools.onMode).toHaveBeenCalledTimes(1);
		expect(tools.onSettings).toHaveBeenCalledTimes(1);
		expect(group.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
	});

	it('names the mode that a click gives', () => {
		nav({ mode: 'dark', onSearch: vi.fn(), onActivity: vi.fn(), onMode: vi.fn(), onSettings: vi.fn() });
		expect(screen.getByRole('button', { name: 'Switch to light mode' })).toBeInTheDocument();
	});
});
