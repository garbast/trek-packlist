import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../scripts/env-file.mjs';

describe('parseEnv', () => {
  it('reads plain KEY=value lines and keeps "=" inside values', () => {
    expect(parseEnv('A=1\nB=x=y\n')).toEqual({ A: '1', B: 'x=y' });
  });

  it('strips single and double quotes around a value, keeping "$" literally', () => {
    expect(parseEnv(`A='pa$$word'\nB="q$1"`)).toEqual({ A: 'pa$$word', B: 'q$1' });
  });

  it('ignores comments, blank lines and surrounding whitespace', () => {
    expect(parseEnv('# note\n\n  A = 1  \nnot a pair\n')).toEqual({ A: '1' });
  });
});
