import { createHash } from 'node:crypto';

import type { App, Component } from 'obsidian';
import { setIcon } from 'obsidian';

import { t } from '../../../i18n/i18n';
import { computeDiff } from '../../../shared/components/inlineDiff';
import { applyNoteSuggestion, NoteConflict, type NoteSuggestion } from '../noteSuggestions';
import { renderSuggestionMarkdown } from './suggestionMarkdown';

const HISTORY_KEY = 'grimoire:note-suggestions';
type Decision = 'applied' | 'rejected';

// The same pending insertion can be visible in several tabs before the vault write finishes.
const pending = new WeakMap<App, Map<string, Promise<void>>>();

// Vault-local UI state only. Don't persist a second copy of the proposed text or its path.
function recentDecisions(app: App): Record<string, Decision> {
  try {
    const values: unknown = app.loadLocalStorage(HISTORY_KEY);
    if (values && typeof values === 'object' && !Array.isArray(values)) {
      return values as Record<string, Decision>;
    }
  } catch {
    // The local UI cache can be unavailable in a restricted window.
  }
  return {};
}

export async function renderNoteSuggestion(
  parent: HTMLElement,
  app: App,
  excludedFolders: () => string[],
  messageId: string,
  edit: NoteSuggestion,
  markdownComponent?: Component,
): Promise<void> {
  const key = createHash('sha256').update(JSON.stringify([messageId, edit])).digest('hex');
  const card = parent.createDiv({ cls: 'grimoire-suggestion', attr: { role: 'group', 'aria-label': edit.path } });
  const title = card.createDiv({ cls: 'grimoire-suggestion-title' });
  setIcon(title.createSpan({ attr: { 'aria-hidden': 'true' } }), 'file-pen-line');
  title.createSpan({ text: edit.path });
  const row = (sign: string) => {
    const el = card.createDiv({ cls: 'grimoire-suggestion-row' });
    el.createSpan({ cls: 'grimoire-suggestion-sign', text: sign });
    return el.createDiv({ attr: { dir: 'auto' } });
  };
  const before = row('−');
  const after = edit.after ? row('+') : undefined;
  if (markdownComponent && await renderSuggestionMarkdown(app, markdownComponent, edit, before, after)) {
    card.addClass('grimoire-suggestion--rendered');
  } else {
    before.empty();
    after?.empty();
    for (const op of computeDiff(edit.before, edit.after)) {
      if (op.type === 'equal') {
        before.appendText(op.text);
        after?.appendText(op.text);
      } else if (op.type === 'delete') {
        before.createSpan({ cls: 'grimoire-diff-del', text: op.text });
      } else {
        after?.createSpan({ cls: 'grimoire-diff-ins', text: op.text });
      }
    }
  }

  const footer = card.createDiv({ cls: 'grimoire-suggestion-actions' });
  const status = footer.createSpan({ attr: { role: 'status' } });
  const settled = (decision: Decision) => {
    footer.empty();
    status.setText(t(`chat.ui.suggestion.${decision}`));
    footer.appendChild(status);
  };
  const existing = recentDecisions(app)[key];
  if (existing === 'applied' || existing === 'rejected') return settled(existing);

  const button = (action: 'apply' | 'reject', icon: string) => {
    const el = footer.createEl('button', { cls: `grimoire-suggestion-${action}`, attr: { type: 'button' } });
    if (action === 'apply') el.addClass('grimoire-primary-action');
    setIcon(el.createSpan({ attr: { 'aria-hidden': 'true' } }), icon);
    el.createSpan({ text: t(`chat.ui.suggestion.${action}`) });
    return el;
  };
  const reject = button('reject', 'x');
  const apply = button('apply', 'check');
  const finish = (decision: Decision) => {
    settled(decision);
    const entries = Object.entries(recentDecisions(app)).slice(-255);
    try {
      app.saveLocalStorage(HISTORY_KEY, { ...Object.fromEntries(entries), [key]: decision });
    } catch {
      // Storage quota must not turn a successful edit into a retry.
    }
  };
  const decide = async (choice: Decision) => {
    if (apply.disabled) return;
    const previous = recentDecisions(app)[key];
    if (previous === 'applied' || previous === 'rejected') return settled(previous);

    const writes = pending.get(app) ?? new Map<string, Promise<void>>();
    let write = writes.get(key);
    if (!write && choice === 'rejected') return finish(choice);
    apply.disabled = reject.disabled = true;
    if (!write) {
      write = applyNoteSuggestion(app, edit, excludedFolders());
      writes.set(key, write);
      pending.set(app, writes);
    }
    try {
      await write;
      finish('applied');
    } catch (error) {
      status.setText(t(error instanceof NoteConflict ? 'chat.ui.suggestion.conflict' : 'chat.ui.suggestion.failed'));
      apply.disabled = reject.disabled = false;
    } finally {
      writes.delete(key);
    }
  };
  reject.addEventListener('click', () => { void decide('rejected'); });
  apply.addEventListener('click', () => { void decide('applied'); });
}
