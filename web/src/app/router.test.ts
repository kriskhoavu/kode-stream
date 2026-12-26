import { describe, expect, it } from 'vitest';
import { canvasLocationFromSearch, canvasPath, chatRoute, claudeSessionKey, claudeSessionOf, knowledgeLocationFromSearch, knowledgePath, pathForRoute, routeDescriptors, routeFromLocation, routeFromPath } from './router';

describe('router', () => {
  it('parses item workspace routes', () => {
    window.history.pushState(null, '', '/items/PM-003%20Architecture');

    expect(routeFromLocation()).toEqual({ name: 'item', itemId: 'PM-003 Architecture' });
  });

  it('opens a card session from the Workstream agent parameter only with an item', () => {
    window.history.pushState(null, '', '/workstream?itemId=p1&agent=embedded-1');
    expect(routeFromLocation()).toEqual({ name: 'workstream', focusedItemId: 'p1', focusedSessionId: 'embedded-1' });
    window.history.pushState(null, '', '/workstream?agent=embedded-1');
    expect(routeFromLocation()).toEqual({ name: 'workstream' });
    expect(pathForRoute({ name: 'workstream', focusedItemId: 'p1', focusedSessionId: 'embedded-1' })).toBe('/workstream?itemId=p1&agent=embedded-1');
  });

  it('parses and builds a chat, a new chat and nothing deeper', () => {
    window.history.pushState(null, '', '/chat');
    expect(routeFromLocation()).toEqual({ name: 'chat', panes: ['new'] });
    window.history.pushState(null, '', '/chat/');
    expect(routeFromLocation()).toEqual({ name: 'chat', panes: ['new'] });
    window.history.pushState(null, '', '/chat/chat%201');
    expect(routeFromLocation()).toEqual({ name: 'chat', panes: ['chat 1'] });
    window.history.pushState(null, '', '/chat/one/two');
    expect(routeFromLocation()).toEqual({ name: 'not-found', path: '/chat/one/two' });
    expect(pathForRoute({ name: 'chat', panes: ['new'] })).toBe('/chat');
    expect(pathForRoute({ name: 'chat', panes: ['chat 1'] })).toBe('/chat/chat%201');
    expect(routeDescriptors.chat.title).toBe('Chat · Kode Stream');
  });

  it('parses and builds a Claude session as a pane of the Chat page', () => {
    expect(routeFromPath('/chat/claude/session%201')).toEqual({ name: 'chat', panes: ['claude:session 1'] });
    expect(routeFromPath('/chat/claude/one/two')).toEqual({ name: 'not-found', path: '/chat/claude/one/two' });
    expect(pathForRoute(chatRoute(claudeSessionKey('session 1')))).toBe('/chat/claude/session%201');
    expect(claudeSessionOf('claude:s')).toBe('s');
    expect(claudeSessionOf('s')).toBeUndefined();
  });

  it('keeps every pane in the address, left to right, and reads each form back', () => {
    const forms: [string[], string][] = [
      [['a', 'b'], '/chat/a?beside=b'],
      [['a', 'claude:s', 'new'], '/chat/a?beside=claude:s,new'],
      [['claude:s', 'a'], '/chat/claude/s?beside=a'],
      [['new', 'a', 'claude:s'], '/chat?beside=a,claude:s']
    ];
    for (const [panes, path] of forms) {
      const url = new URL(pathForRoute({ name: 'chat', panes }), 'http://kode-stream');
      expect(decodeURIComponent(url.pathname + url.search)).toBe(path);
      expect(routeFromPath(url.pathname, url.search)).toEqual({ name: 'chat', panes });
      expect(routeFromPath(path.split('?')[0], `?${path.split('?')[1]}`)).toEqual({ name: 'chat', panes });
    }
  });

  it('shows a conversation once, and three panes at most', () => {
    expect(routeFromPath('/chat/a', '?beside=a,b,,b,c,d')).toEqual({ name: 'chat', panes: ['a', 'b', 'c'] });
    expect(chatRoute()).toEqual({ name: 'chat', panes: ['new'] });
    expect(chatRoute('a', 'a', 'b', 'c', 'd')).toEqual({ name: 'chat', panes: ['a', 'b', 'c'] });
  });

  it('parses and builds All conversations, with the words of its filter', () => {
    expect(routeFromPath('/chat/all')).toEqual({ name: 'conversations' });
    expect(routeFromPath('/chat/all/', '?q=')).toEqual({ name: 'conversations' });
    expect(routeFromPath('/chat/all', '?q=voucher+codes')).toEqual({ name: 'conversations', q: 'voucher codes' });
    expect(pathForRoute({ name: 'conversations' })).toBe('/chat/all');
    expect(pathForRoute({ name: 'conversations', q: 'voucher codes' })).toBe('/chat/all?q=voucher+codes');
    expect(routeDescriptors.conversations.title).toBe('All conversations · Kode Stream');
  });

  it('builds paths for routes', () => {
    expect(pathForRoute({ name: 'workstream' })).toBe('/workstream');
    expect(pathForRoute({ name: 'workstream', focusedItemId: 'item 1' })).toBe('/workstream?itemId=item+1');
    expect(pathForRoute({ name: 'workspaces' })).toBe('/workspaces');
    expect(pathForRoute({ name: 'settings' })).toBe('/settings');
    expect(pathForRoute({ name: 'item', itemId: 'PM-003 Architecture' })).toBe('/items/PM-003%20Architecture');
	expect(pathForRoute({ name: 'knowledge', location: { workspaceId: 'workspace one', slug: 'article overview', view: 'read' } }))
		.toBe('/knowledge?workspaceId=workspace+one&slug=article+overview&view=read');
  });

	it('parses and builds Knowledge selections', () => {
		window.history.pushState(null, '', '/knowledge?workspaceId=ws&root=docs%2Fwiki&slug=overview&view=read');
		expect(routeFromLocation()).toEqual({ name: 'knowledge', location: { workspaceId: 'ws', slug: 'overview', view: 'read' } });
		expect(knowledgeLocationFromSearch('?view=invalid&slug=page')).toEqual({ slug: 'page' });
		expect(knowledgePath()).toBe('/knowledge');
	});

	it('parses and builds checkout-derived Workbench context', () => {
		window.history.pushState(null, '', '/canvas?workspaceId=ws+one&branch=feature%2FPM-037');
		expect(routeFromLocation()).toEqual({ name: 'canvas', location: { workspaceId: 'ws one' } });
		expect(pathForRoute({ name: 'canvas', location: { workspaceId: 'ws one' } })).toBe('/canvas?workspaceId=ws+one');
		expect(canvasLocationFromSearch('?branch=main')).toBeUndefined();
		expect(canvasPath()).toBe('/canvas');
	});

	it('leaves Crew, the view Agent Space opens on, out of the address and reads it back', () => {
		expect(canvasPath({ workspaceId: 'ws', view: 'crew' })).toBe('/canvas?workspaceId=ws');
		expect(canvasLocationFromSearch('?workspaceId=ws&view=crew')).toEqual({ workspaceId: 'ws', selectedNodeId: undefined, view: 'crew' });
	});

	it('names the Sessions and Canvas views in the address', () => {
		window.history.pushState(null, '', '/canvas?workspaceId=ws+one');
		expect(routeFromLocation()).toEqual({ name: 'canvas', location: { workspaceId: 'ws one', view: undefined } });
		expect(pathForRoute({ name: 'canvas', location: { workspaceId: 'ws one', view: 'sessions' } })).toBe('/canvas?workspaceId=ws+one&view=sessions');
		window.history.pushState(null, '', '/canvas?workspaceId=ws+one&view=canvas');
		expect(routeFromLocation()).toEqual({ name: 'canvas', location: { workspaceId: 'ws one', view: 'canvas' } });
		expect(pathForRoute({ name: 'canvas', location: { workspaceId: 'ws one', view: 'canvas' } })).toBe('/canvas?workspaceId=ws+one&view=canvas');
		window.history.pushState(null, '', '/canvas?workspaceId=ws+one&view=sessions');
		expect(routeFromLocation()).toEqual({ name: 'canvas', location: { workspaceId: 'ws one', view: 'sessions' } });
	});

	it('parses and builds a selected Canvas node for a session handoff', () => {
		window.history.pushState(null, '', '/canvas?workspaceId=ws+one&selectedNodeId=session%3Aembedded-1');
		expect(routeFromLocation()).toEqual({ name: 'canvas', location: { workspaceId: 'ws one', selectedNodeId: 'session:embedded-1', view: 'canvas' } });
		expect(pathForRoute({ name: 'canvas', location: { workspaceId: 'ws one', selectedNodeId: 'session:embedded-1', view: 'canvas' } })).toBe('/canvas?workspaceId=ws+one&selectedNodeId=session%3Aembedded-1&view=canvas');
	});

	it('redirects the legacy Sessions route into the Workbench Sessions view', () => {
		window.history.pushState(null, '', '/sessions');
		expect(routeFromLocation()).toEqual({ name: 'canvas', location: { view: 'sessions' } });
	});

  it('keeps valid legacy top-level routes and presents unknown paths as accessible not-found routes', () => {
    window.history.pushState(null, '', '/items');
    expect(routeFromLocation()).toEqual({ name: 'not-found', path: '/items' });
    window.history.pushState(null, '', '/branches');
    expect(routeFromLocation()).toEqual({ name: 'not-found', path: '/branches' });
    window.history.pushState(null, '', '/workstream?itemId=item-1');
    expect(routeFromLocation()).toEqual({ name: 'workstream', focusedItemId: 'item-1' });
    window.history.pushState(null, '', '/kanban?itemId=item-1');
    expect(routeFromLocation()).toEqual({ name: 'not-found', path: '/kanban' });
    window.history.pushState(null, '', '/explorer?workspaceId=ws-1&path=docs%2Fguide.md');
    expect(routeFromLocation()).toEqual({ name: 'not-found', path: '/explorer' });
    window.history.pushState(null, '', '/settings');
    expect(routeFromLocation()).toEqual({ name: 'settings' });
  });

  it('matches route segments exactly', () => {
    window.history.pushState(null, '', '/workspaces-anything');
    expect(routeFromLocation()).toEqual({ name: 'not-found', path: '/workspaces-anything' });
    window.history.pushState(null, '', '/settings-extra');
    expect(routeFromLocation()).toEqual({ name: 'not-found', path: '/settings-extra' });
  });

  it('declares an accessible title and focus target for every route', () => {
    expect(Object.values(routeDescriptors).every((descriptor) => descriptor.title.includes('Kode Stream') && descriptor.mainId === 'app-main')).toBe(true);
  });

  it('sends an old harness link to the board, and a run link to its card', () => {
    window.history.pushState(null, '', '/harness');
    expect(routeFromLocation()).toEqual({ name: 'workstream' });
    window.history.pushState(null, '', '/harness/queue');
    expect(routeFromLocation()).toEqual({ name: 'workstream' });
    window.history.pushState(null, '', '/harness/runs/run%201?tab=live');
    expect(routeFromLocation()).toEqual({ name: 'harness-run', runId: 'run 1' });
    window.history.pushState(null, '', '/harness/nowhere');
    expect(routeFromLocation()).toEqual({ name: 'workstream' });
    expect(pathForRoute({ name: 'harness-run', runId: 'run 1' })).toBe('/harness/runs/run%201');
  });
});

