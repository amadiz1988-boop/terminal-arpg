// G8L-211 I-41 PR A: the lifecycle files KRM pins in a Native candidate manifest.
// ro-stack.ps1 and runtime-guard.ps1 dot-source the item_db guard libraries since PR A, so those libraries are pinned (and required by the
// promotion contract) exactly like ro-stack.ps1 itself. One source file: itemdb-guard-deploy-files.json. No IO beyond reading it at import.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const doc = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./itemdb-guard-deploy-files.json', import.meta.url)), 'utf8'));
if (doc.schema !== 'itemdb-guard-deploy-files-v1') throw new Error('ITEMDB_GUARD_DEPLOY_FILES_SCHEMA');

export const LIFECYCLE_BASE_FILES = Object.freeze([...doc.lifecycle_pins.base]);
export const ITEMDB_GUARD_LIFECYCLE_LIBS = Object.freeze([...doc.lifecycle_pins.itemdb_guard_libs]);
// File names under ops/ro-stack, base files first (the original five keep their order and positions).
export const LIFECYCLE_FILE_NAMES = Object.freeze([...LIFECYCLE_BASE_FILES, ...ITEMDB_GUARD_LIFECYCLE_LIBS]);
export const LIFECYCLE_FILE_PATHS = Object.freeze(LIFECYCLE_FILE_NAMES.map((n) => 'ops/ro-stack/' + n));
export const DEPLOY_FILES = Object.freeze(Object.fromEntries(Object.entries(doc.deploy_groups).map(([k, v]) => [k, Object.freeze([...v])])));
