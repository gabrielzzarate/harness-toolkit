export interface SetupCheck {
  /** `window.claude` exists: the page is running inside a Claude viewer. */
  hasRuntime: boolean;
  /** `claude.use('mcp')` resolved an object. */
  hasMcp: boolean;
  /** The first call to the local server rejected with this code. */
  code?: string;
  message?: string;
}

export interface SetupView {
  text: string;
  /** Show the one-time steps that register the local server. */
  showSteps: boolean;
  /** Offer to try the local server again. */
  canRetry: boolean;
}

/** What the setup screen says when the page can't reach its local server. */
export function setupView({ hasRuntime, hasMcp, code, message }: SetupCheck): SetupView {
  if (!hasRuntime) {
    return {
      text: 'This page only works inside Claude. Open it in the Claude desktop app on a Mac.',
      showSteps: false,
      canRetry: false,
    };
  }
  if (!hasMcp) {
    return {
      text:
        "Claude isn't letting this page call local servers here. Open it in the Claude desktop app on a Mac, " +
        'signed in to the account that owns this artifact.',
      showSteps: false,
      canRetry: true,
    };
  }
  switch (code) {
    case 'server_not_connected':
      return { text: "Harness Toolkit's local server isn't running. Set it up once on this Mac:", showSteps: true, canRetry: true };
    case 'not_in_manifest':
      return {
        text:
          'Access to the local server is turned off for this page. Turn it on in Permissions (in the Harness Toolkit ' +
          'menu, or the artifact menu), then check again.',
        showSteps: false,
        canRetry: true,
      };
    case 'cancelled':
    case 'approval_required':
      return {
        text: "Claude asked before letting this page use its local server, and it wasn't allowed. Check again to be asked again.",
        showSteps: false,
        canRetry: true,
      };
    case 'blocked_by_policy':
      return { text: "Your organization doesn't allow this page to call local servers.", showSteps: false, canRetry: false };
    default:
      return {
        text: `Couldn't reach the local server (${code ? `${code}: ` : ''}${message ?? 'no answer'}).`,
        showSteps: false,
        canRetry: true,
      };
  }
}
