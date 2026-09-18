import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  FIRST_JOB_KEYS,
  firstJobNavigationRoute,
  firstJobResumeTarget,
  firstJobRoute,
  parseFirstJobContent,
} from '../../ops/ro-stack/quest-runtime/first-job-content.mjs';

const contentPath = fileURLToPath(
  new URL(
    '../../ops/ro-stack/persistent-agent/quest-content/first-job.json',
    import.meta.url,
  ),
);

const content = parseFirstJobContent(JSON.parse(await readFile(contentPath, 'utf8')));

describe('first job canonical content', () => {
  it('resolves every first-job route to the academy identity', () => {
    for (const job of FIRST_JOB_KEYS) {
      const route = firstJobRoute(content, job);
      expect(route.map).toBe('iz_ac01');
      expect(route.x).toBe(60);
      expect(route.y).toBe(67);
      expect(route.npcIdentity).toBe('terminal_academy_guide');
    }
  });

  it('uses only ASCII identities that the native dialog payload accepts', () => {
    expect(content.academy.identity).toMatch(/^[A-Za-z0-9_]{1,31}$/);
    expect(content.academy.identity.length).toBeLessThanOrEqual(31);
    expect(content.academy.sourceScript).toBe('學院結業導師#terminal');
  });

  it('selects the resume target by base level tier', () => {
    expect(firstJobResumeTarget(content, 5)).toMatchObject({
      map: 'prt_fild08',
      x: 170,
      y: 374,
    });
    expect(firstJobResumeTarget(content, 12)).toMatchObject({
      map: 'moc_fild11',
      x: 180,
      y: 253,
    });
    expect(firstJobResumeTarget(content, 40)).toMatchObject({
      map: 'pay_dun00',
      x: 73,
      y: 78,
    });
  });

  it('builds a single-destination navigation route', () => {
    expect(
      firstJobNavigationRoute(firstJobRoute(content, 'mage')),
    ).toEqual([{ map: 'iz_ac01', x: 60, y: 67 }]);
  });

  it('rejects malformed canonical content', () => {
    expect(() => parseFirstJobContent({ contentId: 'x' })).toThrow(
      'FIRST_JOB_CONTENT_INVALID_ID',
    );
    expect(() => firstJobRoute(content, 'bard')).toThrow(
      'FIRST_JOB_ROUTE_UNKNOWN:bard',
    );
  });
});
