/** @jest-environment jsdom */
import { type App, type Component, MarkdownRenderer } from 'obsidian';

import { renderSuggestionMarkdown } from '@/features/chat/rendering/suggestionMarkdown';

const edit = {
  path: 'Geography/Ridge.md',
  before: '## Discovery\n- **1963** – ships surveyed [[Ocean|the sea]].',
  after: '## Discovery\n- **1963** – crews mapped [[Ocean|the sea]].',
};

describe('rendered note suggestions', () => {
  const app = {} as App;
  const component = {} as Component;
  let before: HTMLElement;
  let after: HTMLElement;

  beforeEach(() => {
    jest.clearAllMocks();
    before = document.createElement('div');
    after = document.createElement('div');
  });

  it('renders whole passages in note context then highlights words without flattening headings, lists or links', async () => {
    jest.mocked(MarkdownRenderer.render).mockImplementationOnce(async (_app, _, el) => {
      el.innerHTML = '<h2>Discovery</h2><ul><li><strong>1963</strong> – ships surveyed <a data-href="Ocean">the sea</a>.</li></ul>';
    }).mockImplementationOnce(async (_app, _, el) => {
      el.innerHTML = '<h2>Discovery</h2><ul><li><strong>1963</strong> – <em>crews</em> mapped <a data-href="Ocean">the sea</a>.</li></ul>';
    });
    expect(await renderSuggestionMarkdown(app, component, edit, before, after)).toBe(true);
    expect(MarkdownRenderer.render).toHaveBeenCalledWith(app, edit.before, before, edit.path, component);
    expect(MarkdownRenderer.render).toHaveBeenCalledWith(app, edit.after, after, edit.path, component);
    expect(before.querySelector('h2')?.textContent).toBe('Discovery');
    expect(before.querySelector('li strong')?.textContent).toBe('1963');
    expect(before.querySelector('.grimoire-diff-del')?.textContent).toContain('ships');
    expect(after.querySelector('em .grimoire-diff-ins')?.textContent).toBe('crews');
    expect(after.querySelector('a')?.dataset.href).toBe('Ocean');
    expect(after.querySelector('a')?.textContent).toBe('the sea');
    expect(after.querySelector('a .grimoire-diff-ins')).toBeNull();
    expect(after.textContent).not.toContain('**');
  });

  it('keeps highlights in the preview document when rendered in another window', async () => {
    const frame = document.body.appendChild(document.createElement('iframe'));
    try {
      const doc = frame.contentDocument!;
      const preview = doc.createElement('div');
      const render = async (_app: App, source: string, el: HTMLElement) => { el.textContent = source; };
      jest.mocked(MarkdownRenderer.render).mockImplementationOnce(render).mockImplementationOnce(render);
      expect(await renderSuggestionMarkdown(app, component, { ...edit, before: 'old', after: 'new' }, before, preview)).toBe(true);
      expect(preview.querySelector('.grimoire-diff-ins')?.ownerDocument).toBe(doc);
      expect(preview.textContent).toBe('new');
    } finally {
      frame.remove();
    }
  });

  it('tracks multiple edits in one text node and leaves surrounding words intact', async () => {
    const text = { ...edit, before: 'old and cold and slow', after: 'new and warm and fast' };
    const render = async (_app: App, source: string, el: HTMLElement) => { el.textContent = source; };
    jest.mocked(MarkdownRenderer.render).mockImplementationOnce(render).mockImplementationOnce(render);
    expect(await renderSuggestionMarkdown(app, component, text, before, after)).toBe(true);
    expect(Array.from(after.querySelectorAll('.grimoire-diff-ins'), el => el.textContent)).toEqual(['new', 'warm', 'fast']);
    expect(before.textContent).toBe(text.before);
    expect(after.textContent).toBe(text.after);
  });

  it('falls back to source when an alias hides a changed link destination', async () => {
    const link = { ...edit, before: '[[A|sea]]', after: '[[B|sea]]' };
    jest.mocked(MarkdownRenderer.render).mockImplementationOnce(async (_app, _, el) => {
      el.innerHTML = '<a data-href="A">sea</a>';
    }).mockImplementationOnce(async (_app, _, el) => {
      el.innerHTML = '<a data-href="B">sea</a>';
    });
    expect(await renderSuggestionMarkdown(app, component, link, before, after)).toBe(false);
  });

  it('keeps embeds and executable fences out of a proposed edit preview', async () => {
    for (const text of ['![[other.md]]', '![image](https://example.com/image.png)', '```dataviewjs\ncode\n```']) {
      expect(await renderSuggestionMarkdown(app, component, { ...edit, after: text }, before, after)).toBe(false);
    }
    expect(MarkdownRenderer.render).not.toHaveBeenCalled();
  });

  it('can show a deletion without rendering an empty replacement', async () => {
    jest.mocked(MarkdownRenderer.render).mockImplementationOnce(async (_app, _, el) => { el.textContent = 'Old'; });
    expect(await renderSuggestionMarkdown(app, component, { ...edit, before: 'Old', after: '' }, before)).toBe(true);
    expect(before.querySelector('.grimoire-diff-del')?.textContent).toBe('Old');
    expect(MarkdownRenderer.render).toHaveBeenCalledTimes(1);
  });
});
