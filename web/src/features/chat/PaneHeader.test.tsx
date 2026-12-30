import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NavDrawerContext } from '../../app/navDrawer';
import { PaneHeader } from './PaneHeader';

afterEach(cleanup);

describe('the button of the left nav in a pane\'s header', () => {
	it('is not there on a wide window, where the nav stands beside the page', () => {
		render(<PaneHeader origin="ks"><h1>Hello</h1></PaneHeader>);
		expect(screen.queryByRole('button', { name: /Open the navigation/ })).not.toBeInTheDocument();
	});

	it('opens the drawer, and says how many chats wait', () => {
		const open = vi.fn();
		render(<NavDrawerContext.Provider value={{ open, waiting: 2 }}><PaneHeader origin="ks"><h1>Hello</h1></PaneHeader></NavDrawerContext.Provider>);
		const button = screen.getByRole('button', { name: 'Open the navigation, 2 chats wait on you' });
		expect(button).toHaveAttribute('aria-controls', 'left-nav');
		expect(button).toHaveTextContent('2');
		fireEvent.click(button);
		expect(open).toHaveBeenCalledWith(button);
	});

	it('names itself alone while no chat waits', () => {
		render(<NavDrawerContext.Provider value={{ open: vi.fn(), waiting: 0 }}><PaneHeader origin="ks"><h1>Hello</h1></PaneHeader></NavDrawerContext.Provider>);
		expect(screen.getByRole('button', { name: 'Open the navigation' })).toBeInTheDocument();
	});
});
