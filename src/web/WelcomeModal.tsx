import { useEffect, useRef, useState } from 'react';
import { fetchSettings, markWelcomeSeen } from './api.js';
import { IS_MAC } from './CommandPalette.js';

/**
 * The welcome modal: what harness-toolkit does for you, in four lines. It
 * opens on its own until it has been closed once (`welcomeSeen` in the state
 * file, so the CLI and the Mac app share it), and from the header's "?"
 * button any time after.
 *
 * `onSettled` fires once we know the modal won't open on its own, or once
 * it's closed, so the team marketplace picker waits its turn instead of
 * stacking on top of it.
 */
export function useWelcome(): { open: boolean; settled: boolean; show: () => void; close: () => void } {
  const [open, setOpen] = useState(false);
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchSettings(controller.signal)
      .then((settings) => (settings.welcomeSeen ? setSettled(true) : setOpen(true)))
      .catch(() => {
        // Without settings, don't block the rest of first run on the welcome.
        if (!controller.signal.aborted) setSettled(true);
      });
    return () => controller.abort();
  }, []);

  return {
    open,
    settled,
    show: () => setOpen(true),
    close: () => {
      setOpen(false);
      setSettled(true);
      // Best effort: if it fails, the welcome shows again next time, which is harmless.
      markWelcomeSeen().catch(() => {});
    },
  };
}

export function WelcomeButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="welcome-button" onClick={onClick} aria-label="About harness-toolkit" title="About harness-toolkit">
      ?
    </button>
  );
}

export function WelcomeModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog ref={dialog} className="welcome" aria-labelledby="welcome-title" onClose={onClose}>
      <form method="dialog">
        <h2 id="welcome-title">Welcome to harness-toolkit</h2>
        <p className="welcome-lede">
          You've collected skills, commands, agents and plugins in Claude Code. This puts all of them in one place, so
          you can find the right one and use it.
        </p>
        <ul className="welcome-points">
          <li>
            <strong>Find anything.</strong> Search everything you have installed, or press{' '}
            <kbd>{IS_MAC ? '⌘K' : 'Ctrl K'}</kbd> from anywhere.
          </li>
          <li>
            <strong>Keep your go-tos close.</strong> Star items to pin them to your dashboard, with the trigger ready to
            copy.
          </li>
          <li>
            <strong>See what you actually use.</strong> Usage stats come from your prompt history and never leave your
            machine.
          </li>
          <li>
            <strong>Chain them together.</strong> Save workflows that string skills and agents into a repeatable recipe.
          </li>
        </ul>
        <div className="welcome-actions">
          <button type="submit" className="primary-button" autoFocus>
            Get started
          </button>
        </div>
      </form>
    </dialog>
  );
}
