import http from 'node:http';

type StoredReply = { status: number; body: string };

export type MockProviderServer = {
  url: string;
  sends: { count: number };
  close: () => Promise<void>;
};

export async function startMockProvider(options?: {
  port?: number;
  host?: string;
  delayMs?: number;
  status?: number;
}): Promise<MockProviderServer> {
  const delayMs = boundedDelay(options?.delayMs ?? 0);
  const status = httpStatus(options?.status ?? 200);
  const seen = new Map<string, StoredReply>();
  const sends = { count: 0 };
  const server = http.createServer(async (request, response) => {
    try {
      await handle(request, response, { delayMs, status, seen, sends });
    } catch {
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ accepted: false }));
    }
  });
  const host = options?.host ?? '0.0.0.0';
  await new Promise<void>((resolve) => {
    server.listen(options?.port ?? 0, host, () => resolve());
  });
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    sends,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}

async function handle(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  state: {
    delayMs: number;
    status: number;
    seen: Map<string, StoredReply>;
    sends: { count: number };
  },
): Promise<void> {
  if (request.method !== 'POST' || request.url?.split('?')[0] !== '/messages') {
    writeJson(response, 404, { accepted: false });
    drain(request);
    return;
  }
  const body = await readBody(request);
  if (body === null) {
    writeJson(response, 413, { accepted: false });
    return;
  }
  if (state.delayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, state.delayMs));
  }
  const key = idempotencyKey(request.headers['idempotency-key']);
  if (key) {
    const prior = state.seen.get(key);
    if (prior) {
      writeJson(response, prior.status, JSON.parse(prior.body) as unknown);
      return;
    }
  }
  state.sends.count += 1;
  const payload = JSON.stringify({
    accepted: state.status >= 200 && state.status < 300,
  });
  if (key) {
    if (state.seen.size > 1000) {
      state.seen.clear();
    }
    state.seen.set(key, { status: state.status, body: payload });
  }
  response.writeHead(state.status, { 'content-type': 'application/json' });
  response.end(payload);
}

function writeJson(
  response: http.ServerResponse,
  status: number,
  body: unknown,
): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

function idempotencyKey(value: string | string[] | undefined): string | null {
  const header = Array.isArray(value) ? value[0] : value;
  if (!header || header.length > 255) {
    return null;
  }
  if (!/^[0-9a-f-]{36}$/i.test(header)) {
    return null;
  }
  return header;
}

async function readBody(request: http.IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 4000) {
      request.resume();
      return null;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function drain(request: http.IncomingMessage): void {
  request.resume();
}

function boundedDelay(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.min(Math.floor(value), 10_000);
}

function httpStatus(value: number): number {
  if (!Number.isInteger(value) || value < 200 || value > 599) {
    return 500;
  }
  return value;
}

if (require.main === module) {
  const port = Number(process.env.PORT ?? '4000');
  const delayMs = Number(process.env.MOCK_DELAY_MS ?? '0');
  const status = Number(process.env.MOCK_STATUS ?? '200');
  startMockProvider({ port, delayMs, status })
    .then(() => {
      console.log(`Mock provider listening on port ${port}`);
    })
    .catch((error: unknown) => {
      const message =
        error instanceof Error ? error.message : 'Mock provider failed';
      console.error(message);
      process.exit(1);
    });
}
