import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Expand only Stage 0 parts; existing owning-fragment readers handle other includes.
export function expandPaParts(text, read) {
  return text.replace(/^[\t ]*#include "(persistent_agent_part_[A-Za-z0-9_]+\.inc)"[\t ]*(?:\r?\n|$)/gm,
    (_, name) => read(name));
}

export function readPaSource(source) {
  const path = source instanceof URL ? fileURLToPath(source) : source;
  return expandPaParts(readFileSync(path, 'utf8'),
    name => readFileSync(join(dirname(path), name), 'utf8'));
}
