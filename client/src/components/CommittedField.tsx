import React, { useEffect, useId, useRef, useState } from 'react';

interface CommittedFieldProps {
  label: string;
  value: string;
  type?: 'text' | 'number' | 'time';
  min?: number;
  max?: number;
  step?: number | 'any';
  /** Short help shown under the field. */
  hint?: string;
  maxLength?: number;
  /** Receives what was typed. Returns an error message to show, or null after it accepted the value. */
  onCommit: (text: string) => string | null;
}

/**
 * A field that saves each valid value as it is typed. A value that is not
 * accepted shows its error and is not saved; leaving the field puts the last
 * saved value back.
 */
export const CommittedField: React.FC<CommittedFieldProps> = ({ label, value, type = 'text', min, max, step, hint, maxLength, onCommit }) => {
  const [text, setText] = useState(value);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    if (document.activeElement !== input.current) setText(value);
  }, [value]);

  return (
    <div className="field">
      <label htmlFor={id}>
        <span>{label}</span>
      </label>
      <input
        id={id}
        ref={input}
        type={type}
        value={text}
        min={min}
        max={max}
        step={step}
        maxLength={maxLength}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        onChange={(event) => {
          setText(event.target.value);
          setError(onCommit(event.target.value) ?? '');
        }}
        onBlur={() => {
          if (error) {
            setText(value);
            setError('');
          }
        }}
      />
      {error ? (
        <span id={`${id}-error`} className="form-error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span id={`${id}-hint`} className="fine field-hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
};
