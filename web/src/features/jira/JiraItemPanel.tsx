import { ChevronDown, ChevronRight, ExternalLink, FileDown, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../../shared/api';
import { MarkdownPreview } from '../content-viewer/renderers/MarkdownPreview';
import { useJiraIssue } from './useJiraIssue';
import type { JiraIssueSource } from './useJiraIssue';

type JiraItemPanelProps = ({ itemId: string; workspaceId?: undefined; issueKey?: undefined } | { itemId?: undefined; workspaceId: string; issueKey: string }) & {
  /** A page of its own: the summary and description beside a column of the ticket's facts and attachments. */
  wide?: boolean;
  /** Shown under the facts column of a wide panel. */
  aside?: ReactNode;
};

export function JiraItemPanel(props: JiraItemPanelProps) {
  const source: JiraIssueSource = props.itemId !== undefined ? { itemId: props.itemId } : { workspaceId: props.workspaceId, issueKey: props.issueKey };
  const attachmentURL = (attachmentId: string) => 'itemId' in source ? api.jiraAttachmentURL(source.itemId, attachmentId) : api.workspaceJiraAttachmentURL(source.workspaceId, source.issueKey, attachmentId);
  const [attachmentsOpen, setAttachmentsOpen] = useState(Boolean(props.wide));
  const jira = useJiraIssue(source);
  // A wide panel keeps its aside while the ticket loads or cannot be read.
  const withAside = (state: ReactNode) => props.wide && props.aside ? <>{state}{props.aside}</> : state;
  if (jira.loading) return withAside(<div className="jira-panel-state" role="status">Loading Jira ticket...</div>);
  if (jira.error) return withAside(<div className="jira-panel-state error" role="alert">{jira.error}</div>);
  if (!jira.result) return withAside(null);
  if (jira.result.state !== 'available' || !jira.result.issue) return withAside(<div className="jira-panel-state"><strong>{stateTitle(jira.result.state)}</strong><span>{jira.result.message}</span>{jira.result.recoveryHint && <small>{jira.result.recoveryHint}</small>}<button className="secondary" type="button" disabled={jira.refreshing} onClick={() => void jira.refresh()}><RefreshCw size={14} /> Refresh</button></div>);
  const issue = jira.result.issue;
  const heading = <div className="jira-panel-heading"><a href={issue.browserUrl} target="_blank" rel="noreferrer"><strong>{issue.key}</strong> <ExternalLink size={13} /></a><button className="icon-button" type="button" aria-label="Refresh Jira ticket" disabled={jira.refreshing} onClick={() => void jira.refresh()}><RefreshCw size={14} /></button></div>;
  const facts = <dl>
      <dt>Status</dt><dd><span className={`jira-status-badge ${statusTone(issue.statusCategory)}`}>{issue.status || '—'}</span></dd>
      <dt>Type</dt><dd>{issue.issueType || '—'}</dd>
      <dt>Priority</dt><dd>{issue.priority || '—'}</dd>
      <dt>Assignee</dt><dd>{issue.assignee?.displayName || 'Unassigned'}</dd>
      <dt>Reporter</dt><dd>{issue.reporter?.displayName || '—'}</dd>
      <dt>Updated</dt><dd>{formatDate(issue.updatedAt)}</dd>
    </dl>;
  const labels = issue.labels.length > 0 && <div className="jira-labels">{issue.labels.map((label) => <span key={label}>{label}</span>)}</div>;
  const truncated = issue.truncated && <p className="jira-panel-state" role="status">{issue.warnings?.[0] ?? 'Jira issue content was truncated to safe limits.'}</p>;
  const description = <section><h4>Description</h4>{issue.description
      ? <div className="jira-description"><MarkdownPreview content={issue.description} /></div>
      : <p className="jira-description empty">No description.</p>}</section>;
  const attachments = <section className="jira-attachment-section">
      <button className="jira-attachment-toggle" type="button" aria-expanded={attachmentsOpen} onClick={() => setAttachmentsOpen((open) => !open)}>
        {attachmentsOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        <span>Attachments</span>
        <span className="jira-attachment-count">{issue.attachments.length}</span>
      </button>
      {attachmentsOpen && (issue.attachments.length === 0 ? <p>No attachments.</p> : <ul className="jira-attachments">{issue.attachments.map((attachment) => {
        const url = attachmentURL(attachment.id);
        const previewable = isPreviewableImage(attachment.mediaType);
        return <li className={previewable ? 'jira-attachment image' : 'jira-attachment'} key={attachment.id}>
          {previewable && <a className="jira-attachment-thumbnail" href={url} target="_blank" rel="noreferrer" aria-label={`View ${attachment.filename}`}><img src={url} alt={attachment.filename} loading="lazy" /></a>}
          <span><strong>{attachment.filename}</strong><small>{attachment.mediaType || 'file'} · {formatBytes(attachment.sizeBytes)}</small></span>
          {!previewable && <a className="icon-button" href={url} target="_blank" rel="noreferrer" aria-label={`Open ${attachment.filename}`}><FileDown size={15} /></a>}
        </li>;
      })}</ul>)}
    </section>;
  if (props.wide) return <div className="jira-item-panel jira-item-page">
    <div className="jira-item-main"><h3>{issue.summary}</h3>{truncated}{description}</div>
    <aside className="jira-item-facts" aria-label="Ticket">{heading}{facts}{labels}{attachments}{props.aside}</aside>
  </div>;
  return <div className="jira-item-panel">
    {heading}
    <h3>{issue.summary}</h3>
    {truncated}
    {facts}
    {labels}
    {description}
    {attachments}
  </div>;
}

// Status names vary by project, so the colour comes from Jira's status category.
function statusTone(category?: string) {
  switch (category) {
    case 'done': return 'done';
    case 'indeterminate': return 'in-progress';
    case 'new': return 'todo';
    default: return 'unknown';
  }
}
function stateTitle(state: string) { return ({ not_configured:'Jira not configured', invalid_identifier:'Not a Jira ticket', project_mismatch:'Different Jira project', not_found:'No Jira ticket', authentication_failed:'Jira authentication failed', forbidden:'Jira access forbidden', unavailable:'Jira unavailable' } as Record<string,string>)[state] ?? 'Jira unavailable'; }
function formatDate(value?: string) { if (!value) return '—'; const date=new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleString(); }
function formatBytes(value: number) { if (value < 1024) return `${value} B`; if (value < 1024*1024) return `${(value/1024).toFixed(1)} KB`; return `${(value/(1024*1024)).toFixed(1)} MB`; }
function isPreviewableImage(mediaType: string) { return ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(mediaType.toLowerCase()); }