describe('item page tabs', () => {
  it('parses ?view=run and ?view=plan on an item and writes them back, a ticket\'s page included', () => {
    window.history.pushState(null, '', '/items/p1?view=agents');
    expect(routeFromLocation()).toEqual({ name: 'item', itemId: 'p1', view: 'agents' });
    window.history.pushState(null, '', '/items/p1?view=run');
    expect(routeFromLocation()).toEqual({ name: 'item', itemId: 'p1', view: 'agents' });
    window.history.pushState(null, '', '/items/p1?view=plan');
    expect(routeFromLocation()).toEqual({ name: 'item', itemId: 'p1', view: 'plan' });
    window.history.pushState(null, '', '/items/harness%3Atask-7?view=run');
    expect(routeFromLocation()).toEqual({ name: 'item', itemId: 'harness:task-7', view: 'agents' });
    expect(pathForRoute({ name: 'item', itemId: 'harness:task-7' })).toBe('/items/harness%3Atask-7');
    window.history.pushState(null, '', '/items/p1?view=other');
    expect(routeFromLocation()).toEqual({ name: 'item', itemId: 'p1' });
    expect(pathForRoute({ name: 'item', itemId: 'p1', view: 'agents' })).toBe('/items/p1?view=agents');
    expect(pathForRoute({ name: 'item', itemId: 'p1' })).toBe('/items/p1');
  });
});
