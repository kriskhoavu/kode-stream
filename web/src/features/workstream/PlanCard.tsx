import { memo } from 'react';
import type { DragEvent, MouseEvent } from 'react';
import { BookOpen, Bot, FileText, Folder, GitBranch, Hand, MessageSquare, Play, Ticket, TriangleAlert } from 'lucide-react';
import { StatusMenu } from '../../components/StatusMenu';
import type { ItemStatus, ItemSummary, WorkspaceConfig } from '../../lib/types';
import { isDocumentationMetadataSource } from '../../lib/vocabulary';
import { sourceLabel } from './filtering';
import { isItemDraggable } from './dragAndDrop';
import { AgentCluster, type AgentFocus } from './AgentsPanel';
import { type ItemAgents } from './useItemSessions';
import { isSyntheticItem, taskCardLabels, ticketLabels, type CardWork } from './harnessJoin';
import { HarnessCardChips } from './HarnessCardChips';
import { HarnessCardRail } from './HarnessCardRail';
import { showsRail } from './cardRail';

export const PlanCard = memo(function PlanCard({ item: plan, cardKey, workspace, pending, active, created, agents, work, harnessOn = false, movable = true, startable = false, onRunWithHarness, onOpenTask, onDragStart, onDragEnd, onPreview, onOpen, onMove, onOpenAgent, chatTitle, onOpenChat }: {
  item: ItemSummary;
  /** The card's identity on the board, which outlives the item's id when a task gains its plan. */
  cardKey?: string;
  workspace?: WorkspaceConfig;
  pending: boolean;
  active: boolean;
  created: boolean;
  agents?: ItemAgents;
  work?: CardWork;
  harnessOn?: boolean;
  // False while Headless owns the column, or when the plan is not on the checkout.
  movable?: boolean;
  startable?: boolean;
  onRunWithHarness?: () => void;
  onOpenTask?: () => void;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onPreview: () => void;
  onOpen: () => void;
  onMove: (status: ItemStatus) => void;
  onOpenAgent: (focus: AgentFocus) => void;
  /** The person's chat that created this card's task. */
  chatTitle?: string;
  onOpenChat?: () => void;
}) {
  const source = sourceLabel(plan, workspace);
  const docs = isDocumentationMetadataSource(plan.metadataSource);
  const showItem = plan.identifier.toLowerCase() !== plan.title.toLowerCase();
  // A tag equal to the source badge is redundant on any card.
  // A documentation card names its kind and folder already, so the kind tag repeats it.
  const tags = (docs ? plan.tags.filter((tag) => tag !== plan.scope && tag !== plan.identifier && tag !== plan.metadataSource) : plan.tags).filter((tag) => tag !== source);
  const synthetic = isSyntheticItem(plan);
  const keyOpens = !docs && (synthetic || showItem);
  const draggable = startable || (isItemDraggable(plan) && !pending && !synthetic && movable);
  const ticketLabel = work ? taskCardLabels[work.task.source.kind] : 'Task';
  const ticketOrigin = work ? ticketLabels[work.task.source.kind] : 'Task';
  const offCheckout = plan.sourceMode === 'snapshot';
  const byHand = !work && harnessOn && !docs && plan.status !== 'unsorted';
  const canMove = plan.status !== 'unsorted' && !synthetic && movable && !docs;
  const navigate = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onOpen();
  };
  const preview = () => { if (synthetic) onOpenTask?.(); else onPreview(); };
  const classes = ['plan-card'];
  if (docs) classes.push('docs-plan');
  if (work) classes.push('harness-card');
  if (work?.task.needsYou || work?.waiting.length) classes.push('needs-you-card');
  if ((work?.status === 'working' && !work.waitsForRole) || work?.status === 'starting') classes.push('working-card');
  if (synthetic) classes.push('ticket-card');
  else if (!docs) classes.push('plan-kind-card');
  if (synthetic && !work?.run) classes.push('no-plan');
  if (draggable) classes.push('draggable');
  if (active) classes.push('dragging');
  if (pending) classes.push('move-pending');
  if (created) classes.push('just-created');
  return (
    <article
      data-item-id={plan.id}
      data-card-key={cardKey ?? plan.id}
      data-card-kind={docs ? 'docs' : synthetic ? 'task' : 'plan'}
      className={classes.join(' ')}
      draggable={draggable}
      aria-busy={pending}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={preview}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        preview();
      }
      }}
    >
      {docs && (
        <div className="card-kind-row">
          <span className="card-kind docs" title="Documentation: the Markdown in this folder, read as one card"><BookOpen size={13} aria-hidden="true" /><span>Docs</span></span>
        </div>
      )}
      {!docs && (
        <div className="card-kind-row">
          <span className={synthetic ? 'card-kind ticket' : 'card-kind plan'} title={synthetic ? `${ticketOrigin}. No plan yet: Headless writes it.` : undefined}>
            {synthetic ? <Ticket size={13} aria-hidden="true" /> : <FileText size={13} aria-hidden="true" />}
            <span className="card-kind-word">{synthetic ? ticketLabel : 'Plan'}</span>
            {keyOpens && <><span className="card-kind-word" aria-hidden="true">·</span><button type="button" className="card-kind-key" title={`Open ${plan.identifier}`} onPointerDown={(event) => event.stopPropagation()} onClick={navigate}>{plan.identifier}</button></>}
          </span>
          {!synthetic && <AgentCluster agents={agents} title={plan.title} onOpen={onOpenAgent} />}
          {onOpenChat && <button type="button" className="card-chat-mark" title={`From the chat “${chatTitle}”`} aria-label={`Open the chat that created ${plan.identifier}`} onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onOpenChat(); }}><MessageSquare size={14} aria-hidden="true" /></button>}
        </div>
      )}
      {/* The card shows the title alone; the description waits in the preview. A hover shows it. */}
      <div className="plan-card-title" title={plan.description || undefined}>
        {keyOpens
          ? <strong className="plan-card-heading">{plan.title}</strong>
          : <button type="button" className="plan-card-link plan-card-heading" onPointerDown={(event) => event.stopPropagation()} onClick={navigate}>{plan.title}</button>}
      </div>
      {docs && showItem && <span className="plan-card-identifier">{plan.identifier}</span>}
      {offCheckout && <span className="plan-card-branch" title={`Read only: this plan is on ${plan.branch}`}><GitBranch size={12} aria-hidden="true" />{plan.branch}</span>}
      {plan.unknownStatus && <span className="plan-card-warning" role="note"><TriangleAlert size={12} aria-hidden="true" />Unknown status “{plan.unknownStatus}”</span>}
      {tags.length > 0 && <div className="tags">{tags.slice(0, 3).map((tag: string) => <span key={tag}>{tag}</span>)}</div>}
      {work && (showsRail(work) ? <HarnessCardRail work={work} /> : <HarnessCardChips work={work} />)}
      {docs ? <footer className="docs-card-footer">
        <span className="docs-card-folder" title={plan.itemPath}><Folder size={12} aria-hidden="true" />{(plan.itemPath || source) + '/'}</span>
        <time>{plan.updatedAt ? new Date(plan.updatedAt).toLocaleDateString() : 'No date'}</time>
      </footer> : <footer>
        <span className="avatar">{(plan.author || plan.owner || '?').slice(0, 1).toUpperCase()}</span>
        <span className="plan-card-byline">
          <span>{plan.author || plan.owner || 'Unknown'}</span>
          <span aria-hidden="true">·</span>
          <time>{plan.updatedAt ? new Date(plan.updatedAt).toLocaleDateString() : 'No date'}</time>
        </span>
        {work
          ? <span className="plan-card-mode" title="Headless works on this card"><Bot aria-hidden="true" size={12} /><span className="plan-card-mode-label">Headless</span></span>
          : byHand && <span className="plan-card-mode" title="A person works on this card"><Hand aria-hidden="true" size={12} /><span className="plan-card-mode-label">By hand</span></span>}
      </footer>}
      {(canMove || (byHand && onRunWithHarness)) && (
        <div className="plan-card-actions">
          {canMove && <StatusMenu value={plan.status} onChange={onMove} ariaLabel="Move item status" />}
          {byHand && onRunWithHarness && <button type="button" className="secondary plan-card-run" aria-label="Run headless" title="Run headless" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onRunWithHarness(); }}><Play aria-hidden="true" size={12} />Run</button>}
        </div>
      )}
    </article>
  );
});
