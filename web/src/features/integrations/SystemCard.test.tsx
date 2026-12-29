import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Part, SystemCard } from './SystemCard';

afterEach(cleanup);

function Card({ onDisconnect = () => undefined }: { onDisconnect?: () => void }) {
	const [open, setOpen] = useState(false);
	return (
		<SystemCard system="github" name="GitHub" mark="Gh" facts="owner/name" state="attention" open={open} onToggle={() => setOpen((current) => !current)} actions={[{ label: 'Disconnect GitHub', danger: true, onSelect: onDisconnect }]}>
			<Part name="Connection" says="How Kode Stream reaches GitHub.">the fields</Part>
		</SystemCard>
	);
}

describe('SystemCard', () => {
	it('shows its name, its facts and its state, and folds its parts', () => {
		render(<Card />);
		expect(screen.getByRole('heading', { name: 'GitHub' })).toBeInTheDocument();
		expect(screen.getByText('owner/name')).toBeInTheDocument();
		expect(screen.getByText('Needs attention')).toBeInTheDocument();
		const fold = screen.getByRole('button', { name: 'Unfold GitHub' });
		expect(fold).toHaveAttribute('aria-expanded', 'false');
		// The parts are not drawn while folded, so the button names no element that is absent.
		expect(fold).not.toHaveAttribute('aria-controls');
		expect(screen.queryByRole('region', { name: 'Connection' })).not.toBeInTheDocument();
		fireEvent.click(fold);
		expect(screen.getByRole('button', { name: 'Fold GitHub' })).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getByRole('region', { name: 'Connection' })).toHaveTextContent('How Kode Stream reaches GitHub.');
	});

	it('keeps the action that removes something behind the more button', () => {
		const onDisconnect = vi.fn();
		render(<Card onDisconnect={onDisconnect} />);
		const more = screen.getByRole('button', { name: 'More for GitHub' });
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		fireEvent.click(more);
		expect(more).toHaveAttribute('aria-expanded', 'true');
		const item = screen.getByRole('menuitem', { name: 'Disconnect GitHub' });
		expect(item).toHaveFocus();
		fireEvent.click(item);
		expect(onDisconnect).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		// The action can remove its own menu, so the focus goes to the fold button of the card.
		expect(screen.getByRole('button', { name: 'Unfold GitHub' })).toHaveFocus();
	});

	it('closes the menu when Tab leaves it', () => {
		render(<Card />);
		const more = screen.getByRole('button', { name: 'More for GitHub' });
		fireEvent.click(more);
		fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Disconnect GitHub' }), { key: 'Tab' });
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(more).toHaveFocus();
	});

	it('closes the menu on Escape, with the focus back on its button, and on a click outside', () => {
		render(<><Card /><button type="button">Elsewhere</button></>);
		const more = screen.getByRole('button', { name: 'More for GitHub' });
		fireEvent.click(more);
		fireEvent.keyDown(window, { key: 'Escape' });
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(more).toHaveFocus();
		fireEvent.click(more);
		fireEvent.pointerDown(screen.getByRole('button', { name: 'Elsewhere' }));
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	});
});
