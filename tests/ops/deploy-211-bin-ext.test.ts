// #617 map cells are public/ro/data/odin-map-cells/<map>.bin (odin-map-cells.mjs mapCellsUrl).
// deploy-211 admits that extension from allowed-ext.json; .exe stays a separate item.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { progressChild } from '../../scripts/lib/progress-child.mjs';
import { mapCellsUrl } from '../../ops/ro-stack/dashboard/odin-map-cells.mjs';
import { copyDashboardStaticFixture } from './dashboard-static-fixture';

const roots: string[] = [];
const binRel = 'public/ro/data/odin-map-cells/x.bin';
const exeRel = 'public/probe.exe';
const binBytes = Buffer.from('OMC1-fixture-x');

function put(file: string, bytes: string | Buffer) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe.runIf(process.platform === 'win32')('deploy-211 odin map-cell extension', () => {
  test('odin-map-cells .bin stays in deploy scope and .exe stays out', async () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'g211-bin-ext-')));
    roots.push(root);
    const tool = path.join(root, 'tool');
    const target = path.join(root, 'target');
    const candidate = path.join(root, 'candidate');
    fs.cpSync('ops/ro-stack/deploy-211', tool, { recursive: true });
    put(path.join(root, 'dashboard/service-media-list.mjs'), fs.readFileSync('ops/ro-stack/dashboard/service-media-list.mjs'));
    const pathsFile = path.join(tool, 'paths.ps1');
    fs.writeFileSync(pathsFile, fs.readFileSync(pathsFile, 'utf8').replace(
      /\$DefaultProductionRoot='[^']*'/,
      `$DefaultProductionRoot='${root}-fake-live\\ro-stack'`,
    ));
    if (process.env.DEPLOY_211_BIN_MUTATION === 'drop-bin') {
      const listPath = path.join(tool, 'allowed-ext.json');
      const list = JSON.parse(fs.readFileSync(listPath, 'utf8').replace(/^\uFEFF/, '')) as string[];
      if (!list.includes('.bin')) throw Error('MUTATION_ANCHOR_MISSING');
      fs.writeFileSync(listPath, JSON.stringify(list.filter(ext => ext !== '.bin')));
      if (process.env.DEPLOY_211_MUTATION_APPLIED) fs.appendFileSync(process.env.DEPLOY_211_MUTATION_APPLIED, 'applied\n');
    }
    put(path.join(target, 'ops/ro-stack/offline.txt'), 'offline');
    put(path.join(candidate, binRel), binBytes);
    put(path.join(candidate, exeRel), 'not a web file');
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' };
    delete env.NODE_TEST_CONTEXT;
    const run = await progressChild('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      path.join(tool, 'deploy-211.ps1'), '-DeployId', 'bin-ext', '-FixtureRoot', root, '-ProductionRoot', target,
      '-CandidateDir', candidate, '-RunRoot', path.join(root, 'runs'), '-SourceCommit', 'a'.repeat(40),
    ], { encoding: 'utf8', windowsHide: true, env });
    const planPath = path.join(root, 'runs', 'bin-ext', 'plan.json');
    expect(fs.existsSync(planPath), run.stdout + run.stderr).toBe(true);
    const plan = JSON.parse(fs.readFileSync(planPath, 'utf8').replace(/^\uFEFF/, '')) as {
      blockers: string[];
      files: Array<{ rel: string; action: string; url: string | null }>;
    };
    const blockers = plan.blockers.join('\n');
    console.log('ODIN_BIN_PLAN rc=' + run.status + ' blockers=' + JSON.stringify(plan.blockers));
    const bin = plan.files.find(file => file.rel.replaceAll('\\', '/') === binRel);
    expect(bin?.action).toBe('add');
    expect(bin?.url).toBe(mapCellsUrl('x'));
    expect(blockers).not.toContain('FILE_TYPE_NOT_IN_211_SCOPE(public\\ro\\data\\odin-map-cells\\x.bin)');
    expect(blockers).toContain('FILE_TYPE_NOT_IN_211_SCOPE(public\\probe.exe)');
  }, 120_000);
});

