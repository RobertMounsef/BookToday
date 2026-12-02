export const CIRCUIT_FAILURES = 5;
export const CIRCUIT_OPEN_MS = 60_000;

export class CircuitBreaker {
  private failures = 0;
  private openUntil = 0;

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly threshold = CIRCUIT_FAILURES,
    private readonly openMs = CIRCUIT_OPEN_MS,
  ) {}

  canCall(at = this.now()): boolean {
    return at >= this.openUntil;
  }

  recordSuccess(): void {
    this.failures = 0;
    this.openUntil = 0;
  }

  recordFailure(at = this.now()): boolean {
    this.failures += 1;
    if (this.failures < this.threshold) {
      return false;
    }
    this.openUntil = at + this.openMs;
    this.failures = 0;
    return true;
  }
}
