import { ActionPreviewEvent } from '@activepieces/shared';
import { t } from 'i18next';
import { useCallback, useId, useRef, useState } from 'react';

import { TextWithTooltip } from '@/components/custom/text-with-tooltip';
import { Button } from '@/components/ui/button';
import { piecesHooks } from '@/features/pieces/hooks/pieces-hooks';
import { cn } from '@/lib/utils';

import { normalizePieceName } from '../lib/message-parsers';

import { CardEnter } from './chat-ui/card-enter';
import { cardMeta } from './chat-ui/card-meta';
import {
  StatusCard,
  StatusCardHeader,
  StatusCardTile,
} from './chat-ui/status-card';
import { KeyValueWell } from './chat-ui/value-well';

export function ActionPreviewCard(props: ActionPreviewCardProps) {
  return (
    <CardEnter animate>
      <ActionPreviewBody {...props} />
    </CardEnter>
  );
}

function ActionPreviewBody({
  preview,
  onRun,
  onCancel,
}: ActionPreviewCardProps) {
  const [submitted, setSubmitted] = useState(false);
  const submittedRef = useRef(false);
  const [showAll, setShowAll] = useState(false);
  const tableId = useId();
  const { summary } = piecesHooks.usePieceSummary({
    name: normalizePieceName(preview.pieceName),
  });

  const samples = preview.batchSamples ?? [];
  const totalCount = preview.batchCount ?? samples.length;
  const canExpand = preview.isBatch && samples.length > COLLAPSED_ROWS;
  const shownCount = showAll
    ? samples.length
    : Math.min(samples.length, COLLAPSED_ROWS);
  const showCount = preview.isBatch && totalCount > shownCount;
  const approveText = approveLabel(preview);
  const entries = Object.entries(preview.input).filter(
    ([key]) => key !== 'auth',
  );

  const submit = (action: () => void) => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitted(true);
    action();
  };

  return (
    <StatusCard className="chat-question-gradient-border border-transparent shadow-glow-primary motion-safe:animate-none">
      <StatusCardHeader
        tile={
          preview.pieceName ? (
            <StatusCardTile kind="app" summary={summary} />
          ) : undefined
        }
        title={
          preview.isBatch && preview.batchCount !== undefined
            ? t(
                '{actionDisplayName} · {count, plural, =1 {1 item} other {# items}}',
                {
                  actionDisplayName: preview.actionDisplayName,
                  count: preview.batchCount,
                },
              )
            : preview.actionDisplayName
        }
        meta={cardMeta.join([
          summary?.displayName,
          preview.connectionLabel,
          preview.taskTitle &&
            t('Asked by {taskTitle}', { taskTitle: preview.taskTitle }),
        ])}
      />

      {preview.isBatch
        ? samples.length > 0 && (
            <BatchTable samples={samples} open={showAll} contentId={tableId} />
          )
        : entries.length > 0 && (
            <KeyValueWell entries={entries} className="max-h-[50vh]" />
          )}

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-1">
        {showCount || canExpand ? (
          <div className="flex items-center gap-3">
            {showCount && (
              <span className="text-[13px] leading-5 text-gray-11">
                {t('{shown} of {total} items', {
                  shown: shownCount,
                  total: totalCount,
                })}
              </span>
            )}
            {canExpand && (
              <button
                type="button"
                aria-expanded={showAll}
                aria-controls={tableId}
                onClick={() => setShowAll((open) => !open)}
                className="rounded-sm text-sm font-medium text-accent-11 outline-none focus-visible:ring-1 focus-visible:ring-gray-8"
              >
                {showAll ? t('Show less') : t('Show all')}
              </button>
            )}
          </div>
        ) : (
          <span />
        )}
        <div className="ms-auto flex min-w-0 items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="shrink-0 px-3.5 font-normal"
            disabled={submitted}
            onClick={() => submit(onCancel)}
            type="button"
          >
            {t('Cancel')}
          </Button>
          <Button
            size="sm"
            className="min-w-0 px-3.5 font-medium"
            disabled={submitted}
            onClick={() => submit(onRun)}
            type="button"
          >
            <TextWithTooltip tooltipMessage={approveText}>
              <span className="block min-w-0">{approveText}</span>
            </TextWithTooltip>
          </Button>
        </div>
      </div>
    </StatusCard>
  );
}

