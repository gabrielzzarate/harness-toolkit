import { describe, expect, it } from 'vitest';
import { triggerSyntax } from './trigger.js';

describe('triggerSyntax', () => {
  it('uses a slash for skills and commands', () => {
    expect(triggerSyntax({ type: 'skill', invocationName: 'grill-me' })).toBe('/grill-me');
    expect(triggerSyntax({ type: 'command', invocationName: 'plugin:deploy' })).toBe('/plugin:deploy');
  });

  it('uses an @-mention for agents', () => {
    expect(triggerSyntax({ type: 'agent', invocationName: 'reviewer' })).toBe('@agent-reviewer');
  });

  it('has no trigger for workflows', () => {
    expect(triggerSyntax({ type: 'workflow', invocationName: 'plan' })).toBeUndefined();
  });
});
