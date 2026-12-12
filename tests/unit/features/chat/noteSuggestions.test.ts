import { createMockEl } from '@test/helpers/mockElement';
import { type App, MarkdownView } from 'obsidian';

import { withNoteSuggestions } from '@/core/prompt/noteSuggestions';
import { applyNoteSuggestion, parseNoteSuggestions } from '@/features/chat/noteSuggestions';
import { renderNoteSuggestion } from '@/features/chat/rendering/NoteSuggestion';
import { extractUserQuery } from '@/utils/context';

const edit = { path: 'Book/One.md', before: 'The old door', after: 'The blue door' };
const fence = ['```grimoire-edit', JSON.stringify(edit), '```'].join('\n');

function harness(content = 'The old door opened.') {
  const file = { path: edit.path };
  const process = jest.fn(async (_file, update) => { content = update(content); });
  let storage: unknown;
  const app = {
    vault: { getFileByPath: (path: string) => path === file.path ? file : null, process },
    workspace: { getLeavesOfType: () => [] },
    loadLocalStorage: () => storage,
    saveLocalStorage: (_key: string, value: unknown) => { storage = value; },
  } as unknown as App;
  return { app, file, process, content: () => content };
}

describe('Safe note suggestions', () => {
  it('instructs both prompt and request encoders without altering the transcript or commands', () => {
    const turn = { request: { text: 'Revise', suggestNoteEdits: true }, prompt: 'Revise', persistedContent: 'Revise', isCompact: false, mcpMentions: new Set<string>() };
    const prepared = withNoteSuggestions(turn);
    expect(prepared.prompt).toContain('grimoire-edit');
    expect(prepared.request.text).toContain('grimoire-edit');
    expect(extractUserQuery(prepared.prompt)).toBe('Revise');
    expect(prepared.persistedContent).toBe('Revise');
    expect(withNoteSuggestions({ ...turn, request: { text: 'Revise' } }).prompt).toBe('Revise');
    expect(withNoteSuggestions({ ...turn, isCompact: true }).prompt).toBe('Revise');
    expect(withNoteSuggestions({ ...turn, request: { ...turn.request, text: '/help' } }).prompt).toBe('Revise');
  });

  it.each(['Suggest improvements', 'Предложи улучшения', 'Soovita parandusi', '改善点を提案して'])(
    'requests concrete edits for general feedback regardless of language (%s)', text => {
      const prepared = withNoteSuggestions({
        request: { text, suggestNoteEdits: true }, prompt: text, persistedContent: text,
        isCompact: false, mcpMentions: new Set<string>(),
      });
      expect(prepared.prompt).toContain('general requests for improvements');
      expect(prepared.prompt).toContain('language of the original passage');
      expect(prepared.request.text).toContain('grimoire-edit');
      expect(prepared.persistedContent).toBe(text);
    },
  );

  it('keeps prose in order and ignores malformed, nested and incomplete examples', () => {
    expect(parseNoteSuggestions('Intro\n' + fence + '\nThen\n' + fence)).toEqual(['Intro\n', edit, 'Then\n', edit]);
    for (const text of [fence.slice(0, -3), fence.replace('before', 'missing'), '````md\n' + fence + '\n````']) {
      expect(parseNoteSuggestions(text)).toEqual([text]);
    }
  });

  it('only replaces one unchanged passage and preserves other edits, literal dollars and CRLF', async () => {
    const h = harness('Other changes\r\nThe old door\r\nopened.');
    await applyNoteSuggestion(h.app, { ...edit, before: 'The old door\nopened.', after: '$&\nclosed.' }, []);
    expect(h.content()).toBe('Other changes\r\n$&\r\nclosed.');
  });

  it.each(['Changed text', 'The old door and The old door', 'aaaa'])('refuses missing or ambiguous text in %s', async text => {
    const h = harness(text);
    await expect(applyNoteSuggestion(h.app, text === 'aaaa' ? { ...edit, before: 'aaa' } : edit, [])).rejects.toThrow();
    expect(h.content()).toBe(text);
  });

  it('does not access excluded, hidden, absolute or non-note paths', async () => {
    const h = harness();
    for (const path of ['Book/One.md', '.obsidian/x.md', 'a/../x.md', '/tmp/x.md', 'C:/x.md', 'script.js']) {
      await expect(applyNoteSuggestion(h.app, { ...edit, path }, ['Book'])).rejects.toThrow();
    }
    expect(h.process).not.toHaveBeenCalled();
  });

  it('renders the proposal without writing and applies it only on a click', async () => {
    const h = harness();
    const el = createMockEl();
    await renderNoteSuggestion(el, h.app, () => [], 'm1', edit);
    expect(el.querySelector('.grimoire-diff-del')?.textContent).toBe('old');
    expect(el.querySelector('.grimoire-diff-ins')?.textContent).toBe('blue');
    expect(h.process).not.toHaveBeenCalled();
    const button = el.querySelector('.grimoire-suggestion-apply')!;
    button.click();
    button.click();
    await Promise.resolve();
    expect(h.process).toHaveBeenCalledTimes(1);
    expect(h.content()).toBe('The blue door opened.');
  });

  it('edits the current buffer as one undoable change instead of overwriting unsaved typing', async () => {
    const h = harness();
    const editor = { getValue: () => 'Draft: The old door', offsetToPos: (n: number) => ({ line: 0, ch: n }), replaceRange: jest.fn() };
    const view = Object.assign(Object.create(MarkdownView.prototype), { file: h.file, editor, getMode: () => 'source' });
    h.app.workspace.getLeavesOfType = jest.fn().mockReturnValue([{ view }]);
    await applyNoteSuggestion(h.app, edit, []);
    expect(editor.replaceRange).toHaveBeenCalledWith('The blue door', { line: 0, ch: 7 }, { line: 0, ch: 19 });
    expect(h.process).not.toHaveBeenCalled();
  });

  it('cannot apply one insertion twice from two tabs or when reopening the reply', async () => {
    const h = harness();
    const insertion = { ...edit, after: edit.before + ' creaked.' };
    const draw = async () => {
      const el = createMockEl();
      await renderNoteSuggestion(el, h.app, () => [], 'm1', insertion);
      return el;
    };
    const first = await draw();
    const other = await draw();
    first.querySelector('.grimoire-suggestion-apply')!.click();
    other.querySelector('.grimoire-suggestion-apply')!.click();
    await new Promise(resolve => window.setTimeout(resolve, 0));
    expect(h.process).toHaveBeenCalledTimes(1);
    expect((await draw()).querySelector('.grimoire-suggestion-apply')).toBeNull();
    other.querySelector('.grimoire-suggestion-reject')?.click();
    expect((await draw()).querySelector('.grimoire-suggestion-actions')?.children[0].textContent).toBe('Applied');
  });

  it('rejects locally without touching the note', async () => {
    const h = harness();
    const el = createMockEl();
    await renderNoteSuggestion(el, h.app, () => [], 'm1', edit);
    el.querySelector('.grimoire-suggestion-reject')!.click();
    expect(h.process).not.toHaveBeenCalled();
    expect(el.querySelector('.grimoire-suggestion-apply')).toBeNull();
  });
});
