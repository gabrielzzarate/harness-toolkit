import { describe, expect, it } from 'vitest';
import { setupView } from './setup-view.js';

const base = { hasRuntime: true, hasMcp: true };

describe('setupView', () => {
  it('needs a Claude viewer', () => {
    expect(setupView({ hasRuntime: false, hasMcp: false })).toMatchObject({ canRetry: false, text: /only works inside Claude/ });
  });

  it('names the desktop app and the owner account when local servers are not offered', () => {
    expect(setupView({ ...base, hasMcp: false }).text).toMatch(/desktop app on a Mac.*owns this artifact/);
  });

  it('shows the setup steps when the server is not registered', () => {
    expect(setupView({ ...base, code: 'server_not_connected' })).toEqual({
      text: expect.stringMatching(/isn't running/),
      showSteps: true,
      canRetry: true,
    });
  });

  it('points to Permissions when access is off for the page', () => {
    expect(setupView({ ...base, code: 'not_in_manifest' }).text).toMatch(/Permissions/);
  });

  it('offers to ask again after a decline', () => {
    expect(setupView({ ...base, code: 'cancelled' })).toMatchObject({ canRetry: true, text: /asked/ });
  });

  it('does not retry an org block', () => {
    expect(setupView({ ...base, code: 'blocked_by_policy' })).toMatchObject({ canRetry: false, text: /organization/ });
  });

  it('shows any other code with its message', () => {
    expect(setupView({ ...base, code: 'upstream_error', message: 'boom' }).text).toBe(
      "Couldn't reach the local server (upstream_error: boom).",
    );
  });
});
