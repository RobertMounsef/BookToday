import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);

export function demoRacePlugin(): Plugin {
  return {
    name: 'booktoday-demo-race',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathOnly = request.url?.split('?')[0];
        if (pathOnly !== '/demo/race' || request.method !== 'POST') {
          next();
          return;
        }
        const child = spawn(
          process.execPath,
          ['--import', 'tsx', 'scripts/concurrent-holds.ts'],
          { cwd: repoRoot, windowsHide: true },
        );
        let output = '';
        child.stdout.on('data', (chunk: Buffer) => {
          output += chunk.toString();
        });
        child.stderr.on('data', (chunk: Buffer) => {
          output += chunk.toString();
        });
        const timer = setTimeout(() => {
          child.kill();
          output += '\nThe race did not finish within 60 seconds.';
        }, 60_000);
        let finished = false;
        const finish = (exitCode: number) => {
          if (finished) {
            return;
          }
          finished = true;
          clearTimeout(timer);
          response.statusCode = 200;
          response.setHeader('content-type', 'application/json');
          response.end(JSON.stringify({ exitCode, output: output.trim() }));
        };
        child.on('error', (error) => {
          output += error.message;
          finish(1);
        });
        child.on('close', (code) => {
          finish(code ?? 1);
        });
      });
    },
  };
}
