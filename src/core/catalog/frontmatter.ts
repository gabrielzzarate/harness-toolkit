import { parse as parseYaml } from 'yaml';

export interface ParsedMarkdown {
  frontmatter: Record<string, unknown>;
  body: string;
  warnings: string[];
}

const FENCE = /^---[ \t]*\r?$/;

/**
 * Splits a markdown file into YAML frontmatter and body. Never throws: missing
 * or malformed frontmatter yields `{}` plus a warning, so one bad file can't
 * break a scan.
 */
export function parseFrontmatter(source: string): ParsedMarkdown {
  const text = source.replace(/^﻿/, '');
  const lines = text.split('\n');

  if (!FENCE.test(lines[0] ?? '')) {
    return { frontmatter: {}, body: text, warnings: ['Missing frontmatter'] };
  }

  const close = lines.findIndex((line, i) => i > 0 && FENCE.test(line));
  if (close === -1) {
    return {
      frontmatter: {},
      body: text,
      warnings: ['Malformed frontmatter: no closing --- fence'],
    };
  }

  const yamlText = lines.slice(1, close).join('\n');
  const body = lines.slice(close + 1).join('\n').replace(/^\s*\n/, '');

  let data: unknown;
  try {
    data = parseYaml(yamlText);
  } catch (err) {
    const reason = err instanceof Error ? err.message.split('\n')[0] : String(err);
    return { frontmatter: {}, body, warnings: [`Malformed frontmatter: ${reason}`] };
  }

  if (data == null) return { frontmatter: {}, body, warnings: [] };
  if (typeof data !== 'object' || Array.isArray(data)) {
    return {
      frontmatter: {},
      body,
      warnings: ['Malformed frontmatter: expected key/value pairs'],
    };
  }
  return { frontmatter: data as Record<string, unknown>, body, warnings: [] };
}

/** Reads a frontmatter field as a non-empty trimmed string, if it is one. */
export function stringField(
  frontmatter: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = frontmatter[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}
