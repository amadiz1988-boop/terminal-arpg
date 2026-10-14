import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  resolveItemAsset, resolveEquipmentAsset, resolveSkillAsset, resolveMonsterAsset,
  resolveNpcAsset, resolveMapAsset, resolvePaperDollAsset,
} from '../../ops/ro-stack/ro-asset-resolver.mjs';

const root = process.cwd();
const skillDir = path.join(root, '.agents/skills/ro-asset-index');
const cases = [
  ['item', resolveItemAsset, 501, '紅色藥水'],
  ['equipment', resolveEquipmentAsset, 1201, '短劍'],
  ['skill', resolveSkillAsset, 1, '基本技能'],
  ['monster', resolveMonsterAsset, 1002, '波利'],
  ['npc', resolveNpcAsset, 15902, '秘書萊茵 伊貝努勒'],
  ['map', resolveMapAsset, 'prt_fild08', '普隆德拉原野'],
  ['paper-doll', resolvePaperDollAsset, 'dashboard-character-showcase', 'Dashboard 角色紙娃娃基線'],
] as const;

describe('ro-asset-index skill restored dependencies', () => {
  it('validates all seven current main indexes without asset generation', () => {
    const output = execFileSync(process.execPath, [path.join(skillDir, 'scripts/validate-indexes.mjs')], {
      cwd: root, encoding: 'utf8',
    });
    expect(output.trim()).toBe('RO_ASSET_INDEX_SCHEMA_PASS');
  });

  it('has readable references and scripts for every local skill link', () => {
    const skill = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
    const links = [...skill.matchAll(/\]\((references\/[^)]+|scripts\/[^)]+)\)/g)];
    expect(links.length).toBe(10);
    for (const [, relative] of links) {
      expect(fs.statSync(path.join(skillDir, relative)).isFile(), relative).toBe(true);
      if (relative.endsWith('.json')) JSON.parse(fs.readFileSync(path.join(skillDir, relative), 'utf8'));
    }
  });

  it.each(cases)('preserves canonical %s lookup', (_kind, resolver, query, name) => {
    const result = resolver(query);
    expect(result.name).toBe(name);
    expect(result.assetStatus).not.toBe('missing');
    expect(result.verificationGrade).not.toBe('X');
  });

  it('preserves explicit missing status across all resolver families', () => {
    for (const [, resolver] of cases) {
      const result = resolver('__G8L157_UNKNOWN_ASSET__');
      expect(result.assetStatus).toBe('missing');
      expect(result.verificationGrade).toBe('X');
      expect(result.diagnosticCode).toBe('MISSING_RO_ASSET');
      expect(result.fallback).toBe(true);
    }
  });
});
