import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const rootDir = process.cwd();
const venvPython = path.join(rootDir, 'backend', '.venv', 'bin', 'python3');
const pythonBin = fs.existsSync(venvPython) ? venvPython : 'python3';

const fastapiPort = process.env.FASTAPI_PORT || '8001';
const vitePort = process.env.PORT || '3000';
const proxyTarget = `http://127.0.0.1:${fastapiPort}`;

let fastapiProc = null;
let viteProc = null;
let shuttingDown = false;

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  if (viteProc && !viteProc.killed) {
    viteProc.kill('SIGTERM');
  }
  if (fastapiProc && !fastapiProc.killed) {
    fastapiProc.kill('SIGTERM');
  }

  setTimeout(() => {
    if (viteProc && !viteProc.killed) viteProc.kill('SIGKILL');
    if (fastapiProc && !fastapiProc.killed) fastapiProc.kill('SIGKILL');
    process.exit(exitCode);
  }, 1500).unref();
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

function checkHealth() {
  return new Promise((resolve) => {
    const req = http.get(`${proxyTarget}/api/health`, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) return resolve(false);
        try {
          const parsed = JSON.parse(body);
          resolve(parsed && parsed.backend === 'fastapi');
        } catch {
          resolve(false);
        }
      });
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForFastApiReady(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (shuttingDown) return false;
    if (await checkHealth()) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

fastapiProc = spawn(
  pythonBin,
  [
    '-m',
    'uvicorn',
    'app.main:app',
    '--app-dir',
    'backend',
    '--host',
    '127.0.0.1',
    '--port',
    fastapiPort,
    '--proxy-headers',
  ],
  {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      PYTHONPATH: path.join(rootDir, 'backend'),
    },
  },
);

fastapiProc.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`[dev_fastapi] FastAPI exited unexpectedly with code ${code ?? 'null'}`);
    shutdown(code ?? 1);
  }
});

const ready = await waitForFastApiReady();
if (!ready) {
  console.error('[dev_fastapi] Timed out waiting for FastAPI /api/health readiness.');
  shutdown(1);
} else {
  const viteCli = path.join(rootDir, 'node_modules', 'vite', 'bin', 'vite.js');
  viteProc = spawn(
    process.execPath,
    [viteCli, '--port', vitePort, '--host', '0.0.0.0'],
    {
      cwd: rootDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        API_PROXY_TARGET: proxyTarget,
      },
    },
  );

  viteProc.on('exit', (code) => {
    if (!shuttingDown) {
      shutdown(code ?? 0);
    }
  });
}
