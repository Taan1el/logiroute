import React, { useId, useMemo, useRef, useState } from 'react';
import { MAX_IMPORT_BYTES, parseStopsCsv } from '../../../shared/stops';
import type { WorkspaceData } from '../../../shared/workspace';
import { pluralize } from '../utils/format';
import { useModalFocus } from '../utils/useModalFocus';

interface ImportStopsDialogProps {
  /** The saved workspace the import would replace, if there is one. */
  current: WorkspaceData | null;
  onClose: () => void;
  onImport: (parsed: ReturnType<typeof parseStopsCsv>, planRoutes: boolean) => Promise<void>;
}

const SHOWN_ISSUES = 10;

/**
 * Pick a CSV file or paste CSV text. The file is checked as soon as it is
 * chosen and the result says what will be imported and what it replaces
 * before anything is saved.
 */
export const ImportStopsDialog: React.FC<ImportStopsDialogProps> = ({ current, onClose, onImport }) => {
  const [text, setText] = useState('');
  const [source, setSource] = useState('the pasted text');
  const [pasted, setPasted] = useState('');
  const [readError, setReadError] = useState('');
  const [planRoutes, setPlanRoutes] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onKeyDown = useModalFocus(panel, onClose, 'input[type="file"]');

  const parsed = useMemo(() => (text === '' ? null : parseStopsCsv(text, source)), [text, source]);
  const replacing = current !== null && current.stops.length > 0;

  const chooseFile = async (file: File | undefined) => {
    setReadError('');
    setSaveError('');
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setText('');
      setReadError(`${file.name} is ${(file.size / 1048576).toFixed(1)} MB. Expected at most ${MAX_IMPORT_BYTES / 1048576} MB; split the file.`);
      return;
    }
    try {
      const content = await file.text();
      setPasted('');
      setSource(file.name);
      setText(content);
    } catch {
      setText('');
      setReadError(`${file.name} could not be read. Expected a text file in CSV format.`);
    }
  };

  const paste = (value: string) => {
    setReadError('');
    setSaveError('');
    setPasted(value);
    setSource('the pasted text');
    setText(value.length > MAX_IMPORT_BYTES ? '' : value);
    if (value.length > MAX_IMPORT_BYTES) setReadError(`The pasted text is longer than ${MAX_IMPORT_BYTES / 1048576} MB. Expected less; split it.`);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!parsed?.ok) return;
    setBusy(true);
    setSaveError('');
    try {
      await onImport(parsed, planRoutes);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'The stops could not be saved in this browser.');
      setBusy(false);
    }
  };

  const issues = parsed?.ok ? parsed.issues : [];
  // The first row is the depot, so the stops to deliver are one fewer.
  const stopCount = Math.max(0, (parsed?.stops.length ?? 0) - 1);
  const savedStops = Math.max(0, (current?.stops.length ?? 0) - 1);

  return (
    <div className="dialog-backdrop" onKeyDown={onKeyDown}>
      <div className="dialog dialog-wide" ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>Import stops</h2>
        <form onSubmit={(event) => void submit(event)}>
          <p className="fine import-format">
            One stop per line with a header row. Required columns: name, lat, lng. Optional: vehicle, window_start, window_end (HH:MM), service_minutes, address, notes. The first stop is the depot.
          </p>
          <label className="field">
            <span>CSV file</span>
            <input type="file" accept=".csv,text/csv,text/plain" onChange={(event) => void chooseFile(event.target.files?.[0])} />
          </label>
          <label className="field">
            <span>Or paste CSV</span>
            <textarea className="mono" rows={6} value={pasted} spellCheck={false} onChange={(event) => paste(event.target.value)} placeholder={'name,lat,lng\nDepot,59.4338,24.7453'} />
          </label>

          <div className="import-result" aria-live="polite">
            {readError && <p className="form-error">{readError}</p>}
            {parsed && !parsed.ok && <p className="form-error">{parsed.fatal}</p>}
            {parsed?.ok && (
              <>
                <p>
                  {`${parsed.source === 'the pasted text' ? 'The pasted text' : parsed.source} has ${pluralize(stopCount, 'valid stop')}`}
                  {parsed.vehicles.length > 0 ? ` for ${pluralize(parsed.vehicles.length, 'vehicle')}` : ''}
                  {` and a depot, ${parsed.stops[0].name}.`}
                </p>
                {parsed.ignoredColumns.length > 0 && <p className="fine">{`Ignored columns: ${parsed.ignoredColumns.join(', ')}.`}</p>}
                {issues.length > 0 && (
                  <div className="import-issues">
                    <p className="form-error">{`${pluralize(parsed.skippedRows, 'row')} will be skipped:`}</p>
                    <ul>
                      {issues.slice(0, SHOWN_ISSUES).map((issue, index) => (
                        <li key={`${issue.line}-${issue.field}-${index}`}>{issue.text}</li>
                      ))}
                    </ul>
                    {issues.length > SHOWN_ISSUES && <p className="fine">{`and ${issues.length - SHOWN_ISSUES} more problems`}</p>}
                  </div>
                )}
                <p>
                  {replacing
                    ? `Importing replaces your ${pluralize(savedStops, 'stop')} and ${pluralize(current.vehicles.length, 'vehicle')} saved in this browser. Your speed, service time and start time are kept.`
                    : 'Importing creates your workspace from these stops.'}
                </p>
              </>
            )}
            {saveError && <p className="form-error">{saveError}</p>}
          </div>

          <span className="check-field">
            <input id="plan-after-import" type="checkbox" checked={planRoutes} onChange={(event) => setPlanRoutes(event.target.checked)} />
            <label htmlFor="plan-after-import">Plan routes after importing</label>
          </span>
          <div className="dialog-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={!parsed?.ok || busy}>
              {parsed?.ok ? (replacing ? `Replace with ${pluralize(stopCount, 'stop')}` : `Import ${pluralize(stopCount, 'stop')}`) : 'Import stops'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
