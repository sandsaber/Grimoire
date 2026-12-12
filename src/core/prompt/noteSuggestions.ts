import type { PreparedChatTurn } from '../runtime/types';

const instruction = [
  '<note_suggestions>',
  'Safe mode for this turn: for text edits to existing Markdown notes, propose replacements in your reply. Do not write those changes with tools.',
  'In any language, treat general requests for improvements to a note as requests for concrete suggested edits, even when no format is specified. Use the current note if no other target is named.',
  'Respect requests for analysis only. For edits, keep the language of the original passage unless the user asks for a translation. Explain changes in the language of the conversation.',
  'Read the relevant note first. For each independent passage, output a standalone fenced block like this:',
  '```grimoire-edit',
  '{"path":"Folder/Note.md","before":"exact unique passage","after":"revised passage"}',
  '```',
  'Use valid JSON, escape newlines, and use the exact vault-relative path. Group related edits in one passage. Include enough unchanged context for a unique match. For an insertion include an existing anchor in both strings.',
  'Finish your reply normally. The user can apply or reject each block later. Do not claim the edit was applied or wait for approval.',
  '</note_suggestions>',
].join('\n');

export function withNoteSuggestions(turn: PreparedChatTurn): PreparedChatTurn {
  const { request } = turn;
  if (!request.suggestNoteEdits || turn.isCompact || request.orchestratorMode || /^\s*\//u.test(request.text)) return turn;

  // Some adapters send the encoded prompt, others assemble native blocks from the request.
  // Keep the instruction out of the stored user message and queued input.
  return {
    ...turn,
    request: { ...request, text: request.text + '\n\n' + instruction },
    prompt: turn.prompt + '\n\n' + instruction,
  };
}
