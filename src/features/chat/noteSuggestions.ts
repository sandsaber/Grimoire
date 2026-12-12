import type { App } from 'obsidian';
import { MarkdownView } from 'obsidian';

import { isPathInExcludedFolder } from '../../core/context/exclusions';
import { getVaultPath, isPathWithinVault } from '../../utils/path';

export interface NoteSuggestion {
  path: string;
  before: string;
  after: string;
}

function isNotePath(path: string): boolean {
  return path.trim() === path && /\.md$/iu.test(path)
    && !/[\\:\p{Cc}\p{Cf}]/u.test(path)
    && path.split('/').every(part => part.length > 0 && !part.startsWith('.'));
}

function parseEdit(body: string): NoteSuggestion | null {
  try {
    const value: unknown = JSON.parse(body);
    if (!value || typeof value !== 'object' || !('path' in value) || !('before' in value) || !('after' in value)) return null;
    const { path, before, after } = value;
    if (typeof path !== 'string' || !isNotePath(path)
      || typeof before !== 'string' || !before.trim()
      || typeof after !== 'string' || before === after) return null;
    return { path, before, after };
  } catch {
    return null;
  }
}

// Walk outer fences so a quoted example inside a longer Markdown fence stays inert.
export function parseNoteSuggestions(markdown: string): (string | NoteSuggestion)[] {
  if (!markdown.includes('```grimoire-edit')) return [markdown];
  const parts: (string | NoteSuggestion)[] = [];
  let start = 0;
  let open: { marker: string; start: number; body: number; edit: boolean } | undefined;
  for (const fence of markdown.matchAll(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)(?:\r?\n|$)/gmu)) {
    const [line, marker, info] = fence;
    const end = fence.index + line.length;
    if (!open) {
      open = { marker, start: fence.index, body: end, edit: marker === '```' && info.trim() === 'grimoire-edit' };
    } else if (marker.startsWith(open.marker) && !info.trim()) {
      if (open.edit) {
        const edit = parseEdit(markdown.slice(open.body, fence.index));
        if (edit) {
          if (start < open.start) parts.push(markdown.slice(start, open.start));
          parts.push(edit);
          start = end;
        }
      }
      open = undefined;
    }
  }
  if (start < markdown.length) parts.push(markdown.slice(start));
  return parts;
}

export class NoteConflict extends Error {}

function replacement(text: string, edit: NoteSuggestion) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const before = edit.before.replace(/\r?\n/g, eol);
  const after = edit.after.replace(/\r?\n/g, eol);
  const start = text.indexOf(before);
  if (!before.trim() || before === after || start < 0 || text.lastIndexOf(before) !== start) {
    throw new NoteConflict();
  }
  return { start, end: start + before.length, after };
}

export async function applyNoteSuggestion(app: App, edit: NoteSuggestion, excluded: string[]): Promise<void> {
  const { path } = edit;
  if (!isNotePath(path) || isPathInExcludedFolder(path, excluded)) throw new NoteConflict();
  const file = app.vault.getFileByPath(path);
  const root = getVaultPath(app);
  if (!file || file.path !== path || (root && !isPathWithinVault(path, root))) throw new NoteConflict();

  // An open editor may have newer text than the file. Keep its native undo history.
  for (const { view } of app.workspace.getLeavesOfType('markdown')) {
    if (!(view instanceof MarkdownView) || view.file !== file || view.getMode() !== 'source') continue;
    const editor = view.editor;
    const { start, end, after } = replacement(editor.getValue(), edit);
    editor.replaceRange(after, editor.offsetToPos(start), editor.offsetToPos(end));
    return;
  }

  await app.vault.process(file, text => {
    if (file.path !== path) throw new NoteConflict();
    const { start, end, after } = replacement(text, edit);
    return text.slice(0, start) + after + text.slice(end);
  });
}
