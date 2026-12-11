import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const venvPython = path.join(rootDir, 'backend', '.venv', 'bin', 'python3');
const pythonBin = fs.existsSync(venvPython) ? venvPython : 'python3';

const child = spawn(
  pythonBin,
  ['-m', 'pytest', '-v', 'backend/tests'],
  {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      PYTHONPATH: path.join(rootDir, 'backend'),
    },
  },
);

child.on('exit', (code) => process.exit(code ?? 0));
