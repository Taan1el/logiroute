import React from 'react';
import { chooseWorkspaceMode, dismissNotice } from '../local/stopWorkspace';
import { useWorkspaceState } from '../local/useWorkspaceState';

/**
 * Data source switch and the one line that says where the data lives and what
 * the tool is. Shown in the Pages build, where both sources are available.
 */
export const WorkspaceBar: React.FC = () => {
  const state = useWorkspaceState();
  const inWorkspace = state.mode === 'workspace';
  return (
    <div className="workspace-bar">
      <fieldset className="segmented">
        <legend className="sr-only">Data source</legend>
        <button type="button" className={!inWorkspace ? 'seg seg-on' : 'seg'} aria-pressed={!inWorkspace} onClick={() => void chooseWorkspaceMode('sample')}>
          Sample data
        </button>
        <button type="button" className={inWorkspace ? 'seg seg-on' : 'seg'} aria-pressed={inWorkspace} onClick={() => void chooseWorkspaceMode('workspace')}>
          Your workspace
        </button>
      </fieldset>
      <p className="workspace-note">
        {inWorkspace
          ? 'Your stops stay in this browser. LogiRoute plans routes from your stop list; it does not track vehicles.'
          : 'Sample vehicles and pings are simulated. In your workspace, LogiRoute plans routes from your stop list; it does not track vehicles.'}
      </p>
      {inWorkspace && (
        <a className="workspace-link" href="https://github.com/Taan1el/logiroute" target="_blank" rel="noreferrer">
          Source on GitHub
        </a>
      )}
      {state.notice && (
        <p className="workspace-notice" role="status">
          <span>{state.notice}</span>
          <button type="button" className="link-btn" onClick={dismissNotice}>
            Dismiss
          </button>
        </p>
      )}
    </div>
  );
};
