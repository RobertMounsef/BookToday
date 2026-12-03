import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

describe('AI log template', () => {
  const text = readFileSync(
    path.resolve(process.cwd(), 'docs/AI_LOG.md'),
    'utf8',
  );

  it('has the review fields and names who fills them in', () => {
    expect(text).toContain('Robert Mounsef and Noah Afriat fill this in');
    for (const field of [
      'Date:',
      'Author:',
      'Prompt summary:',
      'What the assistant produced:',
      'What was wrong:',
      'What was changed:',
      'Test that shows the fix:',
    ]) {
      expect(text).toContain(field);
    }
  });

  it('names the four starter mistakes and includes the filled examples', () => {
    expect(text).toContain('does not hash the body');
    expect(text).toContain('read-then-insert race');
    expect(text).toContain('Authorization in the route handler');
    expect(text).toContain('provider retry without an idempotency key');
    const examples = text.split('## Examples')[1] ?? 'missing';
    expect(examples).toContain('Unknown emails skipped the password check');
    expect(examples).toContain('Holdability lived in the data layer');
    expect(examples).toContain('Same idempotency key arriving twice at once');
    expect(examples).toContain('Provider timeouts not handled as timeouts');
    expect(examples).toContain('Reminder timing and cancelled visits');
    expect(examples).toContain('How we used AI overall');
  });
});
