import { findClaudeTurnAnswer } from '@/providers/claude/execution/ClaudeTranscriptRecovery';

const sessionId = 'session-1';
function user(uuid: string, parentUuid: string | null) {
  return { type: 'user', sessionId, uuid, parentUuid, message: { role: 'user', content: 'Continue' } };
}
function answer(uuid: string, parentUuid: string, text: string) {
  return {
    type: 'assistant', sessionId, uuid, parentUuid,
    message: { id: `msg-${uuid}`, role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text }] },
  };
}
function stop(uuid: string, parentUuid: string) {
  return { type: 'system', subtype: 'stop_hook_summary', sessionId, uuid, parentUuid, preventedContinuation: false };
}

describe('Claude transcript recovery', () => {
  const first = user('first', null);
  const second = user('second', 'first');
  const a = answer('a', 'first', 'First answer');
  const b = answer('b', 'second', 'Second answer');
  const stopA = stop('stop-a', 'a');
  const stopB = stop('stop-b', 'b');

  it('attributes interleaved replies to their input UUIDs, including a late first answer', () => {
    const rows = [first, second, b, stopB, a, stopA];
    expect(findClaudeTurnAnswer(rows, sessionId, 'second')?.text).toBe('Second answer');
    expect(findClaudeTurnAnswer(rows, sessionId, 'first')?.text).toBe('First answer');
    expect(findClaudeTurnAnswer([first, second, a, stopA], sessionId, 'second')).toBeUndefined();
  });

  it('requires an unambiguous completed reply in the same main-session chain', () => {
    for (const rows of [
      [first, a], [first, a, { ...stopA, preventedContinuation: true }],
      [first, { ...a, isSidechain: true }, stopA], [first, { ...a, sessionId: 'other' }, stopA],
      [first, a, stopA, answer('fork', 'first', 'alternate'), stop('other-stop', 'fork')],
      [first, a, stopA, answer('continuation', 'stop-a', 'still working')],
      [first, { ...a, message: { ...a.message, stop_reason: 'tool_use' } }, stopA],
      [first, a, { ...a, parentUuid: 'second' }, stopA],
    ]) {
      expect(findClaudeTurnAnswer(rows, sessionId, 'first')).toBeUndefined();
    }
  });

  it('follows tool-result ancestry past a parallel bookkeeping branch', () => {
    const tool = { ...a, message: { ...a.message, stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: 'tool' }] } };
    const reply = { ...user('reply', 'a'), message: { role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'tool', content: 'tool output' }] } };
    const side = { ...reply, uuid: 'parallel' };
    const attachment = { type: 'attachment', sessionId, uuid: 'attachment', parentUuid: 'parallel' };
    const final = answer('final', 'reply', 'After tools');
    expect(findClaudeTurnAnswer([first, tool, reply, side, attachment, final, stop('stop', 'final')], sessionId, 'first')?.text)
      .toBe('After tools');
  });
});
