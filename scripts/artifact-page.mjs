// Turns the single-file build (dist/artifact/index.html) into what the Claude
// artifact publisher expects: page content only, since the publisher wraps it
// in its own doctype, <head> and <body>. Writes dist/artifact/harness-toolkit.html.
import { readFile, writeFile } from 'node:fs/promises';

const input = new URL('../dist/artifact/index.html', import.meta.url);
const output = new URL('../dist/artifact/harness-toolkit.html', import.meta.url);
const html = await readFile(input, 'utf8');

const head = /<head>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? '';
const body = /<body>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? '';
// The publisher sets charset and viewport itself.
const kept = head.replace(/<meta charset[^>]*>\s*/i, '').replace(/<meta name="viewport"[^>]*>\s*/i, '');

// Scripts and styles stay in the order Vite wrote them; the module script
// runs after the document parses, so it may sit in the head part.
// Libraries use a literal U+FFFD inside JS strings; the publisher refuses that
// character as a sign of lost text, so write it as an escape (valid in every
// string, template and regex the bundle has it in).
const page = `${kept.trim()}\n${body.trim()}\n`.replaceAll('\uFFFD', '\\uFFFD');
await writeFile(output, page);
const kb = Math.round(Buffer.byteLength(await readFile(output)) / 1024);
console.log(`Wrote dist/artifact/harness-toolkit.html (${kb} KB)`);
