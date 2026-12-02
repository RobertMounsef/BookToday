import type { ClaimedNotification, NotificationProvider } from './outbox';

export const PROVIDER_TIMEOUT_MS = 3000;

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function providerOrigin(value: string | undefined): string {
  if (!value || value.trim().length === 0) {
    throw new Error('PROVIDER_URL must be an http(s) URL');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('PROVIDER_URL must be an http(s) URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('PROVIDER_URL must be an http(s) URL');
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new Error('PROVIDER_URL must not include a password');
  }
  return url.origin;
}

export function providerRequest(
  notification: ClaimedNotification,
  origin: string,
): {
  url: string;
  headers: Record<string, string>;
  body: string;
} {
  if (!UUID.test(notification.id)) {
    throw new Error('Notification id must be a uuid');
  }
  return {
    url: `${origin}/messages`,
    headers: {
      'content-type': 'application/json',
      'idempotency-key': notification.id,
    },
    body: JSON.stringify({
      notificationId: notification.id,
      channel: notification.channel,
      payload: notification.payload,
    }),
  };
}

export function httpProvider(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): NotificationProvider {
  const origin = providerOrigin(baseUrl);
  return {
    async send(notification) {
      const request = providerRequest(notification, origin);
      let response: Response;
      try {
        response = await fetchImpl(request.url, {
          method: 'POST',
          headers: request.headers,
          body: request.body,
          signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          throw new Error('Provider timed out', { cause: error });
        }
        throw new Error('Provider request failed', { cause: error });
      }
      if (!response.ok) {
        throw new Error(`Provider returned ${response.status}`);
      }
    },
  };
}
