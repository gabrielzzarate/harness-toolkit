import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export interface ConfirmOptions {
  message: string;
  confirmLabel: string;
}

/**
 * An in-page stand-in for `window.confirm()`, which a Claude artifact cannot
 * show. Render the returned element; `confirm()` resolves true only when the
 * person presses the confirm button.
 */
export function useConfirm(): [(options: ConfirmOptions) => Promise<boolean>, ReactNode] {
  const [request, setRequest] = useState<ConfirmOptions & { resolve: (ok: boolean) => void }>();
  const pending = useRef(request);
  pending.current = request;

  useEffect(() => () => pending.current?.resolve(false), []);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        pending.current?.resolve(false);
        setRequest({ ...options, resolve });
      }),
    [],
  );

  const answer = useCallback((ok: boolean) => {
    pending.current?.resolve(ok);
    setRequest(undefined);
  }, []);

  const element = request ? (
    <ConfirmDialog message={request.message} confirmLabel={request.confirmLabel} onAnswer={answer} />
  ) : null;
  return [confirm, element];
}

function ConfirmDialog({
  message,
  confirmLabel,
  onAnswer,
}: ConfirmOptions & { onAnswer: (ok: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const messageId = useId();

  // A layout effect, so the cleanup closes the dialog while it's still in the
  // DOM: closing a removed dialog skips the browser's focus restore.
  useLayoutEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      dialog?.close();
      if (opener?.isConnected && document.activeElement !== opener) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="confirm-dialog"
      role="alertdialog"
      aria-describedby={messageId}
      onCancel={(event) => {
        event.preventDefault();
        onAnswer(false);
      }}
    >
      <p id={messageId}>{message}</p>
      <div className="confirm-dialog-actions">
        <button type="button" className="section-action" autoFocus onClick={() => onAnswer(false)}>
          Cancel
        </button>
        <button type="button" className="section-action danger confirm-dialog-confirm" onClick={() => onAnswer(true)}>
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
