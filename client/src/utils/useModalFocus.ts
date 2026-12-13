import { useEffect, type KeyboardEvent, type RefObject } from 'react';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]';

/**
 * Focus handling for a modal dialog, the same as the new delivery dialog: focus
 * moves into the dialog, Tab and Shift+Tab stay inside it, Escape closes it,
 * and focus goes back to the control that opened it.
 */
export function useModalFocus(panel: RefObject<HTMLElement | null>, onClose: () => void, initial?: string): (event: KeyboardEvent) => void {
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const first = (initial && panel.current?.querySelector<HTMLElement>(initial)) || panel.current?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
    // The opener and first control are read once, when the dialog opens.
  }, []);

  return (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
}
