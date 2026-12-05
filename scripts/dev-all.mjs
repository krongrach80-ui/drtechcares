import { build } from 'esbuild';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiOnly = process.argv.includes('--api-only');
const outFile = path.join(rootDir, '.vite', 'api-server.mjs');
fs.mkdirSync(path.dirname(outFile), { recursive: true });

await build({
  entryPoints: [path.join(rootDir, 'apps', 'api', 'src', 'index.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: outFile,
  external: ['express', 'cors', 'helmet', 'express-rate-limit', 'zod', 'pino', '@supabase/supabase-js'],
  alias: {
    '@drtechcares/smart-biometric-core': path.join(rootDir, 'packages/smart-biometric-core/src/index.ts'),
    '@drtechcares/api-client': path.join(rootDir, 'packages/api-client/src/index.ts'),
    '@drtechcares/pose-engine': path.join(rootDir, 'packages/pose-engine/src/index.ts'),
    '@drtechcares/clinical-i18n': path.join(rootDir, 'packages/clinical-i18n/src/index.ts'),
  },
});

const isWindows = process.platform === 'win32';
const npxCmd = isWindows ? 'npx.cmd' : 'npx';
const nodeCmd = process.execPath;

const apiProc = spawn(nodeCmd, [outFile], {
  cwd: rootDir,
  stdio: 'inherit',
  env: { ...process.env, PORT: process.env.PORT ?? '8787', API_DIRECT_RUN: '1' },
});

const viteProc = apiOnly
  ? null
  : spawn(
      npxCmd,
      ['vite', '--port', '5173', '--host', '0.0.0.0'],
      {
        cwd: rootDir,
        stdio: 'inherit',
        shell: isWindows,
        env: process.env,
      },
    );

function terminateChild(proc) {
  if (!proc || proc.killed || proc.exitCode !== null) return;
  if (isWindows && typeof proc.pid === 'number') {
    try {
      spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
      return;
    } catch {
      // Fallback to proc.kill()
    }
  }
  try {
    proc.kill('SIGTERM');
  } catch {
    // Ignore already-exited child process
  }
}

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  terminateChild(apiProc);
  terminateChild(viteProc);
  process.exit(code);
}

apiProc.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`[dev-all] API exited unexpectedly with code ${code ?? 1}`);
    shutdown(code ?? 1);
  }
});

if (viteProc) {
  viteProc.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`[dev-all] Vite exited unexpectedly with code ${code ?? 1}`);
      shutdown(code ?? 1);
    }
  });
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('exit', () => {
  terminateChild(apiProc);
  terminateChild(viteProc);
});
