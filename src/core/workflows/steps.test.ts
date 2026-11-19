import { describe, expect, it } from 'vitest';
import type { WorkflowStep } from '../catalog/types.js';
import { addStep, moveStep, removeStep, stepReference, updateStep } from './steps.js';

const STEPS: WorkflowStep[] = [{ use: '/a', notes: 'first' }, { use: '/b' }, { use: '/c' }];
const uses = (steps: WorkflowStep[]) => steps.map((step) => step.use);

describe('stepReference', () => {
  it('uses trigger syntax, or the ID for items without one', () => {
    expect(stepReference({ id: 'skill:user/grill-me', type: 'skill', invocationName: 'grill-me' })).toBe('/grill-me');
    expect(stepReference({ id: 'command:plugin/p:deploy', type: 'command', invocationName: 'p:deploy' })).toBe(
      '/p:deploy',
    );
    expect(stepReference({ id: 'agent:user/reviewer', type: 'agent', invocationName: 'reviewer' })).toBe(
      '@agent-reviewer',
    );
    expect(stepReference({ id: 'workflow:team/plan', type: 'workflow', invocationName: 'plan' })).toBe(
      'workflow:team/plan',
    );
  });
});

describe('addStep', () => {
  it('appends by default and inserts at a clamped position', () => {
    expect(uses(addStep(STEPS, { use: '/d' }))).toEqual(['/a', '/b', '/c', '/d']);
    expect(uses(addStep(STEPS, { use: '/d' }, 0))).toEqual(['/d', '/a', '/b', '/c']);
    expect(uses(addStep(STEPS, { use: '/d' }, 1))).toEqual(['/a', '/d', '/b', '/c']);
    expect(uses(addStep(STEPS, { use: '/d' }, 99))).toEqual(['/a', '/b', '/c', '/d']);
    expect(uses(addStep(STEPS, { use: '/d' }, -5))).toEqual(['/d', '/a', '/b', '/c']);
    expect(uses(addStep([], { use: '/d' }))).toEqual(['/d']);
  });
});

describe('removeStep', () => {
  it('removes one step; an index outside the list changes nothing', () => {
    expect(removeStep(STEPS, 0)).toEqual([{ use: '/b' }, { use: '/c' }]);
    expect(uses(removeStep(STEPS, 2))).toEqual(['/a', '/b']);
    expect(removeStep(STEPS, 3)).toEqual(STEPS);
    expect(removeStep(STEPS, -1)).toEqual(STEPS);
  });
});

describe('moveStep', () => {
  it('moves a step so it ends up at the target index, keeping its notes', () => {
    expect(moveStep(STEPS, 0, 2)).toEqual([{ use: '/b' }, { use: '/c' }, { use: '/a', notes: 'first' }]);
    expect(uses(moveStep(STEPS, 2, 0))).toEqual(['/c', '/a', '/b']);
    expect(uses(moveStep(STEPS, 1, 1))).toEqual(['/a', '/b', '/c']);
  });

  it('clamps the target and ignores an unknown source', () => {
    expect(uses(moveStep(STEPS, 0, 99))).toEqual(['/b', '/c', '/a']);
    expect(uses(moveStep(STEPS, 2, -3))).toEqual(['/c', '/a', '/b']);
    expect(moveStep(STEPS, 5, 0)).toEqual(STEPS);
  });
});

describe('updateStep', () => {
  it('edits notes and the reference, and drops blank notes', () => {
    expect(updateStep(STEPS, 1, { notes: 'Pass **--draft**.' })[1]).toEqual({ use: '/b', notes: 'Pass **--draft**.' });
    expect(updateStep(STEPS, 0, { notes: '  ' })[0]).toEqual({ use: '/a' });
    expect(updateStep(STEPS, 2, { use: '/c 15' })[2]).toEqual({ use: '/c 15' });
    expect(updateStep(STEPS, 0, { use: '/z' })[0]).toEqual({ use: '/z', notes: 'first' });
    expect(updateStep(STEPS, 3, { use: '/z' })).toEqual(STEPS);
  });

  it('keeps extra fields the editor carries and never mutates its input', () => {
    const keyed = [{ use: '/a', key: 'k1' }];
    const next = updateStep(keyed, 0, { notes: 'n' });
    expect(next).toEqual([{ use: '/a', key: 'k1', notes: 'n' }]);
    expect(keyed).toEqual([{ use: '/a', key: 'k1' }]);
  });
});
