import React, { useId, useRef } from 'react';
import { useModalFocus } from '../utils/useModalFocus';

interface ConfirmDialogProps {
  title: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  busy?: boolean;
  children: React.ReactNode;
}

/** A question with two answers. Focus starts on Cancel, so Enter never confirms by accident. */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({ title, confirmLabel, onConfirm, onClose, busy, children }) => {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onKeyDown = useModalFocus(panel, onClose, '[data-cancel]');
  return (
    <div className="dialog-backdrop" onKeyDown={onKeyDown}>
      <div className="dialog" ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>{title}</h2>
        <div className="dialog-body">{children}</div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" data-cancel onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
