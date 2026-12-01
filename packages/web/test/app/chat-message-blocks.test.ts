import { describe, expect, it } from 'vitest';

import {
  buildMessageBlocks,
  countFailedReceipts,
  isCardGroupOpenByDefault,
  OutcomeCardBlock,
} from '@/app/routes/chat-with-ai/lib/message-blocks';
import { ToolCallMeta } from '@/features/chat/lib/chat-store';
import { ChatUIMessage } from '@/features/chat/lib/chat-types';

describe('buildMessageBlocks batch progress', () => {
  it('shows live progress while streaming and pending', () => {
    const { blocks } = build({ state: 'input-available', isStreaming: true });
    expect(blocks.map((b) => b.kind)).toContain('batch-progress');
    expect(blocks.map((b) => b.kind)).not.toContain('card-skeleton');
  });

  it('shows the failed skeleton on output-error, not live progress', () => {
    const { blocks } = build({ state: 'output-error', isStreaming: true });
    expect(blocks.map((b) => b.kind)).not.toContain('batch-progress');
    expect(skeletonPhase(blocks)).toBe('failed');
  });

  it('shows a stopped batch card when the stream ended without output', () => {
    const { blocks } = build({ state: 'input-available', isStreaming: false });
    const batch = blocks.find((b) => b.kind === 'batch-progress');
    expect(batch?.kind === 'batch-progress' && batch.stopped).toBe(true);
    expect(blocks.map((b) => b.kind)).not.toContain('card-skeleton');
  });

  it('does not mark live progress as stopped', () => {
    const { blocks } = build({ state: 'input-available', isStreaming: true });
    const batch = blocks.find((b) => b.kind === 'batch-progress');
    expect(batch?.kind === 'batch-progress' && batch.stopped).toBe(false);
  });

  it('shows the failed skeleton for a batch that errored after the stream ended', () => {
    const { blocks } = build({ state: 'output-error', isStreaming: false });
    expect(blocks.map((b) => b.kind)).not.toContain('batch-progress');
    expect(skeletonPhase(blocks)).toBe('failed');
  });

  it('shows no skeleton for a finished stream with no batch history', () => {
    const { blocks } = build({
      state: 'output-error',
      isStreaming: false,
      withBatchMeta: false,
    });
    expect(blocks.map((b) => b.kind)).not.toContain('card-skeleton');
  });
});

describe('countFailedReceipts', () => {
  it('counts only failed action receipts', () => {
    expect(
      countFailedReceipts({
        cards: [
          { kind: 'action-receipt', toolCallId: 'a' },
          { kind: 'action-receipt', toolCallId: 'b' },
          { kind: 'image', toolCallId: 'c' },
        ],
        toolCallMeta: {
          a: receipt('failed'),
          b: receipt('done'),
          c: receipt('failed'),
        },
      }),
    ).toBe(1);
  });

  it('ignores cards without a receipt', () => {
    expect(
      countFailedReceipts({
        cards: [{ kind: 'action-receipt', toolCallId: 'a' }],
        toolCallMeta: {},
      }),
    ).toBe(0);
  });
});

describe('isCardGroupOpenByDefault', () => {
  const cards: OutcomeCardBlock[] = [
    { kind: 'action-receipt', toolCallId: 'a' },
    { kind: 'action-receipt', toolCallId: 'b' },
  ];

  it('opens when any receipt failed', () => {
    expect(
      isCardGroupOpenByDefault({
        cards,
        toolCallMeta: { a: receipt('done'), b: receipt('failed') },
      }),
    ).toBe(true);
  });

  it('stays closed when all receipts are done', () => {
    expect(
      isCardGroupOpenByDefault({
        cards,
        toolCallMeta: { a: receipt('done'), b: receipt('done') },
      }),
    ).toBe(false);
  });
});

function build({
  state,
  isStreaming,
  withBatchMeta = true,
}: {
  state: 'input-available' | 'output-error';
  isStreaming: boolean;
  withBatchMeta?: boolean;
}) {
  const parts = [
    {
      type: 'tool-ap_execute_action',
      toolCallId: 't1',
      state,
      input: {
        pieceName: '@activepieces/piece-gmail',
        actionName: 'gmail_send_email',
        items: [{ to: 'a@b.c' }],
      },
      ...(state === 'output-error' ? { errorText: 'boom' } : {}),
    },
  ] as unknown as ChatUIMessage['parts'];
  return buildMessageBlocks({
    parts,
    isStreaming,
    toolCallMeta: (withBatchMeta
      ? {
          t1: {
            batchProgress: {
              label: 'Sending',
              total: 40,
              completed: 23,
              succeeded: 23,
              failed: 0,
              done: false,
              results: [],
            },
          },
        }
      : {}) as unknown as Record<string, ToolCallMeta>,
    claimedBuildIds: new Set(),
  });
}

function skeletonPhase(blocks: ReturnType<typeof build>['blocks']) {
  const skeleton = blocks.find((b) => b.kind === 'card-skeleton');
  return skeleton?.kind === 'card-skeleton' ? skeleton.phase : undefined;
}

function receipt(status: 'done' | 'failed'): ToolCallMeta {
  return { actionReceipt: { status } } as unknown as ToolCallMeta;
}