function BatchTable({ samples, open, contentId }: BatchTableProps) {
  const columns = unionKeys(samples);
  const [heights, setHeights] = useState<TableHeights | null>(null);

  const measureRef = useCallback((node: HTMLDivElement | null) => {
    const table = node?.querySelector('table');
    if (!table) return;
    const measure = () => {
      const next = measureTable(table);
      setHeights((prev) =>
        prev && prev.folded === next.folded && prev.opened === next.opened
          ? prev
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(table);
    return () => observer.disconnect();
  }, []);

  const expandable = samples.length > COLLAPSED_ROWS;
  const maxHeight =
    expandable && heights
      ? open
        ? heights.opened
        : heights.folded
      : undefined;

  return (
    <div
      ref={measureRef}
      id={contentId}
      tabIndex={open ? 0 : undefined}
      className={cn(
        'overflow-x-hidden rounded-lg border border-gray-4 transition-[max-height] duration-(--dur-move) ease-(--ease-ap-out) outline-none focus-visible:ring-1 focus-visible:ring-gray-8 motion-reduce:transition-none',
        open ? 'overflow-y-auto' : 'overflow-y-hidden',
      )}
      style={{ maxHeight }}
    >
      <table className="w-full table-fixed border-separate border-spacing-0 text-sm">
        <colgroup>
          {columns.map((column, i) => (
            <col key={column} style={{ width: COLUMN_WIDTHS[i] }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column}
                scope="col"
                className="sticky top-0 z-10 truncate bg-gray-2 px-3 py-2.5 text-start text-[13px] leading-5 font-medium text-gray-11"
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {samples.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {columns.map((column) => {
                const text = cellText(row[column]);
                return (
                  <td
                    key={column}
                    className="border-t border-gray-4 px-3 py-2.5 text-gray-12"
                  >
                    <TextWithTooltip tooltipMessage={text}>
                      <div className="truncate">{text}</div>
                    </TextWithTooltip>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function measureTable(table: HTMLTableElement): TableHeights {
  const head = table.tHead?.offsetHeight ?? 0;
  const rows = Array.from(table.tBodies[0]?.rows ?? []).map(
    (row) => row.offsetHeight,
  );
  const sum = (heights: number[]) =>
    heights.reduce((total, height) => total + height, 0);
  const half = (rows[OPENED_ROWS] ?? 0) / 2;
  return {
    folded: head + sum(rows.slice(0, COLLAPSED_ROWS)) + BORDER_HEIGHT,
    opened: head + sum(rows.slice(0, OPENED_ROWS)) + half + BORDER_HEIGHT,
  };
}

function approveLabel(preview: ActionPreviewEvent): string {
  const title = preview.actionDisplayName;
  const isShortVerb =
    Boolean(preview.pieceName) &&
    title.length <= MAX_VERB_LENGTH &&
    !/[_:—]/.test(title);
  return isShortVerb ? title : t('Run');
}

function unionKeys(samples: Record<string, unknown>[]): string[] {
  const keys: string[] = [];
  for (const sample of samples) {
    for (const key of Object.keys(sample)) {
      if (key !== 'auth' && !keys.includes(key)) keys.push(key);
    }
  }
  return keys;
}

function cellText(value: unknown): string {
  if (value == null) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

const COLLAPSED_ROWS = 3;
const MAX_VERB_LENGTH = 24;
const OPENED_ROWS = 6;
const BORDER_HEIGHT = 2;
const COLUMN_WIDTHS = [
  'min(220px, 45%)',
  'min(110px, 27.5%)',
  'min(110px, 27.5%)',
];

type ActionPreviewCardProps = {
  preview: ActionPreviewEvent;
  onRun: () => void;
  onCancel: () => void;
};

type BatchTableProps = {
  samples: Record<string, unknown>[];
  open: boolean;
  contentId: string;
};

type TableHeights = { folded: number; opened: number };
