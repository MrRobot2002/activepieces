import { describe, expect, it } from 'vitest';

import { batchScrollEdges } from '@/app/routes/chat-with-ai/components/chat-ui/batch-scroll-edges';

describe('batchScrollEdges', () => {
  it('shows no fade when everything fits', () => {
    expect(
      batchScrollEdges({ scrollLeft: 0, clientWidth: 400, scrollWidth: 400 }),
    ).toEqual({ start: false, end: false });
  });

  it('fades only the end at the start of an overflowing table', () => {
    expect(
      batchScrollEdges({ scrollLeft: 0, clientWidth: 400, scrollWidth: 800 }),
    ).toEqual({ start: false, end: true });
  });

  it('fades both sides in the middle and only the start at the end', () => {
    expect(
      batchScrollEdges({ scrollLeft: 200, clientWidth: 400, scrollWidth: 800 }),
    ).toEqual({ start: true, end: true });
    expect(
      batchScrollEdges({ scrollLeft: 400, clientWidth: 400, scrollWidth: 800 }),
    ).toEqual({ start: true, end: false });
  });

  it('treats a sub-pixel gap at the end as the end', () => {
    expect(
      batchScrollEdges({
        scrollLeft: 399.5,
        clientWidth: 400,
        scrollWidth: 800,
      }).end,
    ).toBe(false);
  });
});
