export type InstallState = 'available' | 'installed' | 'unavailable';

export interface InstallCheck {
  /** `window.claude` exists: the page is running inside a Claude viewer. */
  hasRuntime: boolean;
  /** `claude.use('desktop')` resolved an object. */
  hasDesktop: boolean;
  /** What `desktop.install.state()` answered, if it did. */
  state?: InstallState;
  /** `desktop.install.state()` rejected with this message. */
  error?: string;
  /** This Claude desktop app can open an installed artifact from the page. */
  canOpen: boolean;
}

export type InstallView =
  | { kind: 'loading' }
  | { kind: 'install' }
  | { kind: 'open' }
  | { kind: 'message'; text: string };

/** What the install screen shows, given what the Claude viewer reported. */
export function installView(check: InstallCheck): InstallView {
  if (!check.hasRuntime) {
    return { kind: 'message', text: 'This page only works inside Claude. Open it from the Claude desktop app on a Mac.' };
  }
  if (!check.hasDesktop) {
    return {
      kind: 'message',
      text:
        "Claude isn't offering desktop apps here. You may be signed out, desktop apps may be off for your account or " +
        'organization, or this page is open on its own instead of inside Claude. Open this artifact in the Claude ' +
        'desktop app on a Mac, signed in to your work account.',
    };
  }
  if (check.error !== undefined) {
    return {
      kind: 'message',
      text: `Claude couldn't say whether this can be installed (${check.error}). Reload the page to try again.`,
    };
  }
  switch (check.state) {
    case undefined:
      return { kind: 'loading' };
    case 'available':
      return { kind: 'install' };
    case 'installed':
      return check.canOpen
        ? { kind: 'open' }
        : { kind: 'message', text: 'Harness Toolkit is already installed on this Mac. Open it from your Dock or Launchpad.' };
    case 'unavailable':
      return {
        kind: 'message',
        text:
          "Installing isn't offered in this window. Open this artifact in the Claude desktop app's main window: " +
          "beside a chat, in the Code tab or on the artifact's full page. A web browser, a popped-out artifact " +
          "window and the mobile app can't install it.",
      };
  }
}
