import { useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../../shared/api';
import type { HarnessSettings, WorkspaceConfig } from '../../lib/types';
import { workspaceSources } from '../../lib/sources';
import { useToast } from '../../components/Toasts';
import type { HarnessClient } from '../harness/harnessClient';
import { normalizeKnowledgeSettings, workspaceInputWithSources } from '../workspaces/workspaceDraft';
import { changedDocuments, draftOf, notSaved, notSent, rebased, withDraftSources, type IntegrationsDraft, type SavedDocument } from './integrationsDraft';

interface Held {
	/** The settings of Headless as the tab read them. Absent: they could not be read, and the tab shows no task intake. */
	settings?: HarnessSettings;
	saved: IntegrationsDraft;
	draft: IntegrationsDraft;
}

export interface SaveFailure {
	/** The sentence that names the part a failed save left. */
	part: string;
	message: string;
}

const readAgainNotice = 'Task intake was not saved. The settings of Headless changed elsewhere, so the tab read them again. Make your change again.';

function refusal(caught: unknown, fallback: string): string {
	if (caught instanceof ApiError) return [caught.message, caught.recoveryHint].filter(Boolean).join(' ') || fallback;
	return caught instanceof Error && caught.message ? caught.message : fallback;
}

const oldRevision = (caught: unknown) => caught instanceof ApiError && caught.status === 409 && caught.code === 'conflict';

function withSettings(held: Held | undefined, workspace: WorkspaceConfig, settings: HarnessSettings): Held {
	const { sources } = draftOf(workspace, settings.sources);
	if (!held) return { settings, saved: draftOf(workspace, settings.sources), draft: draftOf(workspace, settings.sources) };
	return { settings, saved: { ...held.saved, sources }, draft: { ...held.draft, sources } };
}

/** The draft of the Integrations tab: it reads the settings of Headless once, holds every change, and saves the documents that changed, in their order. */
export function useIntegrations({ workspace, client, onWorkspaceSaved, onHeadlessSaved }: {
	workspace: WorkspaceConfig;
	client: HarnessClient;
	onWorkspaceSaved: () => void | Promise<void>;
	onHeadlessSaved: () => void;
}) {
	const [held, setHeld] = useState<Held>();
	const [headlessError, setHeadlessError] = useState('');
	const [reads, setReads] = useState(0);
	const [saving, setSaving] = useState(false);
	const [failure, setFailure] = useState<SaveFailure>();
	const [notice, setNotice] = useState('');
	const toast = useToast();
	const latest = useRef(workspace);
	latest.current = workspace;

	useEffect(() => {
		const controller = new AbortController();
		client.settings(controller.signal).then((settings) => {
			if (controller.signal.aborted) return;
			setHeadlessError('');
			setHeld((current) => withSettings(current, latest.current, settings));
		}, (caught) => {
			if (controller.signal.aborted) return;
			setHeadlessError(refusal(caught, 'The settings of Headless could not be read.'));
			setHeld((current) => current ?? { saved: draftOf(latest.current, []), draft: draftOf(latest.current, []) });
		});
		return () => controller.abort();
	}, [client, reads]);

	const workspaceSettings = JSON.stringify([workspace.jira ?? null, workspace.knowledge ?? null, workspace.runtime ?? null]);
	useEffect(() => {
		setHeld((current) => current && { ...current, ...rebased(current.saved, current.draft, latest.current) });
	}, [workspaceSettings]);

	const dirty = Boolean(held && changedDocuments(held.saved, held.draft).length);
	// A failure is about a draft. When the draft is what is saved again, nothing is left to save or to undo.
	useEffect(() => {
		if (!dirty) setFailure(undefined);
	}, [dirty]);

	const update = (change: (draft: IntegrationsDraft) => IntegrationsDraft) => {
		setNotice('');
		setHeld((current) => current && { ...current, draft: change(current.draft) });
	};

	const undo = () => {
		setFailure(undefined);
		setNotice('');
		setHeld((current) => current && { ...current, draft: current.saved });
	};

	const readAgain = async () => {
		try {
			const settings = await client.settings();
			setHeld((current) => withSettings(current, latest.current, settings));
			setNotice(readAgainNotice);
		} catch (caught) {
			setFailure({ part: 'Task intake was not saved.', message: refusal(caught, 'The settings of Headless could not be read again.') });
		}
	};

	const save = async () => {
		if (!held || saving) return;
		const { draft, settings } = held;
		setSaving(true);
		setFailure(undefined);
		setNotice('');
		let part: SavedDocument = 'workspace';
		try {
			for (part of changedDocuments(held.saved, draft)) {
				if (part === 'workspace') {
					await api.updateWorkspace(workspace.id, { ...workspaceInputWithSources(workspace, workspaceSources(workspace)), jira: draft.jira ?? undefined, knowledge: normalizeKnowledgeSettings(draft.knowledge) });
					setHeld((current) => current && { ...current, saved: { ...current.saved, jira: draft.jira, knowledge: draft.knowledge } });
					void onWorkspaceSaved();
				} else if (part === 'runtime') {
					await api.saveWorkspaceRuntime(workspace.id, draft.runtime);
					setHeld((current) => current && { ...current, saved: { ...current.saved, runtime: draft.runtime } });
					void onWorkspaceSaved();
				} else if (settings) {
					const next = await client.saveSettings(withDraftSources(settings, draft));
					setHeld((current) => withSettings(current, latest.current, next));
					onHeadlessSaved();
				}
			}
			toast({ tone: 'success', title: 'Integrations saved.' });
		} catch (caught) {
			if (part === 'headless' && oldRevision(caught)) await readAgain();
			else setFailure({ part: notSaved(part, held.saved, draft), message: [refusal(caught, 'The server did not answer.'), notSent(part, held.saved, draft)].filter(Boolean).join(' ') });
		} finally {
			setSaving(false);
		}
	};

	return {
		draft: held?.draft,
		saved: held?.saved,
		/** False while the settings of Headless could not be read: the tab then shows the connection of Jira alone. */
		headless: Boolean(held?.settings),
		headlessError,
		readHeadless: () => setReads((count) => count + 1),
		dirty,
		saving,
		failure: dirty ? failure : undefined,
		notice,
		update,
		undo,
		save
	};
}
