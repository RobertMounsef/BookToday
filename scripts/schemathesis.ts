/**
 * Runs Schemathesis against the API that is already listening.
 *
 * A failure is a contract bug. Do not loosen openapi.yaml to hide it.
 * Run this again after preferredChannel is added.
 *
 * Install the checker once: python -m pip install schemathesis
 */
import 'dotenv/config';
import { spawn } from 'node:child_process';

const email = 'ada.patient@booktoday.local';
const password = 'demo-patient';

async function main(): Promise<void> {
  const port = process.env.PORT ?? '3000';
  const baseUrl = process.env.API_URL ?? `http://localhost:${port}`;
  const token = await login(baseUrl);
  const command = process.env.SCHEMATHESIS_BIN ?? 'schemathesis';
  const child = spawn(
    command,
    [
      'run',
      'openapi.yaml',
      '--url',
      baseUrl,
      '--header',
      `Authorization: Bearer ${token}`,
      '--checks',
      'not_a_server_error,status_code_conformance,response_schema_conformance',
      '--max-examples',
      process.env.SCHEMATHESIS_MAX_EXAMPLES ?? '5',
    ],
    { stdio: ['ignore', 'inherit', 'inherit'] },
  );
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        reject(
          new Error(
            'Schemathesis is not installed. Run: python -m pip install schemathesis',
          ),
        );
        return;
      }
      reject(error);
    });
    child.on('exit', (code) => resolve(code ?? 1));
  });
  if (exitCode !== 0) {
    throw new Error(
      `Schemathesis exited ${exitCode}. Treat that as a contract bug.`,
    );
  }
}

async function login(baseUrl: string): Promise<string> {
  const response = await fetch(`${baseUrl}/v1/auth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = (await response.json()) as { accessToken?: string };
  if (!response.ok || !body.accessToken) {
    throw new Error(`Login failed with status ${response.status}`);
  }
  return body.accessToken;
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error ? error.message : 'Schemathesis failed';
  console.error(message);
  process.exit(1);
});