describe('dashboard static odin map-cell bytes', () => {
  const repo = fileURLToPath(new URL('../../', import.meta.url));
  let work = '';
  let port = 0;
  let child: ChildProcess | undefined;

  beforeAll(async () => {
    work = fs.mkdtempSync(path.join(process.env.G211_TEST_TMP_ROOT ?? os.tmpdir(), 'odin-bin-http-'));
    const fixture = copyDashboardStaticFixture(repo, work);
    put(path.join(work, binRel), binBytes);
    const fake = path.join(work, 'db.mjs');
    const hook = path.join(work, 'hooks.mjs');
    fs.writeFileSync(fake, `
export function formatMysqlResult() { return ''; }
export function isRetryableDatabaseError() { return false; }
export async function ensureDashboardSchema() {}
export function createDashboardDatabase() {
  return {pool: new Proxy({}, {get: () => async () => [[], []]}), close: async () => {},
    config: Object.freeze({poolSize: 1}), async queryText() { return ''; }};
}
`);
    fs.writeFileSync(hook, `
import {registerHooks} from 'node:module';
registerHooks({resolve(specifier, context, next) {
  if (specifier === './dashboard-db.mjs' && context.parentURL?.endsWith('/dashboard.mjs'))
    return {url: ${JSON.stringify(pathToFileURL(fake).href)}, shortCircuit: true};
  ${fixture.importRedirect}
  return next(specifier, context);
}});
`);
    port = await new Promise<number>(done => {
      const listener = createServer().listen(0, '127.0.0.1', () => {
        const chosen = (listener.address() as { port: number }).port;
        listener.close(() => done(chosen));
      });
    });
    child = spawn(process.execPath, ['--max-old-space-size=1024',
      ...process.execArgv.filter(arg => arg.startsWith('--import=')),
      '--import', pathToFileURL(hook).href, fixture.entry], {
      cwd: work, windowsHide: true,
      env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024',
        RO_DASHBOARD_HOST: '127.0.0.1', RO_DASHBOARD_PORT: String(port),
        RO_RUNTIME_MODE: 'isolated-test', RO_INSTANCE_ROOT: path.join(work, 'instances'),
        RO_DB_NAME: 'odin_bin_http_fixture', RO_DB_PASSWORD: 'fixture',
        RO_ADMIN_HOSTS: 'admin.g8land.com', RO_LOCAL_ADMIN_TOKEN: 'odin-bin-fixture-token',
        RO_LOCAL_ADMIN_ACTOR_ID: 'odin-bin-operator', RO_CF_ACCESS_TEAM_DOMAIN: '', RO_CF_ACCESS_AUD: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const running = child;
    await new Promise<void>((done, fail) => {
      let output = '';
      const check = (chunk: Buffer) => {
        output = (output + chunk).slice(-8192);
        if (/listening on/.test(output)) done();
      };
      running.stdout!.on('data', check);
      running.stderr!.on('data', check);
      running.once('error', fail);
      running.once('exit', code => fail(new Error(`dashboard exited ${code}: ${output}`)));
    });
  }, 120_000);

  afterAll(async () => {
    if (child && child.exitCode === null && child.pid) {
      const stopped = new Promise<void>(done => child!.once('exit', () => done()));
      child.kill();
      await stopped;
    }
    if (work) fs.rmSync(work, { recursive: true, force: true });
  }, 30_000);

  function call(urlPath: string) {
    return new Promise<{ status: number; body: Buffer; headers: IncomingHttpHeaders }>((done, fail) => {
      const req = request({ host: '127.0.0.1', port, path: urlPath, method: 'GET', headers: { host: 'play.g8land.com' } }, res => {
        const chunks: Buffer[] = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => done({ status: res.statusCode ?? 0, body: Buffer.concat(chunks), headers: res.headers }));
      });
      req.on('error', fail);
      req.end();
    });
  }

  test('GET /ro/data/odin-map-cells/x.bin returns the file as application/octet-stream', async () => {
    const urlPath = mapCellsUrl('x');
    const result = await call(urlPath);
    console.log('ODIN_BIN_HTTP status=' + result.status + ' content-type=' + result.headers['content-type'] + ' bytes=' + result.body.length);
    expect(urlPath).toBe('/ro/data/odin-map-cells/x.bin');
    expect(result.status).toBe(200);
    expect(result.headers['content-type']).toBe('application/octet-stream');
    expect(result.body).toEqual(binBytes);
  }, 30_000);
});
