import { describe, expect, it } from 'vitest';
import { installView, type InstallCheck } from './install-view.js';

const base: InstallCheck = { hasRuntime: true, hasDesktop: true, canOpen: true };
const text = (check: InstallCheck) => {
  const view = installView(check);
  return view.kind === 'message' ? view.text : undefined;
};

describe('installView', () => {
  it('says the page needs Claude when there is no viewer', () => {
    expect(text({ ...base, hasRuntime: false, hasDesktop: false })).toMatch(/only works inside Claude/);
  });

  it('names sign-in and org settings when Claude offers no desktop API', () => {
    expect(text({ ...base, hasDesktop: false })).toMatch(/signed out.*off for your account or organization/);
  });

  it('points to the main window when this window cannot install', () => {
    expect(text({ ...base, state: 'unavailable' })).toMatch(/main window.*popped-out artifact window/s);
  });

  it('shows the check failure', () => {
    expect(text({ ...base, error: 'EPERM: nope' })).toMatch(/\(EPERM: nope\)/);
  });

  it('waits until the install state is known', () => {
    expect(installView(base)).toEqual({ kind: 'loading' });
  });

  it('offers the install button', () => {
    expect(installView({ ...base, state: 'available' })).toEqual({ kind: 'install' });
  });

  it('offers to open an installed app', () => {
    expect(installView({ ...base, state: 'installed' })).toEqual({ kind: 'open' });
  });

  it('says where to find an installed app when the page cannot open it', () => {
    expect(text({ ...base, state: 'installed', canOpen: false })).toMatch(/already installed.*Dock or Launchpad/);
  });
});
