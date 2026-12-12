import { type App, type Component, MarkdownRenderer } from 'obsidian';

import { computeDiff, type DiffOp } from '../../../shared/components/inlineDiff';
import type { NoteSuggestion } from '../noteSuggestions';

interface Passage {
  text: string;
  nodes: { node: Text; start: number }[];
}

// Keep inline markup inside a word, but never join the end of one list item to the next.
function readPassage(root: HTMLElement): Passage {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Passage['nodes'] = [];
  let text = '';
  let previous: Element | null = null;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement;
    if (!parent || parent.closest('[aria-hidden="true"], .list-bullet, .heading-collapse-indicator')) continue;
    const block = parent.closest('p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote, div');
    if (text && block !== previous) text += '\n';
    previous = block;
    nodes.push({ node, start: text.length });
    text += node.data;
  }
  return { text, nodes };
}

function highlight(passage: Passage, ops: DiffOp[], kind: 'delete' | 'insert'): void {
  let offset = 0;
  let index = 0;
  for (const op of ops) {
    if (op.type === 'equal') {
      offset += op.text.length;
      continue;
    }
    if (op.type !== kind) continue;
    const end = offset + op.text.length;
    while (index < passage.nodes.length) {
      const entry = passage.nodes[index];
      const { node, start } = entry;
      if (start >= end) break;
      const limit = start + node.length;
      if (limit > offset) {
        const part = offset > start ? node.splitText(offset - start) : node;
        if (limit > end) {
          entry.node = part.splitText(end - Math.max(start, offset));
          entry.start = end;
        }
        const span = node.ownerDocument.createElement('span');
        span.className = kind === 'delete' ? 'grimoire-diff-del' : 'grimoire-diff-ins';
        part.replaceWith(span);
        span.appendChild(part);
      }
      if (limit > end) break;
      index++;
    }
    offset = end;
  }
}

function changedLinkTarget(before: HTMLElement, after: HTMLElement): boolean {
  const targets = new Map<string, string>();
  for (const link of before.querySelectorAll('a')) {
    targets.set(link.textContent, link.dataset.href ?? link.getAttribute('href') ?? '');
  }
  return Array.from(after.querySelectorAll('a')).some(link => targets.has(link.textContent)
    && targets.get(link.textContent) !== (link.dataset.href ?? link.getAttribute('href') ?? ''));
}

export async function renderSuggestionMarkdown(
  app: App,
  component: Component,
  edit: NoteSuggestion,
  before: HTMLElement,
  after?: HTMLElement,
): Promise<boolean> {
  // A proposal must not activate embeds, HTML or third-party code block processors.
  if ([edit.before, edit.after].some(text => /!\[|<\/?[a-z][^>]*>|^\s*(?:`{3,}|~{3,}|---$)|%%/imu.test(text))) return false;

  try {
    await MarkdownRenderer.render(app, edit.before, before, edit.path, component);
    if (after) await MarkdownRenderer.render(app, edit.after, after, edit.path, component);
    const original = readPassage(before);
    const revised = after ? readPassage(after) : { text: '', nodes: [] };
    if (!original.text.trim() || (after && !revised.text.trim())
      || original.text.trim() === revised.text.trim()
      || (after && changedLinkTarget(before, after))) return false;

    const ops = computeDiff(original.text, revised.text);
    highlight(original, ops, 'delete');
    if (after) highlight(revised, ops, 'insert');
    return true;
  } catch {
    // Either version can fail to render. Use source for both so they remain comparable.
    return false;
  }
}
