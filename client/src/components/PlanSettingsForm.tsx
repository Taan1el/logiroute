import React from 'react';
import { SERVICE_RANGE, SPEED_RANGE, type PlanSettings } from '../../../shared/planner';
import { formatClock, parseClock } from '../../../shared/stops';
import type { WorkspaceData } from '../../../shared/workspace';
import { CommittedField } from './CommittedField';

interface PlanSettingsFormProps {
  data: WorkspaceData;
  onSettings: (patch: Partial<PlanSettings>) => void;
  onDepot: (stopId: string) => void;
}

function numberIn(text: string, min: number, max: number, unit: string): { value: number } | { error: string } {
  const value = Number(text);
  if (text.trim() === '' || !Number.isFinite(value) || value < min || value > max) return { error: `Enter ${unit} from ${min} to ${max}.` };
  return { value };
}

/** The numbers behind the plan: where every vehicle starts, how fast it drives, how long it stays and when it leaves. */
export const PlanSettingsForm: React.FC<PlanSettingsFormProps> = ({ data, onSettings, onDepot }) => {
  const { settings } = data;
  return (
    <div className="settings-form">
      <div className="field field-wide">
        <label htmlFor="depot-select">
          <span>Depot</span>
        </label>
        <select id="depot-select" value={data.depotId ?? ''} onChange={(event) => onDepot(event.target.value)}>
          {data.stops.map((stop, index) => (
            <option key={stop.id} value={stop.id}>
              {`${index + 1}. ${stop.name}`}
            </option>
          ))}
        </select>
      </div>
      <CommittedField
        label="Average speed (km/h)"
        type="number"
        min={SPEED_RANGE.min}
        max={SPEED_RANGE.max}
        step="any"
        value={String(settings.speedKmh)}
        onCommit={(text) => {
          const result = numberIn(text, SPEED_RANGE.min, SPEED_RANGE.max, 'a speed in km/h');
          if ('error' in result) return result.error;
          onSettings({ speedKmh: result.value });
          return null;
        }}
      />
      <CommittedField
        label="Time at each stop (min)"
        type="number"
        min={SERVICE_RANGE.min}
        max={SERVICE_RANGE.max}
        step="any"
        value={String(settings.serviceMinutes)}
        onCommit={(text) => {
          const result = numberIn(text, SERVICE_RANGE.min, SERVICE_RANGE.max, 'minutes');
          if ('error' in result) return result.error;
          onSettings({ serviceMinutes: result.value });
          return null;
        }}
      />
      <CommittedField
        label="Leave the depot at"
        type="time"
        value={formatClock(settings.startMinutes)}
        onCommit={(text) => {
          const minutes = parseClock(text);
          if (minutes === null) return 'Enter a time of day.';
          onSettings({ startMinutes: minutes });
          return null;
        }}
      />
      <span className="check-field">
        <input id="return-to-depot" type="checkbox" checked={settings.returnToDepot} onChange={(event) => onSettings({ returnToDepot: event.target.checked })} />
        <label htmlFor="return-to-depot">Return to the depot</label>
      </span>
    </div>
  );
};
