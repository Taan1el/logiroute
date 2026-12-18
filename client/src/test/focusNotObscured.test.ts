// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = fs.readFileSync(path.resolve(import.meta.dirname, '../App.css'), 'utf8').replace(/\r\n/g, '\n');

/** The text of the first @media block whose rules include the sticky status bar. */
function stickyStatusBlock(): string {
  const starts = [...css.matchAll(/@media \([^)]*\) \{\n/g)];
  for (const start of starts) {
    let depth = 1;
    let end = (start.index ?? 0) + start[0].length;
    while (depth > 0 && end < css.length) {
      if (css[end] === '{') depth += 1;
      if (css[end] === '}') depth -= 1;
      end += 1;
    }
    const block = css.slice(start.index, end);
    if (/\.statusbar \{[^}]*position: sticky/.test(block)) return block;
  }
  return '';
}

describe('focused controls stay visible', () => {
  it('has a sticky status bar only where the page itself scrolls, and pads scrolling below it', () => {
    const block = stickyStatusBlock();
    expect(block).not.toBe('');
    const padding = /html \{\s*scroll-padding-bottom: ([\d.]+)rem;/.exec(block);
    expect(padding, 'scroll-padding-bottom next to the sticky status bar').not.toBeNull();
    // Measured in a 390 px wide browser: status bar 76 px, toast 45 px and the gap between them 24 px.
    expect(Number(padding![1]) * 16).toBeGreaterThanOrEqual(76 + 24 + 45);
  });

  it('has no other sticky or fixed bar that could cover a focused control', () => {
    const covers = [...css.matchAll(/([^{}]+)\{[^}]*position: (sticky|fixed)/g)].map((match) => match[1].trim().split('\n').at(-1));
    expect(covers.sort()).toEqual(['.dialog-backdrop', '.statusbar', '.toast'].sort());
  });
});
