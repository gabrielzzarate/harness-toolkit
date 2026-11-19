import { describe, expect, it } from 'vitest';
import { createWorkflow, emptyState, type WorkflowInput } from '../state/operations.js';
import { parseWorkflow, serializeWorkflow, workflowName, type Workflow } from './parser.js';

const PLAN = `---
title: Plan to issues
description: Turn a rough idea into a PRD and grabbable issues.
steps:
  - use: /grill-me
    notes: Stress-test the idea first.
  - use: /to-prd
  - "@agent-reviewer"
---

Use this when an idea is still fuzzy.

It ends with issues on the tracker.
`;

describe('parseWorkflow', () => {
  it('reads the title, description, ordered steps, and when/why prose', () => {
    const { workflow, warnings, frontmatter } = parseWorkflow(PLAN, { fileName: 'plan-to-issues.md' });
    expect(warnings).toEqual([]);
    expect(workflow).toEqual({
      title: 'Plan to issues',
      description: 'Turn a rough idea into a PRD and grabbable issues.',
      steps: [
        { use: '/grill-me', notes: 'Stress-test the idea first.' },
        { use: '/to-prd' },
        { use: '@agent-reviewer' },
      ],
      body: 'Use this when an idea is still fuzzy.\n\nIt ends with issues on the tracker.',
    });
    expect(frontmatter.title).toBe('Plan to issues');
  });

  it('trims multi-line notes and keeps their line breaks', () => {
    const { workflow } = parseWorkflow(
      '---\ntitle: T\nsteps:\n  - use: /a\n    notes: |\n      one\n      two\n---\n',
      { fileName: 't.md' },
    );
    expect(workflow.steps).toEqual([{ use: '/a', notes: 'one\ntwo' }]);
    expect(workflow.body).toBe('');
  });

  it('falls back to the file name for a missing title', () => {
    const { workflow, warnings } = parseWorkflow('---\nsteps: [/a]\n---\n', { fileName: 'plan-to-issues.md' });
    expect(workflow.title).toBe('plan-to-issues');
    expect(workflow.description).toBe('');
    expect(warnings).toEqual(['No title; using the file name']);
  });

  it('never throws on malformed frontmatter, keeping the body', () => {
    const { workflow, warnings } = parseWorkflow('---\ntitle: [unclosed\n---\nStill here.\n', { fileName: 'x.md' });
    expect(workflow).toEqual({ title: 'x', description: '', steps: [], body: 'Still here.' });
    expect(warnings[0]).toMatch(/^Malformed frontmatter/);
    expect(warnings).toContain('No steps listed');
  });

  it('treats a file without frontmatter as all prose', () => {
    const { workflow, warnings } = parseWorkflow('Just some notes.\n', { fileName: 'notes.md' });
    expect(workflow).toMatchObject({ title: 'notes', steps: [], body: 'Just some notes.' });
    expect(warnings).toEqual(['Missing frontmatter', 'No title; using the file name', 'No steps listed']);
  });

  it('warns when steps is not a list', () => {
    const { workflow, warnings } = parseWorkflow('---\ntitle: T\nsteps: /a\n---\n', { fileName: 't.md' });
    expect(workflow.steps).toEqual([]);
    expect(warnings).toEqual(['"steps" should be a list of steps; ignored']);
  });

  it('warns about an empty steps list', () => {
    expect(parseWorkflow('---\ntitle: T\nsteps: []\n---\n', { fileName: 't.md' }).warnings).toEqual([
      'No steps listed',
    ]);
  });

  it('skips malformed steps with a warning and keeps the rest in order', () => {
    const markdown = [
      '---',
      'title: T',
      'description: 42',
      'steps:',
      '  - use: /a',
      '  - notes: no reference',
      '  - 7',
      '  - ""',
      '  - use: /b',
      '    notes: [not, text]',
      '  - [nested]',
      '  - use: "  /c  "',
      '---',
    ].join('\n');
    const { workflow, warnings } = parseWorkflow(markdown, { fileName: 't.md' });
    expect(workflow.steps).toEqual([{ use: '/a' }, { use: '/b' }, { use: '/c' }]);
    expect(warnings).toEqual([
      'The description is not text; ignored',
      'Step 2 has no "use" reference; skipped',
      'Step 3 should be a reference or a { use, notes } entry; skipped',
      'Step 4 is empty; skipped',
      "Step 5's notes are not text; ignored",
      'Step 6 should be a reference or a { use, notes } entry; skipped',
    ]);
  });

  it('names a workflow after its file', () => {
    expect(workflowName('plan-to-issues.md')).toBe('plan-to-issues');
    expect(workflowName('/team/workflows/Ship.MD')).toBe('Ship');
  });
});

