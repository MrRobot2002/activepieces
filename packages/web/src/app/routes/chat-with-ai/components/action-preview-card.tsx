import { ActionPreviewEvent } from '@activepieces/shared';
import { t } from 'i18next';
import { MutableRefObject, useCallback, useId, useRef, useState } from 'react';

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
    <CardEnter>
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
  const scrollRef = useRef<HTMLDivElement | null>(null);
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
            <BatchTable
              samples={samples}
              open={showAll}
              contentId={tableId}
              scrollRef={scrollRef}
            />
          )
        : entries.length > 0 && (
            <KeyValueWell
              entries={entries}
              className="max-h-[min(50vh,24rem)]"
            />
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
                onClick={() => {
                  if (showAll && scrollRef.current) {
                    scrollRef.current.scrollTop = 0;
                  }
                  setShowAll((open) => !open);
                }}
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
            {approveText}
          </Button>
        </div>
      </div>
    </StatusCard>
  );
}

function BatchTable({ samples, open, contentId, scrollRef }: BatchTableProps) {
  const columns = unionKeys(samples);
  const [heights, setHeights] = useState<TableHeights | null>(null);

  const measureRef = useCallback(
    (node: HTMLDivElement | null) => {
      scrollRef.current = node;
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
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(measure);
      observer.observe(table);
      return () => observer.disconnect();
    },
    [scrollRef],
  );

  const expandable = samples.length > COLLAPSED_ROWS;
  const maxHeight =
    expandable && heights
      ? open
        ? heights.opened
        : heights.folded
      : undefined;

  return (
    <div className="@container">
      <div
        ref={measureRef}
        id={contentId}
        role="region"
        aria-label={t('Batch items')}
        tabIndex={open ? 0 : undefined}
        className={cn(
          'overflow-x-hidden rounded-lg border border-gray-4 transition-[max-height] duration-(--dur-move) ease-(--ease-ap-out) outline-none focus-visible:ring-1 focus-visible:ring-gray-8 motion-reduce:transition-none',
          open ? 'overflow-y-auto' : 'overflow-y-hidden',
        )}
        style={{ maxHeight }}
      >
        <table
          aria-label={t('Items to approve')}
          className="w-full table-fixed border-separate border-spacing-0 text-sm"
        >
          <thead>
            <tr>
              {columns.map((column, i) => (
                <th
                  key={column}
                  scope="col"
                  className={cn(
                    'sticky top-0 z-10 bg-gray-2 px-3 py-2.5 text-start text-[13px] leading-5 font-medium text-gray-11',
                    columnClass(i),
                  )}
                >
                  <div className="flex items-baseline gap-2">
                    <span className="truncate">{column}</span>
                    <HiddenFieldsHint columnIndex={i} total={columns.length} />
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {samples.map((row, rowIndex) => (
              <tr
                key={rowIndex}
                inert={!open && rowIndex >= COLLAPSED_ROWS ? true : undefined}
              >
                {columns.map((column, i) => {
                  const text = cellText(row[column]);
                  return (
                    <td
                      key={column}
                      className={cn(
                        'border-t border-gray-4 px-3 py-2.5 text-gray-12',
                        columnClass(i),
                      )}
                    >
                      <div className="truncate" title={text}>
                        {text}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function HiddenFieldsHint({ columnIndex, total }: HiddenFieldsHintProps) {
  const tier = HINT_TIERS[columnIndex];
  if (!tier) return null;
  const hidden = total - tier.visible;
  if (hidden <= 0) return null;
  return (
    <span
      className={cn(
        'shrink-0 text-xs font-normal whitespace-nowrap text-gray-9',
        tier.className,
      )}
    >
      {t('+{count, plural, =1 {1 field} other {# fields}}', { count: hidden })}
    </span>
  );
}

function columnClass(index: number): string {
  return COLUMN_CLASSES[index] ?? 'hidden';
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
  const firstWord = title.split(' ')[0]?.toLowerCase() ?? '';
  const isShortVerb =
    Boolean(preview.pieceName) &&
    title.length <= MAX_VERB_LENGTH &&
    !/[_:—]/.test(title) &&
    APPROVE_VERBS.has(firstWord);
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
const APPROVE_VERBS = new Set([
  'add',
  'edit',
  'insert',
  'mark',
  'merge',
  'set',
  'start',
  'submit',
  'trigger',
  'append',
  'archive',
  'assign',
  'book',
  'cancel',
  'close',
  'comment',
  'copy',
  'create',
  'delete',
  'download',
  'duplicate',
  'invite',
  'label',
  'move',
  'post',
  'publish',
  'remove',
  'rename',
  'reply',
  'schedule',
  'send',
  'share',
  'tag',
  'update',
  'upload',
]);
const OPENED_ROWS = 6;
const BORDER_HEIGHT = 2;
const COLUMN_CLASSES = [
  'w-[55%] @min-[480px]:w-[220px]',
  '@min-[480px]:w-[110px]',
  'hidden @min-[480px]:table-cell @min-[480px]:w-[110px]',
  'hidden @min-[640px]:table-cell',
];
const HINT_TIERS: Array<{ visible: number; className: string } | undefined> = [
  undefined,
  { visible: 2, className: '@min-[480px]:hidden' },
  { visible: 3, className: 'hidden @min-[480px]:inline @min-[640px]:hidden' },
  { visible: 4, className: 'hidden @min-[640px]:inline' },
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
  scrollRef: MutableRefObject<HTMLDivElement | null>;
};

type TableHeights = { folded: number; opened: number };

type HiddenFieldsHintProps = { columnIndex: number; total: number };
