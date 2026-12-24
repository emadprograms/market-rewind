/** Shortcuts keep working after you click the time slider or pick a speed. */
import { describe, it, expect } from 'vitest';
import { controlKeepsKey } from '../../src/hooks/useKeyboardShortcuts';

const el = (tag: string, type?: string) => {
  const e = document.createElement(tag);
  if (type) (e as HTMLInputElement).type = type;
  return e;
};
const key = (k: string, mods: { altKey?: boolean; ctrlKey?: boolean } = {}) => ({ key: k, altKey: false, ctrlKey: false, ...mods });

describe('controlKeepsKey', () => {
  it('text boxes keep every key', () => {
    for (const box of [el('input', 'text'), el('input', 'number'), el('textarea')]) {
      expect(controlKeepsKey(box, key('q', { altKey: true }))).toBe(true);
      expect(controlKeepsKey(box, key('Escape'))).toBe(true);
    }
  });
  it('a slider keeps only the keys that move it', () => {
    const slider = el('input', 'range');
    expect(controlKeepsKey(slider, key('ArrowLeft'))).toBe(true);
    expect(controlKeepsKey(slider, key('j', { altKey: true }))).toBe(false);
    expect(controlKeepsKey(slider, key('Escape'))).toBe(false);
  });
  it('a dropdown lets Escape and Alt shortcuts through', () => {
    const select = el('select');
    expect(controlKeepsKey(select, key('1'))).toBe(true);
    expect(controlKeepsKey(select, key('q', { altKey: true }))).toBe(false);
    expect(controlKeepsKey(select, key('Escape'))).toBe(false);
  });
  it('other elements keep nothing', () => expect(controlKeepsKey(el('button'), key('q'))).toBe(false));
});
