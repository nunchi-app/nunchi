// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { language } from '../core/languages';
import type { Message } from '../core/types';
import { speakerColor } from '../listen/present';
import { renderBubble, type BubbleContext } from './bubble';

const lang = language('en');

const msg = (over: Partial<Message> = {}): Message => ({
  id: '1',
  from: 'a',
  text: 'hello',
  translation: 'hi',
  status: 'done',
  ...over,
});

const ctx = (over: Partial<BubbleContext> = {}): BubbleContext => ({
  side: 'a',
  lang,
  otherCode: 'ko',
  onRetry: vi.fn(),
  onOpenSettings: vi.fn(),
  ...over,
});

const bubble = (message: Message, context: BubbleContext) => renderBubble(document.createElement('li'), message, context);

describe('speaker chips', () => {
  it("shows a chip on the owner's own voice line", () => {
    const li = bubble(
      msg({ from: 'a', speaker: 'S1:2' }),
      ctx({ speakers: { label: () => 'Speaker 2' } }),
    );
    expect(li.querySelector('.bubble__speaker')!.textContent).toBe('Speaker 2');
  });

  it('renders a read-only span when the half cannot rename', () => {
    const li = bubble(
      msg({ from: 'b', speaker: 'S1:2' }),
      ctx({ side: 'b', speakers: { label: () => '화자 2' } }),
    );
    const chip = li.querySelector<HTMLElement>('.bubble__speaker')!;
    expect(chip.tagName).toBe('SPAN');
    expect(chip.textContent).toBe('화자 2');
  });

  it('renders a button that renames when the half owns the conversation', () => {
    const onRename = vi.fn();
    const li = bubble(
      msg({ from: 'b', speaker: 'S1:2' }),
      ctx({ speakers: { label: () => 'Speaker 2', onRename } }),
    );
    const chip = li.querySelector<HTMLButtonElement>('.bubble__speaker')!;
    expect(chip.tagName).toBe('BUTTON');
    chip.click();
    expect(onRename).toHaveBeenCalledWith('S1:2');
  });

  it('colours the chip with the speaker key’s stable colour class', () => {
    const li = bubble(
      msg({ from: 'a', speaker: 'S1:3' }),
      ctx({ speakers: { label: () => 'Speaker 3' } }),
    );
    const chip = li.querySelector('.bubble__speaker')!;
    expect(chip.classList.contains(`bubble__speaker--c${speakerColor('S1:3')}`)).toBe(true);
  });

  it('leaves lines without a speaker unchanged', () => {
    const li = bubble(msg({ from: 'a' }), ctx({ speakers: { label: () => 'Speaker 2' } }));
    expect(li.querySelector('.bubble__speaker')).toBeNull();
  });
});
