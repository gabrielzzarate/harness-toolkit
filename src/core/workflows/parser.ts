import { stringify } from 'yaml';
import { parseFrontmatter, stringField } from '../catalog/frontmatter.js';
import type { WorkflowStep } from '../catalog/types.js';

/**
 * The Workflow Parser's file format (#14): a markdown file with YAML
 * frontmatter.
 *
 *     ---
 *     title: Plan to issues
 *     description: Turn a rough idea into a PRD and grabbable issues.
 *     steps:
 *       - use: /grill-me
 *         notes: Stress-test the idea first.
 *       - use: /to-prd
 *       - "@agent-reviewer"
 *     ---
 *     When and why to use this workflow…
 *
 * A step is `{ use, notes? }`, or just the reference as a string. The body
 * is the when/why prose. Pure (no file access), so the browser can parse
 * and serialize too. Never throws: problems become warnings.
 */

export type { WorkflowStep };

/** A workflow's content, independent of where it's stored. */
export interface Workflow {
  title: string;
  /** One line. Empty when the file has none. */
  description: string;
  /** In order. */
  steps: WorkflowStep[];
  /** The when/why prose: markdown, without leading blank lines or trailing whitespace. */
  body: string;
}

export interface ParsedWorkflow {
  workflow: Workflow;
  /** The raw frontmatter, or `{}` when it was missing or malformed. */
  frontmatter: Record<string, unknown>;
  /** Problems found while parsing. Empty when the file was clean. */
  warnings: string[];
}

/** The workflow's name, from its file name: `plan-to-issues.md` → `plan-to-issues`. */
export function workflowName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  return base.replace(/\.md$/i, '');
}

/**
 * Parses a workflow file. A missing title falls back to the file name; a
 * malformed step is skipped with a warning; the rest still parses.
 */
export function parseWorkflow(markdown: string, { fileName }: { fileName: string }): ParsedWorkflow {
  const parsed = parseFrontmatter(markdown);
  const { frontmatter } = parsed;
  const warnings = [...parsed.warnings];

  const title = stringField(frontmatter, 'title');
  if (!title) {
    warnings.push(
      frontmatter.title === undefined
        ? 'No title; using the file name'
        : 'The title is not text; using the file name',
    );
  }
  const description = stringField(frontmatter, 'description');
  if (frontmatter.description !== undefined && description === undefined && frontmatter.description !== '') {
    warnings.push('The description is not text; ignored');
  }

  return {
    workflow: {
      title: title ?? workflowName(fileName),
      description: description ?? '',
      steps: parseSteps(frontmatter.steps, warnings),
      body: normalizeBody(parsed.body),
    },
    frontmatter,
    warnings,
  };
}

function parseSteps(raw: unknown, warnings: string[]): WorkflowStep[] {
  if (raw === undefined || raw === null) {
    warnings.push('No steps listed');
    return [];
  }
  if (!Array.isArray(raw)) {
    warnings.push('"steps" should be a list of steps; ignored');
    return [];
  }

  const steps: WorkflowStep[] = [];
  raw.forEach((entry: unknown, index) => {
    const label = `Step ${index + 1}`;
    if (typeof entry === 'string') {
      const use = entry.trim();
      if (use) steps.push({ use });
      else warnings.push(`${label} is empty; skipped`);
      return;
    }
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      warnings.push(`${label} should be a reference or a { use, notes } entry; skipped`);
      return;
    }
    const record = entry as Record<string, unknown>;
    const use = stringField(record, 'use');
    if (!use) {
      warnings.push(`${label} has no "use" reference; skipped`);
      return;
    }
    const step: WorkflowStep = { use };
    const notes = stringField(record, 'notes');
    if (notes) step.notes = notes;
    else if (record.notes !== undefined && record.notes !== null && record.notes !== '') {
      warnings.push(`${label}'s notes are not text; ignored`);
    }
    steps.push(step);
  });

  if (steps.length === 0 && raw.length === 0) warnings.push('No steps listed');
  return steps;
}

function normalizeBody(body: string): string {
  return body.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd();
}

/**
 * The workflow as a markdown file in the same format, for exporting a
 * personal workflow to propose to the team (#15). `parseWorkflow` of the
 * result gives back the same workflow (with notes and prose trimmed).
 */
export function serializeWorkflow(workflow: Workflow): string {
  const data: Record<string, unknown> = { title: workflow.title };
  if (workflow.description.trim()) data.description = workflow.description.trim();
  data.steps = workflow.steps.map((step) => {
    const notes = step.notes?.trim();
    return notes ? { use: step.use.trim(), notes } : { use: step.use.trim() };
  });
  const yaml = stringify(data, { lineWidth: 0 });
  const body = normalizeBody(workflow.body);
  return `---\n${yaml}---\n${body ? `\n${body}\n` : ''}`;
}
