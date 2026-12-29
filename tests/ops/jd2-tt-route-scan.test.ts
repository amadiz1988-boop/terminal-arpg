import {describe, it, expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {scanHandler, checkRoutes, routeKey, discriminatorsOf} from '../../scripts/lib/g211-tt/route-scan.mjs';
import {checkActions} from '../../scripts/lib/g211-tt/table-model.mjs';
import {dashboardSourceWithReadRoutes} from '../../scripts/lib/dashboard-source.mjs';
import {COMMAND_TABLE} from '../../ops/ro-stack/command-table.mjs';
import {NOT_COMMAND_ROUTES, DELEGATED_HANDLERS} from '../../scripts/g211-tt/registers.mjs';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const mail = '/api/auction/mail/meta';
const sources = {auctionService: read('ops/ro-stack/auction-service.mjs')};
const mailRows = COMMAND_TABLE.filter((row: {path: string}) => row.path === mail);
const scan = (source: string) => scanHandler(source, 'handleDashboardRequest');
type Row = {id: string; method: string; path: string; match?: {action?: string}};
type RouteCheck = {
  routes: ReturnType<typeof scan>['routes'];
  unparsed?: ReturnType<typeof scan>['unparsed'];
  delegations?: ReturnType<typeof scan>['delegations'];
  rows: readonly Row[];
  notCommand: readonly {key: string; why: string}[];
  delegated?: readonly {name: string; why: string}[];
};
// JS default [] parameters infer never[]; describe the real public inputs without changing the shared helper.
const compareRoutes = checkRoutes as unknown as (input: RouteCheck) => string[];
const fixture = `async function handleDashboardRequest(request, response) {
    if (url.pathname.startsWith('/api/auction/')) {
      const method = {
        '/api/auction/watch': 'watch',
        '/api/auction/mail/meta': 'mailMeta',
        '/api/auction/mail/text': 'sendText'
      }[url.pathname];
      if (method && request.method === 'POST') return service[method](account, body);
    }
}`;
const rows = [
  {id: 'watch', method: 'POST', path: '/api/auction/watch'},
  {id: 'mail', method: 'POST', path: mail},
];
const textEntry = {key: 'POST /api/auction/mail/text', why: 'player text mail is always disabled'};
const checkFixture = (source = fixture, extra = {}) => compareRoutes({...scan(source), rows, notCommand: [textEntry], ...extra});
const contains = (failures: string[], prefix: string) => failures.some(line => line.startsWith(prefix));
const checkMail = (entries: readonly Row[] = mailRows, input = sources) => checkActions(entries, {
  ownershipPath: '/api/ro/agents/:id/ownership/commands', ownershipActions: new Set(),
  discriminators: new Map([[mail, discriminatorsOf(mail, input)]]),
});

describe('J-D2 r4 exact member classification and real lookup routes', () => {
  it('classifies a mixed group using the disabled member own exact entry', () => {
    expect(checkFixture()).toEqual([]);
  });
  it('classifies exact members even when only the group route is supplied', () => {
    const scanned = scan(fixture);
    expect(compareRoutes({...scanned, routes: scanned.routes.filter((route: {kind: string}) => route.kind === 'prefix'),
      rows, notCommand: [textEntry]})).toEqual([]);
  });
  it('publishes POST lookup routes from the handler, not command-table entries', () => {
    const keys = scan(fixture).routes.map(routeKey);
    expect(keys).toContain(`POST ${mail}`);
    expect(keys).toContain('POST /api/auction/watch');
    expect(keys).toContain(textEntry.key);
    expect(keys).not.toContain('POST /api/auction/missing');
  });
  it('finds a lookup member more than four lines before its POST dispatch', () => {
    const source = fixture.replace("        '/api/auction/watch': 'watch',", "        '/api/auction/watch': 'watch',\n\n\n\n\n");
    expect(scan(source).routes.map(routeKey)).toContain('POST /api/auction/watch');
  });
  it('does not manufacture POST routes from a GET lookup or unused lookup literals', () => {
    expect(scan(fixture.replace("request.method === 'POST'", "request.method === 'GET'")).routes.map(routeKey)).not.toContain(`POST ${mail}`);
    const unused = fixture.replace('if (method && request.method', 'if (other && request.method').replace('service[method]', 'service[other]');
    expect(scan(unused).routes.map(routeKey)).not.toContain(`POST ${mail}`);
  });
  it('reports a row orphan if the real lookup member disappears', () => {
    expect(contains(checkFixture(fixture.replace("        '/api/auction/mail/meta': 'mailMeta',\n", '')), 'ROW_ORPHAN:mail')).toBe(true);
  });
  it('reports an unclassified new lookup member and a removed disabled exact entry', () => {
    const added = fixture.replace("'/api/auction/watch': 'watch',", "'/api/auction/new': 'new', '/api/auction/watch': 'watch',");
    expect(contains(checkFixture(added), 'ROUTE_UNCLASSIFIED:POST /api/auction/new')).toBe(true);
    expect(contains(checkFixture(fixture, {notCommand: []}), 'ROUTE_UNCLASSIFIED:POST /api/auction/mail/text')).toBe(true);
  });
  it('keeps exact entry reason, stale, conflict and measured queue checks', () => {
    expect(contains(checkFixture(fixture, {notCommand: [{...textEntry, why: ' '}]}), 'NOT_COMMAND_WHY:')).toBe(true);
    expect(contains(checkFixture(fixture.replace("        '/api/auction/mail/text': 'sendText'\n", '' )), 'NOT_COMMAND_STALE:')).toBe(true);
    expect(contains(checkFixture(fixture, {rows: [...rows, {id: 'text', method: 'POST', path: '/api/auction/mail/text'}]}), 'NOT_COMMAND_CONFLICT:')).toBe(true);
    const queued = fixture.replace('service[method](account, body)', 'service[method](account, body, queueOwnershipCommand)');
    expect(contains(checkFixture(queued), 'NOT_COMMAND_QUEUES:POST /api/auction/mail/text')).toBe(true);
    expect(contains(checkFixture(fixture, {notCommand: [{...textEntry, queues: true}]}), 'STALE_LEGACY:Q')).toBe(true);
  });
  it('rejects restoring a broad auction NOT_COMMAND prefix over command members', () => {
    const broad = {key: 'POST prefix:/api/auction/', why: 'old synchronous auction metadata',
      members: ['/api/auction/watch', mail, '/api/auction/mail/text']};
    expect(contains(checkFixture(fixture, {notCommand: [broad]}), 'NOT_COMMAND_CONFLICT:')).toBe(true);
  });
  it('accepts the real mixed auction group and exposes its actual POST members', () => {
    const dashboard = scan(dashboardSourceWithReadRoutes());
    const gacha = scanHandler(read('ops/ro-stack/gacha-transaction.mjs'), 'handleGachaRequest');
    expect(compareRoutes({routes: [...dashboard.routes, ...gacha.routes],
      unparsed: [...dashboard.unparsed, ...gacha.unparsed], delegations: [...dashboard.delegations, ...gacha.delegations],
      rows: COMMAND_TABLE, notCommand: NOT_COMMAND_ROUTES, delegated: DELEGATED_HANDLERS})).toEqual([]);
    expect(dashboard.routes.map(routeKey)).toContain(`POST ${mail}`);
    expect(dashboard.routes.map(routeKey)).toContain('POST /api/auction/watch');
  });
});

describe('J-D2 r4 mail actions read independently from the real auction validator', () => {
  it('reads read/star/delete and validates every real mail row', () => {
    expect([...discriminatorsOf(mail, sources)].sort((a, b) => a.localeCompare(b))).toEqual(['delete', 'read', 'star']);
    expect(checkMail()).toEqual([]);
  });
  it('rejects an unregistered or missing mail action row', () => {
    for (const row of mailRows) {
      expect(contains(checkMail(mailRows.filter((entry: {id: string}) => entry.id !== row.id)), 'ROW_ACTION_UNCOVERED:')).toBe(true);
    }
    expect(contains(checkMail([...mailRows, {...mailRows[0], id: 'mail.forged', match: {action: 'forward'}}]), 'ROW_ACTION_UNKNOWN:mail.forged')).toBe(true);
  });
  it('reports a newly accepted validator action even when the command table did not change', () => {
    const expanded = sources.auctionService.replace("['read', 'star', 'delete'].includes(body.action)", "['read', 'star', 'delete', 'forward'].includes(body.action)");
    expect(expanded).not.toBe(sources.auctionService);
    expect(contains(checkMail(mailRows, {auctionService: expanded}), 'ROW_ACTION_UNCOVERED:POST /api/auction/mail/meta')).toBe(true);
  });
  it('reports a registered action removed from the validator', () => {
    const narrowed = sources.auctionService.replace("['read', 'star', 'delete'].includes(body.action)", "['read', 'star'].includes(body.action)");
    expect(narrowed).not.toBe(sources.auctionService);
    expect(contains(checkMail(mailRows, {auctionService: narrowed}), 'ROW_ACTION_UNKNOWN:mail.delete')).toBe(true);
  });
  it('fails closed for a missing service, missing validator, or unreadable validator', () => {
    for (const input of [{}, {auctionService: ''}, {auctionService: sources.auctionService.replace('async mailMeta(account, body)', 'async other(account, body)')},
      {auctionService: sources.auctionService.replace("['read', 'star', 'delete'].includes(body.action)", 'allowedMailActions.has(body.action)')}]) {
      expect(() => discriminatorsOf(mail, input)).toThrow(/ANCHOR:/);
    }
  });
});
