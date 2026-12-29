import { useState, type Ref } from 'react';
import { ApiError, api } from '../../shared/api';
import type { JiraConnection } from '../../lib/types';
import { errorMessage, normalizeJiraDraft } from './workspaceDraft';

/** The fields of a Jira connection. With a workspace, the connection can be tested before it is saved. `baseUrlRef` lets a caller move focus to the first field. */
export function JiraConnectionInputs({ value, onChange, workspaceId, baseUrlRef }: { value: JiraConnection; onChange: (value: JiraConnection) => void; workspaceId?: string; baseUrlRef?: Ref<HTMLInputElement> }) {
  const [testing, setTesting] = useState(false);
  const [resultTone, setResultTone] = useState<'success' | 'error' | null>(null);
  const [result, setResult] = useState('');
  const update = (patch: Partial<JiraConnection>) => onChange({ ...value, ...patch });
  const test = async () => {
    if (!workspaceId) return;
    setTesting(true); setResultTone(null); setResult('');
    try {
      const response = await api.testJiraConnection(workspaceId, normalizeJiraDraft(value));
      setResultTone('success');
      setResult(response.message);
    } catch (caught) {
      setResultTone('error');
      setResult(caught instanceof ApiError && caught.recoveryHint ? `${caught.message} ${caught.recoveryHint}` : errorMessage(caught));
    } finally {
      setTesting(false);
    }
  };
  return <>
    <div className="registration-mode-toggle" role="radiogroup" aria-label="Jira deployment type"><button type="button" role="radio" aria-checked={value.deploymentType === 'cloud'} className={value.deploymentType === 'cloud' ? 'secondary active' : 'secondary'} onClick={() => { if (value.deploymentType !== 'cloud') update({ deploymentType: 'cloud' }); }}>Cloud</button><button type="button" role="radio" aria-checked={value.deploymentType === 'server'} className={value.deploymentType === 'server' ? 'secondary active' : 'secondary'} onClick={() => { if (value.deploymentType !== 'server') update({ deploymentType: 'server', accountEmail: '' }); }}>Server / Data Center</button></div>
    <div className="repo-field-grid"><label className="repo-field">Base URL<input ref={baseUrlRef} aria-label="Jira base URL" value={value.baseUrl} onChange={(event) => update({ baseUrl: event.target.value })} placeholder="https://company.atlassian.net" /></label><label className="repo-field">Project Key<input aria-label="Jira project key" value={value.projectKey} onChange={(event) => update({ projectKey: event.target.value.toUpperCase() })} placeholder="DI" /></label></div>
    {value.deploymentType === 'cloud' && <label className="repo-field">Account Email<input aria-label="Jira account email" value={value.accountEmail ?? ''} onChange={(event) => update({ accountEmail: event.target.value })} /></label>}
    <label className="repo-field">Token Environment Variable<input aria-label="Jira token environment variable" value={value.tokenEnvVar} onChange={(event) => update({ tokenEnvVar: event.target.value })} /><small>Store the token in this environment variable before starting Kode Stream.</small></label>
    {workspaceId && <div className="jira-test-row"><button className="secondary" type="button" disabled={testing} onClick={() => void test()}>{testing ? 'Testing...' : 'Test Jira connection'}</button>{result && <span className={`jira-connection-status ${resultTone ?? 'success'}`} role="status"><span className={`jira-connection-status-dot ${resultTone ?? 'success'}`} aria-hidden="true" />{result}</span>}</div>}
  </>;
}
