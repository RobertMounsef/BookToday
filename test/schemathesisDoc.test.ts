import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
const script = readFileSync(path.join(root, 'scripts/schemathesis.ts'), 'utf8');
const pkg = JSON.parse(
  readFileSync(path.join(root, 'package.json'), 'utf8'),
) as { scripts: Record<string, string> };

describe('schemathesis command', () => {
  it('documents a run against the live API and the published contract', () => {
    expect(pkg.scripts['contract:schemathesis']).toBe(
      'tsx scripts/schemathesis.ts',
    );
    expect(readme).toContain('npm run contract:schemathesis');
    expect(readme).toContain('openapi.yaml');
    expect(readme).toContain('contract bug');
    expect(readme).toContain('preferredChannel');
    expect(script).toContain('openapi.yaml');
    expect(script).toContain('Authorization: Bearer');
    expect(script).not.toContain('console.log(token)');
  });
});
