export function reuseOrCreate(
  current: string | null,
  create: () => string,
): string {
  return current ?? create();
}
