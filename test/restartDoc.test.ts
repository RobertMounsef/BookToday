import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

describe('restart demo doc', () => {
  const doc = readFileSync(
    path.resolve(process.cwd(), 'docs/RESTART.md'),
    'utf8',
  );
  const script = readFileSync(
    path.resolve(process.cwd(), 'scripts/restart-demo.ts'),
    'utf8',
  );

  it('names the volume and the kill and start commands', () => {
    expect(doc).toContain('booktoday-pg');
    expect(doc).toContain('not in process memory');
    expect(doc).toContain('docker compose kill api db');
    expect(doc).toContain('docker compose up -d');
    expect(doc).toContain('npx tsx scripts/restart-demo.ts');
    expect(script).toContain("compose('kill', 'api', 'db')");
    expect(script).toContain("compose('up', '-d')");
  });

  it('asks for this run output and does not ship a transcript', () => {
    const output = doc.split('## Output')[1] ?? '';
    expect(doc).toContain('Paste the output');
    expect(output.trim()).toBe('');
    expect(doc).not.toContain('created hold');
  });
});
