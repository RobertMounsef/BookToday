// Requests travel interface -> domain -> data. Business rules live here, with no Express or SQL imports.

import type { Actor } from './actor';
import { DomainError } from './errors';

export type RateLimitDecision = {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
};

export type RateLimiterOptions = {
  limit: number;
  windowMs?: number;
  now?: () => number;
};

export const DEFAULT_HOLD_RATE_LIMIT_PER_MIN = 10;
export const DEFAULT_DISCOVERY_RATE_LIMIT_PER_MIN = 60;

// One switch for the hold limit and the public discovery limit.
// The checks page turns it off so the 50-hold race can finish.
export class RateLimitSwitch {
  private enabled: boolean;

  constructor(enabled = true) {
    this.enabled = enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }
}

export function assertStaffCanToggleRateLimit(actor: Actor): void {
  if (actor.role !== 'staff' || actor.clinicId.length === 0) {
    throw new DomainError('not_found', 'Not found.');
  }
}
const DEFAULT_WINDOW_MS = 60_000;

export class RateLimiter {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly hits = new Map<string, number[]>();

  constructor(options: RateLimiterOptions) {
    if (!Number.isInteger(options.limit) || options.limit <= 0) {
      throw new Error('Rate limit must be a positive integer');
    }
    this.limit = options.limit;
    this.windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
    this.now = options.now ?? (() => Date.now());
  }

  consume(key: string): RateLimitDecision {
    const current = this.now();
    const cutoff = current - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      const oldest = recent[0] ?? current;
      const retryMs = Math.max(1_000, oldest + this.windowMs - current);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryMs / 1_000),
      };
    }

    recent.push(current);
    this.hits.set(key, recent);
    this.pruneIfLarge(cutoff);
    return {
      allowed: true,
      remaining: Math.max(0, this.limit - recent.length),
      retryAfterSeconds: 0,
    };
  }

  private pruneIfLarge(cutoff: number): void {
    if (this.hits.size <= 1_000) {
      return;
    }
    for (const [key, timestamps] of this.hits.entries()) {
      const kept = timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        this.hits.delete(key);
      } else {
        this.hits.set(key, kept);
      }
    }
  }
}