describe('serializeWorkflow', () => {
  const workflow: Workflow = {
    title: 'Plan: then ship',
    description: 'Idea → PRD → issues',
    steps: [
      { use: '/grill-me', notes: 'First, stress-test it.\nThen keep going: no shortcuts.' },
      { use: '@agent-reviewer' },
      { use: 'skill:plugin/mattpocock-skills:to-prd', notes: '#1 priority' },
      { use: '/to-issues --label ready' },
    ],
    body: '## When\n\nUse it when the idea is fuzzy.\n\n- one\n- two',
  };

  it('round-trips through parseWorkflow', () => {
    const markdown = serializeWorkflow(workflow);
    const parsed = parseWorkflow(markdown, { fileName: 'plan.md' });
    expect(parsed.warnings).toEqual([]);
    expect(parsed.workflow).toEqual(workflow);
    expect(serializeWorkflow(parsed.workflow)).toBe(markdown);
  });

  it('writes the documented format', () => {
    expect(
      serializeWorkflow({
        title: 'Plan to issues',
        description: '',
        steps: [{ use: '/grill-me', notes: 'Stress-test the idea first.' }, { use: '/to-prd' }],
        body: '\n\nWhen and why.\n\n',
      }),
    ).toBe(
      [
        '---',
        'title: Plan to issues',
        'steps:',
        '  - use: /grill-me',
        '    notes: Stress-test the idea first.',
        '  - use: /to-prd',
        '---',
        '',
        'When and why.',
        '',
      ].join('\n'),
    );
  });

  it('round-trips a workflow with no steps or prose', () => {
    const empty: Workflow = { title: 'Empty', description: '', steps: [], body: '' };
    const parsed = parseWorkflow(serializeWorkflow(empty), { fileName: 'empty.md' });
    expect(parsed.workflow).toEqual(empty);
    expect(parsed.warnings).toEqual(['No steps listed']);
  });
});

describe('exporting a personal workflow (#15)', () => {
  /** What the State Store keeps for `input`, and its export. */
  function stored(input: WorkflowInput): { name: string; workflow: Workflow; markdown: string } {
    const state = createWorkflow(emptyState(), input, { now: new Date('2026-11-18T00:00:00.000Z') });
    const [name, saved] = Object.entries(state.workflows!)[0]!;
    // The export serializes the stored entry as is, timestamps and all.
    return { name, workflow: saved, markdown: serializeWorkflow(saved) };
  }

  const cases: [string, WorkflowInput][] = [
    [
      'markdown in notes and prose',
      {
        title: 'Plan to issues',
        description: 'Idea → PRD → issues',
        steps: [
          {
            use: '/grill-me',
            notes:
              '## First\n\n- stress-test it\n- **keep going**: no shortcuts\n\n```sh\necho "hi" # not a comment\n```',
          },
          { use: '/to-prd', notes: '1. Write it\n2. > quote it\n\n| a | b |\n| - | - |\n| 1 | 2 |' },
        ],
        body: '# When\n\nUse it when the idea is fuzzy.\n\n---\n\nA horizontal rule above, and a line ending in a colon:\n\n    indented code',
      },
    ],
    [
      'YAML-special characters and quotes',
      {
        title: '"Quoted": it\'s #1 — yes',
        description: 'null: true, {not: a map}, [not, a list] & *not-an-alias* % ! | >',
        steps: [
          { use: '/to-issues --label "ready" --title \'x: y\'', notes: 'it\'s "fine" `really`' },
          {
            use: '/deploy',
            notes: '- starts like a list\n? starts like a key\n: starts with a colon\n@mention\n# heading',
          },
          { use: '/ship', notes: 'yes' },
          { use: '/review', notes: '123' },
        ],
        body: 'true',
      },
    ],
    [
      'agent references',
      {
        title: 'Review loop',
        steps: [
          { use: '@agent-reviewer', notes: 'Ask @agent-reviewer to look.' },
          { use: '@"code reviewer (agent)"' },
          { use: 'agent:plugin/pr-review-toolkit:code-reviewer' },
          { use: 'workflow:team/plan-to-ship', notes: 'Then the team recipe.' },
        ],
      },
    ],
    [
      'multi-line prose, tabs, unicode, and trailing spaces inside lines',
      {
        title: 'Ünïcödé 🚀',
        description: '',
        steps: [{ use: '/grill-me', notes: 'line one  \nline two\twith a tab\n\n\nafter blank lines' }],
        body: '  Starts indented.\n\nSecond paragraph,\nwrapped.\n\n\n\nAfter several blank lines.   \nEnd.',
      },
    ],
  ];

  for (const [label, input] of cases) {
    it(`round-trips ${label}`, () => {
      const { name, workflow, markdown } = stored(input);
      const parsed = parseWorkflow(markdown, { fileName: `${name}.md` });
      expect(parsed.warnings).toEqual([]);
      expect(parsed.workflow).toEqual({
        title: workflow.title,
        description: workflow.description,
        steps: workflow.steps,
        body: workflow.body,
      });
      // Exporting what the team file parses to gives the same file again.
      expect(serializeWorkflow(parsed.workflow)).toBe(markdown);
    });
  }

  it('writes only the team format fields', () => {
    const { markdown } = stored(cases[0]![1]);
    expect(markdown).toMatch(/^---\ntitle: Plan to issues\ndescription: /);
    expect(markdown).not.toMatch(/createdAt|updatedAt/);
  });
});
