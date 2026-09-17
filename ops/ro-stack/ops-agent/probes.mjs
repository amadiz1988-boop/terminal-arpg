import { execFile } from 'node:child_process';
import { access, open, readFile, readdir } from 'node:fs/promises';
import net from 'node:net';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { EvidenceStatus, ReasonCode } from './contracts.mjs';

const execFileAsync = promisify(execFile);

function checkedAt(now) {
  return new Date(now()).toISOString();
}

export function evidence(type, status, reasonCode, summary, now = Date.now) {
  return {
    type,
    status,
    checkedAt: checkedAt(now),
    reasonCode,
    summary,
  };
}

export async function readJson(path) {
  try {
    const text = await readFile(path, 'utf8');
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

export async function withTimeout(callback, timeoutMs, label = 'check') {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  timeout.unref?.();
  try {
    return await callback(controller.signal);
  } catch (error) {
    if (controller.signal.aborted) {
      const timeoutError = new Error(`${label} timed out`);
      timeoutError.code = 'CHECK_TIMEOUT';
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function probeTcp(port, { host = '127.0.0.1', timeoutMs = 1500 } = {}) {
  return await new Promise((resolvePromise) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolvePromise(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish({ ok: true }));
    socket.once('timeout', () => finish({ ok: false, timeout: true }));
    socket.once('error', () => finish({ ok: false }));
  });
}

export async function probeHttp(url, { timeoutMs = 2500, fetchImpl = fetch } = {}) {
  try {
    const response = await withTimeout(
      (signal) => fetchImpl(url, { signal, redirect: 'error' }),
      timeoutMs,
      'HTTP check',
    );
    return { ok: response.ok, status: response.status };
  } catch (error) {
    return { ok: false, timeout: error?.code === 'CHECK_TIMEOUT' };
  }
}

const ACCESS_GATE_HOST = /(^|\.)cloudflareaccess\.com$/i;

/**
 * Probes a public edge/origin pair without treating an authentication
 * challenge as an outage. A Cloudflare Access redirect or 401/403 challenge
 * still proves the external edge and tunnel are reachable, so reachability and
 * gate state are reported separately from origin-body health.
 */
export async function probeEdge(url, { timeoutMs = 2500, fetchImpl = fetch } = {}) {
  try {
    const response = await withTimeout(
      (signal) => fetchImpl(url, { signal, redirect: 'manual' }),
      timeoutMs,
      'Edge check',
    );
    const status = response.status;
    const authenticate = String(
      response.headers.get('www-authenticate') ?? '',
    ).toLowerCase();
    const location = String(response.headers.get('location') ?? '');
    let accessHost = null;
    try {
      accessHost = location ? new URL(location).hostname.toLowerCase() : null;
    } catch {
      accessHost = null;
    }
    const authGateActive =
      authenticate.startsWith('cloudflare-access') ||
      (accessHost != null && ACCESS_GATE_HOST.test(accessHost));
    let originHealthy = false;
    if (status === 200) {
      try {
        const body = await response.text();
        originHealthy =
          /"service"\s*:\s*"ops-agent"/.test(body) ||
          /"ok"\s*:\s*true/.test(body);
      } catch {
        originHealthy = false;
      }
    }
    return {
      reachable: status >= 200 && status < 500,
      status,
      authGateActive,
      originHealthy,
      accessHost,
      timeout: false,
    };
  } catch (error) {
    return {
      reachable: false,
      status: null,
      authGateActive: false,
      originHealthy: false,
      accessHost: null,
      timeout: error?.code === 'CHECK_TIMEOUT',
    };
  }
}

function normalizePath(path) {
  return path ? resolve(path).toLowerCase() : null;
}

export async function probeProcess(
  tracked,
  { timeoutMs = 1500, platform = process.platform } = {},
) {
  const pid = Number(tracked?.pid ?? tracked?.id);
  if (!Number.isInteger(pid) || pid < 1) return { state: 'missing' };
  if (platform !== 'win32') {
    try {
      process.kill(pid, 0);
      return { state: 'running', pid, startedAt: null };
    } catch {
      return { state: 'missing', pid };
    }
  }

  const command = [
    `$p=Get-CimInstance Win32_Process -Filter \"ProcessId=${pid}\" -ErrorAction SilentlyContinue`,
    'if(-not $p){exit 3}',
    '[pscustomobject]@{pid=[int]$p.ProcessId;name=[string]$p.Name;executablePath=[string]$p.ExecutablePath;created=[string]$p.CreationDate}|ConvertTo-Json -Compress',
  ].join(';');
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 },
    );
    const details = JSON.parse(stdout.trim());
    const expectedPath = normalizePath(tracked.path);
    const actualPath = normalizePath(details.executablePath);
    const expectedName = tracked.expectedName?.toLowerCase();
    const actualName = details.name?.toLowerCase();
    if (
      (expectedPath && actualPath && expectedPath !== actualPath) ||
      (expectedName && actualName !== expectedName)
    ) {
      return { state: 'mismatch', pid, name: details.name };
    }
    return {
      state: 'running',
      pid,
      name: details.name,
      pathMatched: expectedPath ? actualPath === expectedPath : null,
      startedAt: details.created ? new Date(details.created).toISOString() : null,
    };
  } catch (error) {
    if (error?.code === 3) return { state: 'missing', pid };
    return { state: 'unknown', pid };
  }
}

export async function tailContains(path, marker, maximumBytes = 1024 * 1024) {
  if (!path) return false;
  let handle;
  try {
    handle = await open(path, 'r');
    const stat = await handle.stat();
    const length = Math.min(stat.size, maximumBytes);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, Math.max(0, stat.size - length));
    return buffer.toString('utf8').includes(marker);
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

export async function headContains(path, marker, maximumBytes = 256 * 1024) {
  if (!path) return false;
  let handle;
  try {
    handle = await open(path, 'r');
    const stat = await handle.stat();
    const length = Math.min(stat.size, maximumBytes);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, 0);
    return buffer.toString('utf8').includes(marker);
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

async function findMariaDbClient() {
  if (process.platform !== 'win32') return null;
  const programFiles = process.env.ProgramFiles ?? 'C:\\Program Files';
  try {
    const folders = (await readdir(programFiles, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && /^MariaDB /i.test(entry.name))
      .map((entry) => entry.name)
      .sort()
      .reverse();
    for (const folder of folders) {
      const candidate = join(programFiles, folder, 'bin', 'mariadb.exe');
      try {
        await access(candidate);
        return candidate;
      } catch {}
    }
  } catch {}
  return null;
}

async function mariaDbInvocation(config, sql) {
  const secrets = await readJson(join(config.runtimeRoot, 'secrets.json'));
  const client = await findMariaDbClient();
  if (!secrets?.databasePassword || !client) {
    const error = new Error('MariaDB probe prerequisites unavailable');
    error.code = 'EVIDENCE_INSUFFICIENT';
    throw error;
  }
  const args = [
    '--ssl=OFF',
    '--protocol=tcp',
    '-h',
    '127.0.0.1',
    '-P',
    String(config.mariaDbPort),
    '-u',
    config.databaseUser,
    '-N',
    '-B',
    config.mainDatabase,
    '-e',
    sql,
  ];
  return {
    client,
    args,
    env: { ...process.env, MYSQL_PWD: String(secrets.databasePassword) },
  };
}

async function runMariaDb(config, sql, label) {
  const invocation = await mariaDbInvocation(config, sql);
  try {
    const { stdout } = await execFileAsync(invocation.client, invocation.args, {
      timeout: config.timeoutMs,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
      env: invocation.env,
    });
    return stdout.trim();
  } catch (error) {
    const wrapped = new Error(label);
    wrapped.code = error?.killed ? 'CHECK_TIMEOUT' : 'DATABASE_QUERY_FAILED';
    throw wrapped;
  }
}

export async function queryMariaDb(config, sql) {
  return await runMariaDb(config, sql, 'MariaDB read-only query failed');
}

// Durable operator command execution. The operator control plane writes only to
// the canonical `persistent_agent_command` queue; rAthena map-server owns all
// ownership state transitions. This is never used for direct ownership SQL.
export async function executeMariaDb(config, sql) {
  return await runMariaDb(config, sql, 'MariaDB command execution failed');
}

export function reasonForProbe(result, fallback) {
  if (result?.timeout) return ReasonCode.CHECK_TIMEOUT;
  return fallback;
}

export function safeProcessSummary(result, expectedPath) {
  if (result.state === 'running') {
    return `PID ${result.pid}, ${result.name ?? basename(expectedPath ?? '')}`;
  }
  if (result.state === 'mismatch') return `PID ${result.pid} identity mismatch`;
  if (result.state === 'missing') return 'tracked process unavailable';
  return 'process evidence unavailable';
}

export function probeStatus(result) {
  if (result.state === 'running') return EvidenceStatus.PASS;
  if (result.state === 'unknown') return EvidenceStatus.UNKNOWN;
  return EvidenceStatus.FAIL;
}
