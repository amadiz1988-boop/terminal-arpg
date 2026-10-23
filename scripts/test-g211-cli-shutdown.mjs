import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {GameClient} from '../ops/ro-stack/tests/player-tooling/lib/game-client.mjs';
const root = new URL('../', import.meta.url);
const identity = {accountId: 900001, charId: 190001, username: 'g8l_cli_test', isTest: true};

test('close cancels the parser body even when transport does not forward abort to its reader', {timeout: 5000}, async t => {
  let cancelled;
  const cancellation = new Promise(resolve => {cancelled = resolve;});
  const body = new ReadableStream({start(controller) {
    controller.enqueue(new TextEncoder().encode(`event: full\ndata: ${JSON.stringify({v: 1, t: 'full', cid: identity.charId,
      epoch: 'fixture', seq: 1, f: {phase: 'IDLE', map: 'g8l_hub'}})}\n\n`));
  }, cancel() {cancelled();}});
  const client = new GameClient({origin: 'http://127.0.0.1:8788', fetcher: async url => {
    const path = new URL(url).pathname;
    if (path === '/api/account') return Response.json({account: {accountId: identity.accountId}, testIdentity: identity},
      {headers: {'set-cookie': 'ro_session=fixture-cookie; HttpOnly; Path=/'}});
    if (path === '/api/session') return Response.json({account: {accountId: identity.accountId, characterId: identity.charId, username: identity.username}});
    assert.equal(path, '/api/state-stream');
    return new Response(body, {headers: {'content-type': 'text/event-stream'}});
  }});
  t.after(() => client.close());
  await client.login(identity.username, 'fixture'); client.close();
  let timer;
  const released = await Promise.race([cancellation.then(() => true), new Promise(resolve => {timer = setTimeout(() => resolve(false), 1000);})]);
  clearTimeout(timer);
  assert.equal(released, true, 'close must cancel pending SSE body reads, not only abort headers');
  assert.equal(client.status().state, null);
});

for (const admin of [false, true]) test(`${admin ? 'admin' : 'TEST_PLAYER'} CLI quits after commands with stdin still open`, {timeout: 10000}, async t => {
  let stream;
  const requests = [];
  const json = (response, body, status = 200) => {response.writeHead(status, {'content-type': 'application/json',
    'set-cookie': 'ro_session=fixture-cookie; HttpOnly; Path=/'}); response.end(JSON.stringify(body));};
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    requests.push(path);
    if (path === '/api/account') return json(response, {account: {accountId: identity.accountId}, testIdentity: identity});
    if (path === '/api/admin/local-player-sessions') return json(response, {supportSession: {createdFrom: 'LOCAL_ADMIN_CLI',
      effectiveAccountId: identity.accountId, effectiveCharId: identity.charId, effectiveUsername: identity.username, actorAdminId: 'fixture-actor'}}, 201);
    if (path === '/api/session') return json(response, {account: {accountId: identity.accountId, characterId: identity.charId, username: identity.username}});
    if (path === '/api/state-stream') {
      stream = response;
      response.writeHead(200, {'content-type': 'text/event-stream'});
      response.write(`event: full\ndata: ${JSON.stringify({v: 1, t: 'full', cid: identity.charId, epoch: 'fixture', seq: 1, f: {phase: 'IDLE', map: 'g8l_hub'}})}\n\n`);
      return;
    }
    assert.equal(path, '/api/automation');
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    assert.ok(['start', 'stop'].includes(body.action));
    stream.write(`event: command\ndata: ${JSON.stringify({characterId: identity.charId,
      command: {charId: identity.charId, commandId: body.commandId, status: 'CONFIRMED'}})}\n\n`);
    json(response, {accepted: true}, 202);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const dir = mkdtempSync(fileURLToPath(new URL('../../shutdown-', import.meta.url)));
  const child = spawn(process.execPath, ['--max-old-space-size=512', fileURLToPath(new URL(
    `ops/ro-stack/tests/player-tooling/${admin ? 'admin-game-cli' : 'game-cli'}.mjs`, root))], {
    cwd: fileURLToPath(root), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    env: {...process.env, G211_GAME_ORIGIN: `http://127.0.0.1:${server.address().port}`, G211_TEST_PASSWORD: 'fixture',
      RO_LOCAL_ADMIN_TOKEN: 'synthetic-admin-credential-unique', G211_ADMIN_JOB: 'G8L-211 shutdown fixture', G211_ADMIN_AUDIT: dir}});
  t.after(async () => {
    if (child.exitCode === null) child.kill();
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    rmSync(dir, {recursive: true, force: true});
  });
  let pending = '', stderr = '', transcript = '', results = 0, quit = false;
  child.stderr.setEncoding('utf8'); child.stderr.on('data', text => {stderr += text;});
  child.stdout.setEncoding('utf8'); child.stdout.on('data', text => {
    pending += text; transcript += text;
    let at;
    while ((at = pending.indexOf('\n')) >= 0) {
      const row = JSON.parse(pending.slice(0, at)); pending = pending.slice(at + 1);
      if (row.event === 'login') child.stdin.write(admin ? 'cmd farm.start {}\n' : 'cmd start\n');
      if (row.event === 'result') {
        results++;
        if (results === 1) child.stdin.write(admin ? 'cmd farm.stop {}\n' : 'cmd stop\n');
        else {quit = true; child.stdin.write('quit\n');}
      }
    }
  });
  child.stdin.write(`login ${admin ? identity.charId : identity.username}\n`);
  const exited = await new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), 5000);
    child.once('exit', () => {clearTimeout(timer); resolve(true);});
  });
  assert.equal(results, 2, stderr + transcript);
  assert.equal(quit, true);
  assert.equal(exited, true, 'quit must release input/network handles without EOF or forced process.exit');
  assert.equal(child.exitCode, 0, stderr);
  assert.equal(requests.length, 5, 'one login, one entry, one subscription and two commands; no polls');
});
