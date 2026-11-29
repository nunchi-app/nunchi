// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { h, setAttrs } from './dom';

describe('h', () => {
  it('skips false, null, undefined and empty-string children', () => {
    const el = h('p', {}, false, null, undefined, '', 'text');
    expect(el.childNodes).toHaveLength(1);
    expect(el.textContent).toBe('text');
  });

  it('adds text as text, never as HTML', () => {
    expect(h('p', {}, '<b>hi</b>').innerHTML).toBe('&lt;b&gt;hi&lt;/b&gt;');
  });
});

describe('setAttrs', () => {
  it('writes true as an empty attribute and removes false and undefined', () => {
    const el = h('input', { hidden: true, title: 'x' });
    expect(el.getAttribute('hidden')).toBe('');
    setAttrs(el, { hidden: false, title: undefined });
    expect(el.hasAttribute('hidden')).toBe(false);
    expect(el.hasAttribute('title')).toBe(false);
  });
});
