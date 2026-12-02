import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
const checklist = readFileSync(
  path.join(root, 'docs/FINAL_CHECKLIST.md'),
  'utf8',
);
const gitIgnore = readFileSync(path.join(root, '.gitignore'), 'utf8');
const tracked = execFileSync('git', ['ls-files'], {
  cwd: root,
  encoding: 'utf8',
})
  .split(/\r?\n/)
  .filter((line) => line.length > 0);

describe('final submission checklist', () => {
  it('keeps the freeze checklist and the run commands in sync with the README', () => {
    expect(checklist).toContain('git tag -a final');
    expect(checklist).toContain('docs/AI_LOG.md');
    expect(checklist).toContain('preferredChannel');
    expect(checklist).not.toContain('What the assistant produced:');
    expect(readme).toContain('docker compose up --build');
    expect(readme).toContain('npm run contract:schemathesis');
    expect(readme).toContain('npm run race:holds');
    expect(readme).toContain('/healthz');
    expect(readme).toContain('/readyz');
  });

  it('does not track secrets or database dumps', () => {
    expect(gitIgnore).toContain('.env');
    expect(tracked).not.toContain('.env');
    expect(tracked.some((file) => /(^|\/)\.env$/.test(file))).toBe(false);
    expect(
      tracked.some((file) => /\.sql\.gz$|\.dump$|pg_dump/i.test(file)),
    ).toBe(false);
  });
});
