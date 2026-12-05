import { open } from 'node:fs/promises';

import { isRecord } from '../../../utils/records';
import { getSDKSessionPath } from '../history/sdkSessionPaths';

const MAX_TRANSCRIPT_BYTES = 16 * 1024 * 1024;

export interface ClaudeTranscriptAnswer {
  readonly text: string;
  readonly assistantUuid: string;
  readonly messageId: string;
}

/** Match JSONL tree edges. File order can interleave another input's reply. */
export function findClaudeTurnAnswer(
  rows: readonly unknown[], sessionId: string, userUuid: string,
): ClaudeTranscriptAnswer | undefined {
  const children = new Map<string, Record<string, unknown>[]>();
  const seen = new Set<string>();
  let root: Record<string, unknown> | undefined;
  for (const row of rows) {
    if (!isRecord(row) || row.sessionId !== sessionId || row.isSidechain || typeof row.uuid !== 'string') continue;
    if (seen.has(row.uuid)) return undefined;
    seen.add(row.uuid);
    if (row.uuid === userUuid) root = row;
    if (typeof row.parentUuid !== 'string') continue;
    // A real user input starts its own turn, even when it has the same text.
    if (row.type === 'user' && !isToolReply(row)) continue;
    const siblings = children.get(row.parentUuid) ?? [];
    siblings.push(row);
    children.set(row.parentUuid, siblings);
  }
  if (root?.type !== 'user' || root.isMeta || isToolReply(root) || !isRecord(root.message)
    || root.message.role !== 'user') return undefined;

  let current = root;
  let messageId: string | undefined;
  let parts: string[] = [];
  let confirmed: ClaudeTranscriptAnswer | undefined;
  while (true) {
    let next = children.get(current.uuid as string);
    if (!next?.length) return confirmed;
    if (next.length > 1) {
      // Parallel tool replies and attachment bookkeeping form sibling paths.
      // Only discard a side path if none of its descendants contains model work.
      next = next.filter(child => {
        const pending = [child];
        while (pending.length) {
          const entry = pending.pop()!;
          if (entry.type !== 'attachment' && !isToolReply(entry)) return true;
          for (const descendant of children.get(entry.uuid as string) ?? []) pending.push(descendant);
        }
        return false;
      });
    }
    if (next.length !== 1) return undefined;
    const row = next[0];
    if (row.type === 'assistant' && isRecord(row.message)) {
      confirmed = undefined;
      const msg = row.message;
      if (msg.role !== 'assistant' || typeof msg.id !== 'string' || !msg.id
        || msg.model === '<synthetic>' || row.isApiErrorMessage || row.error) return undefined;
      if (messageId !== msg.id) parts = [];
      messageId = msg.id;
      if (Array.isArray(msg.content)) {
        for (const block of msg.content) {
          if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
        }
      }
    } else if (row.type === 'system' && row.subtype === 'stop_hook_summary') {
      if (row.preventedContinuation === false && !row.stopReason && current.type === 'assistant'
        && isRecord(current.message) && current.message.stop_reason === 'end_turn' && messageId) {
        const text = parts.join('');
        if (text.trim() && text.trim() !== '(no content)') {
          confirmed = { text, assistantUuid: current.uuid as string, messageId };
        }
      } else {
        confirmed = undefined;
      }
    } else if (row.type !== 'system' || row.subtype !== 'turn_duration') {
      confirmed = undefined;
      messageId = undefined;
      parts = [];
    }
    current = row;
  }
}

function isToolReply(row: Record<string, unknown>): boolean {
  if (row.type !== 'user') return false;
  const content = isRecord(row.message) && row.message.content;
  return Array.isArray(content) && content.length > 0
    && content.every(block => isRecord(block) && block.type === 'tool_result');
}

export async function readClaudeTurnAnswer(
  vaultPath: string, configDir: string, sessionId: string, userUuid: string,
): Promise<ClaudeTranscriptAnswer | undefined> {
  const path = getSDKSessionPath(vaultPath, sessionId, { environment: { CLAUDE_CONFIG_DIR: configDir }, vaultPath });
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    const length = Math.min(size, MAX_TRANSCRIPT_BYTES);
    const bytes = Buffer.alloc(length);
    const { bytesRead } = await file.read(bytes, 0, length, size - length);
    if (bytesRead !== length) return undefined;
    const lines = bytes.toString('utf8').split('\n');
    if (size > length) lines.shift(); // The first ancestor may fall outside the bounded snapshot.
    const rows = lines.filter(line => line.trim()).map((line): unknown => JSON.parse(line));
    return findClaudeTurnAnswer(rows, sessionId, userUuid);
  } finally {
    await file.close();
  }
}
