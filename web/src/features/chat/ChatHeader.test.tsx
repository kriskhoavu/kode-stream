import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/Toasts';
import type { Chat, WorkspaceConfig } from '../../lib/types';
import { ChatHeader } from './ChatHeader';
import { chat } from './testData';

afterEach(cleanup);

const workspaces = [
	{ id: 'w1', name: 'Docs', path: '/docs', baselineBranch: 'main', sources: [{ path: 'plans', shownIn: ['workstream'] }] },
	{ id: 'w2', name: 'Shop', path: '/shop', baselineBranch: 'master', sources: [] },
	{ id: 'w3', name: 'Server', path: '/data/hosted/server', baselineBranch: 'main', accessMode: 'hosted', sources: [] }
] as unknown as WorkspaceConfig[];

function header(shown?: Chat, change: object = {}) {
	const chats = { rename: vi.fn(), remove: vi.fn(), link: vi.fn().mockResolvedValue(undefined), pick: vi.fn(), picked: undefined, ...change };
	render(<ToastProvider><ChatHeader chatId={shown?.id} chat={shown} chats={chats} workspaces={workspaces} onDeleted={vi.fn()} onOpenSession={onOpenSession} /></ToastProvider>);
	return chats;
}
const onOpenSession = vi.fn();
const chip = () => screen.getByRole('button', { name: /^Workspace for this chat/ });
const pick = (role: 'menuitemradio' | 'menuitem', name: RegExp) => {
	fireEvent.click(chip());
	return act(async () => { fireEvent.click(screen.getByRole(role, { name })); });
};

describe('the origin in the header of a chat', () => {
	it('is not there for a chat that started as a chat', () => {
		header(chat('a', { title: 'Hello' }));
		fireEvent.click(screen.getByRole('button', { name: 'Hello' }));
		expect(screen.queryByRole('menuitem', { name: /Claude session/ })).not.toBeInTheDocument();
	});

	it('is an action of the title\'s menu that names the session\'s source, and the header keeps one row', () => {
		onOpenSession.mockClear();
		header(chat('a', { title: 'Hello', origin: { session: 's 1', source: 'cli' } }));
		expect(screen.queryByRole('link')).not.toBeInTheDocument();
		expect(screen.queryByText('CLI')).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Hello' }));
		const action = screen.getByRole('menuitem', { name: /^Open its Claude session/ });
		expect(within(action).getByText('CLI')).toBeInTheDocument();
		fireEvent.click(action);
		expect(onOpenSession).toHaveBeenCalledWith('s 1');
		expect(screen.queryByRole('menu', { name: 'Chat actions' })).not.toBeInTheDocument();
	});
});

describe('the title in the header of a chat', () => {
	it('is the button of the chat\'s actions, and renames the chat', async () => {
		const chats = header(chat('a', { title: 'Hello' }), { rename: vi.fn().mockResolvedValue(undefined) });
		const title = within(screen.getByRole('heading', { name: 'Hello' })).getByRole('button', { name: 'Hello' });
		expect(title).toHaveAttribute('aria-expanded', 'false');
		fireEvent.click(title);
		expect(title).toHaveAttribute('aria-expanded', 'true');
		const menu = within(screen.getByRole('menu', { name: 'Chat actions' }));
		expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument();
		fireEvent.click(menu.getByRole('menuitem', { name: 'Rename' }));
		expect(screen.queryByRole('menu', { name: 'Chat actions' })).not.toBeInTheDocument();
		fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Cart checkout' } });
		await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Rename' })); });
		expect(chats.rename).toHaveBeenCalledWith('a', 'Cart checkout');
	});

	it('is plain text for a chat that the server does not know yet', () => {
		header();
		expect(within(screen.getByRole('heading')).queryByRole('button')).not.toBeInTheDocument();
	});
});

describe('the workspace in the header of a chat', () => {
	it('links a chat, and shows each workspace with its facts', async () => {
		const chats = header(chat('a'));
		expect(chip()).toHaveAccessibleName('Workspace for this chat: No workspace');
		fireEvent.click(chip());
		const menu = screen.getByRole('menu', { name: 'Workspace for this chat' });
		expect(within(menu).getByRole('menuitemradio', { name: /Docs/ })).toHaveTextContent('main · plans');
		expect(within(menu).getByRole('menuitemradio', { name: /Shop/ })).toHaveTextContent('master · plans');
		expect(within(menu).queryByRole('menuitemradio', { name: /Server/ })).not.toBeInTheDocument();
		expect(menu).toHaveTextContent('2 workspaces');
		expect(within(menu).queryByRole('menuitem', { name: 'Remove the link' })).not.toBeInTheDocument();
		await act(async () => { fireEvent.click(within(menu).getByRole('menuitemradio', { name: /Shop/ })); });
		expect(chats.link).toHaveBeenCalledWith('a', 'w2');
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	});

	it('moves and removes a link, and leaves the current one alone', async () => {
		const chats = header(chat('a', { workspace: { id: 'w1', name: 'Docs', linkedBy: 'agent' } }));
		expect(chip()).toHaveTextContent('Read only');
		await pick('menuitemradio', /Docs/);
		expect(chats.link).not.toHaveBeenCalled();
		await pick('menuitemradio', /Shop/);
		expect(chats.link).toHaveBeenLastCalledWith('a', 'w2');
		await pick('menuitem', /Remove the link/);
		expect(chats.link).toHaveBeenLastCalledWith('a', null);
	});

	it('says why a link was not changed', async () => {
		header(chat('a'), { link: vi.fn().mockRejectedValue(new Error('no workspace has the id w2')) });
		await pick('menuitemradio', /Shop/);
		expect(await screen.findByText('The link was not changed')).toBeInTheDocument();
	});

	it('keeps the workspace of a new chat until its first message', async () => {
		const chats = header(undefined, { picked: 'w1' });
		expect(chip()).toHaveAccessibleName('Workspace for this chat: Docs');
		await pick('menuitemradio', /Shop/);
		expect(chats.pick).toHaveBeenCalledWith('w2');
		expect(chats.link).not.toHaveBeenCalled();
	});

	it('says what the chat may do in its workspace', () => {
		header(chat('a', { level: 'edit', workspace: { id: 'w1', name: 'Docs', linkedBy: 'person' } }));
		expect(chip()).toHaveTextContent('Edit');
		fireEvent.click(chip());
		expect(screen.getByRole('menu')).toHaveTextContent('Edit: It edits the files of the checkout');
	});

	it('shows the usual level of a new chat with a workspace', () => {
		header(undefined, { picked: 'w1' });
		expect(chip()).toHaveTextContent('Ask before edits');
	});

	it('closes with Escape and gives the focus back', () => {
		header(chat('a'));
		fireEvent.click(chip());
		fireEvent.keyDown(window, { key: 'ArrowDown' });
		fireEvent.keyDown(window, { key: 'Escape' });
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(chip()).toHaveFocus();
	});
});
