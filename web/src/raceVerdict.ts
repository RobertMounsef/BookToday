export type RaceVerdict = { ok: boolean; summary: string };

function countLine(output: string, label: string): number | null {
  const match = new RegExp(`${label}: (\\d+)`).exec(output);
  return match ? Number(match[1]) : null;
}

export function raceVerdict(output: string): RaceVerdict {
  const created = countLine(output, 'status 201');
  const rejected = countLine(output, 'status 409');
  const held = countLine(output, 'held rows');
  if (created === 1 && rejected === 49 && held === 1) {
    return {
      ok: true,
      summary:
        'Protected. One caller got 201 and the other forty-nine got 409. One held row.',
    };
  }
  if (created === 50 && (rejected ?? 0) === 0 && held === 1) {
    return {
      ok: true,
      summary: 'Naive. All 50 callers got 201. One held row is left.',
    };
  }
  return {
    ok: false,
    summary: output.trim() || 'The race script produced no output.',
  };
}
