import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const venvPython = path.join(rootDir, 'backend', '.venv', 'bin', 'python3');
const pythonBin = fs.existsSync(venvPython) ? venvPython : 'python3';
const port = process.env.PORT || '3000';

const child = spawn(
  pythonBin,
  [
    '-m',
    'uvicorn',
    'app.main:app',
    '--app-dir',
    'backend',
    '--host',
    '0.0.0.0',
    '--port',
    port,
    '--proxy-headers',
  ],
  {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_ENV: process.env.NODE_ENV || 'production',
      PYTHONPATH: path.join(rootDir, 'backend'),
    },
  },
);

process.on('SIGINT', () => child.kill('SIGINT'));
process.on('SIGTERM', () => child.kill('SIGTERM'));
child.on('exit', (code) => process.exit(code ?? 0));
