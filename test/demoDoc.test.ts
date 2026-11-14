import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
const demo = readFileSync(path.join(root, 'docs/DEMO.md'), 'utf8');
const pkg = JSON.parse(
  readFileSync(path.join(root, 'package.json'), 'utf8'),
) as { scripts: Record<string, string> };

function npmScripts(text: string): string[] {
  return [...text.matchAll(/npm run ([a-z0-9:-]+)/g)].map((match) => match[1]);
}

describe('demo docs', () => {
  it('names the product, the founders, and the Nov 12 target', () => {
    expect(readme).toContain('BookToday');
    expect(readme).toContain('Robert Mounsef');
    expect(readme).toContain('Noah Afriat');
    expect(demo).toContain('Nov 16, 2026');
    expect(demo).toContain('3:20 to 3:35 PM ET');
    expect(demo).toContain('demo-ready by Nov 12');
  });

  it('only mentions npm scripts that exist', () => {
    const names = new Set([...npmScripts(readme), ...npmScripts(demo)]);
    for (const name of names) {
      expect(pkg.scripts[name], name).toBeTypeOf('string');
    }
    expect(names.has('test') || readme.includes('npm test')).toBe(true);
    expect(names.has('lint:openapi')).toBe(true);
    expect(names.has('migrate')).toBe(true);
    expect(names.has('race:holds')).toBe(true);
    expect(names.has('dev')).toBe(true);
  });

  it('walks the booking, the race, a 401, and a 404', () => {
    expect(demo).toContain('npm run dev --prefix web');
    expect(demo).toContain('one 201 and forty-nine 409s');
    expect(demo).toContain('HOLDS_LOCKING=naive');
    expect(demo).toContain('401');
    expect(demo).toContain('404');
    expect(readme).toContain('npx tsx scripts/restart-demo.ts');
  });
});
