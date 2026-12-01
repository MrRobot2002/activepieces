import {
  BuildPlanEvent,
  BuildPlanStep,
  flowStructureUtil,
  PopulatedFlow,
} from '@activepieces/shared';
import { t } from 'i18next';
import { ChevronDown, Workflow } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { ReactNode, useMemo, useState } from 'react';

import { LogoPlate } from '@/components/custom/logo-plate';
import { TextWithTooltip } from '@/components/custom/text-with-tooltip';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { TextShimmer } from '@/components/ui/text-shimmer';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { chatStoreSelectors } from '@/features/chat/lib/chat-store';
import { useChatStoreContext } from '@/features/chat/lib/chat-store-context';
import { piecesHooks } from '@/features/pieces/hooks/pieces-hooks';
import { extractPieceNamesAndCoreMetadata } from '@/features/pieces/utils/step-utils';
import { MOTION } from '@/features/workspace/lib/chat-layout';
import { chatPanelUtils } from '@/features/workspace/lib/chat-panel-open';
import { authenticationSession } from '@/lib/authentication-session';
import { domUtils } from '@/lib/dom-utils';
import { statusColors } from '@/lib/status-colors';
import { ChatStatus, chatStatusUtils } from '@/lib/statuses';
import { cn } from '@/lib/utils';

import { lockUntilDropped } from '../lib/lock-until-dropped';
import { getLastThinkingSegment, MessageBlock } from '../lib/message-blocks';

import { ChatStatusIcon, ChatStatusText } from './chat-ui/chat-status';
import {
  StatusCard,
  StatusCardHeader,
  StatusCardTile,
} from './chat-ui/status-card';
import { Elapsed } from './subagent-primitives';
import { useChatCardFlow } from './use-chat-card-flow';

const MAX_LOGOS = 4;

export function FlowBuildCard({
  buildId,
  onSendPrompt,
  activity,
  results,
  activityBlocks,
  isStreaming = false,
  replyCount,
  chatFailed = false,
}: {
  buildId: string;
  onSendPrompt?: (text: string) => void | Promise<boolean>;
  activity?: ReactNode;
  results?: ReactNode;
  activityBlocks?: MessageBlock[];
  isStreaming?: boolean;
  replyCount?: number;
  chatFailed?: boolean;
}) {
  const build = useChatStoreContext((s) =>
    chatStoreSelectors.buildById({ state: s, buildId }),
  );

  const isLivePhase =
    isStreaming &&
    (!build || build.phase === 'detecting' || build.phase === 'testing');
  const live = isLivePhase ? liveSourceOf(activityBlocks ?? []) : null;
  const line = live ? (
    <BuildLiveLine live={live} since={build?.updatedAt} />
  ) : build ? null : (
    activity
  );

  if (!build) {
    return line ? <>{line}</> : null;
  }

  if (build.phase === 'detecting') {
    return line || results ? (
      <>
        {line}
        {results}
      </>
    ) : null;
  }

  return (
    <div className="flex flex-col gap-3">
      <BuildCard
        build={build}
        onSendPrompt={onSendPrompt}
        streaming={isStreaming}
        replyCount={replyCount ?? 0}
        chatFailed={chatFailed}
      />
      {line && <div className="min-w-0">{line}</div>}
      {results}
    </div>
  );
}

function liveSourceOf(blocks: MessageBlock[]): LiveSource | null {
  const thinking = blocks.findLast((block) => block.kind === 'thinking');
  if (!thinking || thinking.kind !== 'thinking') return null;
  const thought = getLastThinkingSegment(thinking.steps).thought;
  const reasoning = thinking.trailingReasoningText.trim();
  if (!thought && !reasoning) return null;
  return { thought: thought ?? t('Thinking...'), reasoning };
}

function BuildLiveLine({
  live,
  since,
}: {
  live: LiveSource;
  since: string | undefined;
}) {
  const [mountedAt] = useState(() => new Date().toISOString());
  const startedAt =
    since && !Number.isNaN(Date.parse(since)) ? since : mountedAt;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <ChatStatusIcon status={ChatStatus.WORKING} />
        <div role="status" className="min-w-0">
          <TextShimmer
            className="text-sm leading-5 font-medium motion-reduce:animate-none"
            duration={2}
          >
            {live.thought}
          </TextShimmer>
        </div>
        <Elapsed
          startedAt={startedAt}
          className="w-auto text-left text-[13px] leading-5 text-gray-9"
        />
      </div>
      {live.reasoning && (
        <p className="line-clamp-3 pl-6 text-sm leading-5.5 break-words text-gray-9">
          {live.reasoning}
        </p>
      )}
    </div>
  );
}

function BuildCard({
  build,
  onSendPrompt,
  streaming,
  replyCount,
  chatFailed,
}: {
  build: BuildPlanEvent;
  onSendPrompt?: (text: string) => void | Promise<boolean>;
  streaming: boolean;
  replyCount: number;
  chatFailed: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const [turnedOnAtReply, setTurnedOnAtReply] = useState<number | null>(null);
  const turnOnSent = turnedOnAtReply !== null && replyCount > turnedOnAtReply;
  const turnOnPending =
    turnedOnAtReply !== null && replyCount <= turnedOnAtReply && !chatFailed;

  const isDone = build.phase === 'done';
  const isFailed = build.phase === 'failed';
  const isOpen = userOpen ?? !isDone;
  const projectId = build.projectId ?? authenticationSession.getProjectId();
  const flowId = isDone || isFailed ? build.flowId : undefined;
  const { data: flowData, isError } = useChatCardFlow({ flowId });
  const flowLoading = !!flowId && !flowData && !isError;
  const canOpenInBuilder =
    !!flowId && !!projectId && !flowData?.isGone && (isDone || isFailed);
  const canTurnOn = isDone && canOpenInBuilder && !turnOnSent;

  const actions = (
    <>
      {canOpenInBuilder && flowId && (
        <OpenInBuilderButton
          projectId={projectId}
          flowId={flowId}
          primary={false}
          disabled={flowLoading}
        />
      )}
      {canTurnOn && (
        <Button
          size="sm"
          className="px-3.5 font-medium"
          disabled={!onSendPrompt || flowLoading || turnOnPending}
          onClick={() => {
            if (!onSendPrompt) return;
            void lockUntilDropped({
              send: () =>
                onSendPrompt(
                  t('Publish and enable the automation so it runs live'),
                ),
              setLocked: (locked) =>
                setTurnedOnAtReply(locked ? replyCount : null),
            });
          }}
        >
          {t('Turn on')}
        </Button>
      )}
    </>
  );
  const hasDoneActions = canOpenInBuilder || canTurnOn;

  return (
    <motion.div
      initial={
        streaming
          ? {
              opacity: 0,
              y: reducedMotion ? 0 : 4,
              scale: reducedMotion ? 1 : 0.98,
            }
          : false
      }
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: MOTION.base, ease: MOTION.easeOut }}
    >
      <StatusCard className="gap-0 motion-safe:animate-none">
        <Collapsible open={isOpen} onOpenChange={(open) => setUserOpen(open)}>
          <StatusCardHeader
            tile={<StatusCardTile kind="bits" icon={Workflow} />}
            title={build.tagline ?? build.flowName ?? t('New flow')}
            meta={buildMeta({
              build,
              realStepCount: flowData?.flow
                ? flowStructureUtil.getAllSteps(flowData.flow.version.trigger)
                    .length
                : null,
            })}
            trailing={
              isDone ? (
                <>
                  <FlowAppLogos flow={flowData?.flow ?? null} />
                  {hasDoneActions && (
                    <div className="hidden items-center gap-2 @chat-sm/chat:flex">
                      {actions}
                    </div>
                  )}
                  <CollapsibleTrigger asChild>
                    <button
                      type="button"
                      aria-label={t('Steps')}
                      className="flex size-6 shrink-0 items-center justify-center rounded-md text-gray-9 outline-none transition-colors duration-(--dur-micro) ease-[ease] hover:bg-gray-3 hover:text-gray-12 focus-visible:ring-1 focus-visible:ring-gray-8"
                    >
                      <ChevronDown
                        aria-hidden
                        className={cn(
                          'size-4 transition-[rotate] duration-(--dur-base) ease-(--ease-ap-out) motion-reduce:transition-none',
                          isOpen && 'rotate-180',
                        )}
                      />
                    </button>
                  </CollapsibleTrigger>
                </>
              ) : (
                <ChatStatusText
                  status={isFailed ? ChatStatus.FAILED : ChatStatus.WORKING}
                />
              )
            }
          />
          {isDone && hasDoneActions && (
            <div className="mt-3 flex items-center justify-end gap-2 @chat-sm/chat:hidden">
              {actions}
            </div>
          )}
          <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down motion-reduce:data-[state=closed]:animate-none motion-reduce:data-[state=open]:animate-none">
            <ul className="mt-3 flex flex-col">
              {build.steps.map((step) => (
                <BuildStepRow
                  key={step.id}
                  step={step}
                  animateIn={streaming}
                  reducedMotion={!!reducedMotion}
                />
              ))}
            </ul>
            {isFailed && canOpenInBuilder && flowId && (
              <div className="flex justify-end pt-4">
                <OpenInBuilderButton
                  projectId={projectId}
                  flowId={flowId}
                  primary
                  disabled={flowLoading}
                />
              </div>
            )}
          </CollapsibleContent>
        </Collapsible>
      </StatusCard>
    </motion.div>
  );
}

function buildMeta({
  build,
  realStepCount,
}: {
  build: BuildPlanEvent;
  realStepCount: number | null;
}): string {
  const total = build.steps.length;
  switch (build.phase) {
    case 'testing':
      return t('New flow · testing');
    case 'done':
      if (total === 0) return t('New flow');
      if (realStepCount !== null && realStepCount < total) {
        return t('New flows · {count} flows', { count: total });
      }
      return t('New flow · {count, plural, =1 {1 step} other {# steps}}', {
        count: total,
      });
    case 'failed': {
      const failedIndex = build.steps.findIndex((s) => s.status === 'failed');
      return failedIndex === -1
        ? t('New flow · stopped')
        : t('New flow · stopped at step {current} of {total}', {
            current: failedIndex + 1,
            total,
          });
    }
    default: {
      if (total === 0) return t('New flow');
      const activeIndex = build.steps.findIndex((s) => s.status !== 'done');
      return t('New flow · step {current} of {total}', {
        current: activeIndex === -1 ? total : activeIndex + 1,
        total,
      });
    }
  }
}

function FlowAppLogos({ flow }: { flow: PopulatedFlow | null }) {
  const reducedMotion = useReducedMotion();
  const pieceNames = useMemo(
    () =>
      flow
        ? extractPieceNamesAndCoreMetadata(
            flowStructureUtil.getAllSteps(flow.version.trigger),
            true,
          ).pieceNames
        : [],
    [flow],
  );
  const { summaries } = piecesHooks.usePieceSummariesByNames({
    names: pieceNames,
  });

  if (summaries.length === 0) return null;
  const extra = summaries.length - MAX_LOGOS;

  return (
    <motion.div
      className="flex shrink-0 items-center gap-1"
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: MOTION.base, ease: MOTION.easeOut }}
    >
      {summaries.slice(0, MAX_LOGOS).map((piece) => (
        <Tooltip key={piece.name}>
          <TooltipTrigger asChild>
            <span className="flex shrink-0">
              <LogoPlate
                src={piece.logoUrl}
                alt={piece.displayName}
                size="xxs"
                className="bg-transparent"
                innerClassName="p-0"
              />
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom">{piece.displayName}</TooltipContent>
        </Tooltip>
      ))}
      {extra > 0 && <span className="text-xs text-gray-11">+{extra}</span>}
    </motion.div>
  );
}

function OpenInBuilderButton({
  projectId,
  flowId,
  primary,
  disabled,
}: {
  projectId: string;
  flowId: string;
  primary: boolean;
  disabled: boolean;
}) {
  const route = `/projects/${projectId}/flows/${flowId}`;
  const className = cn(
    'px-3.5',
    primary
      ? 'font-medium'
      : 'border border-gray-6 text-gray-12 hover:bg-gray-3',
  );
  const variant = primary ? 'default' : 'ghost';
  if (disabled) {
    return (
      <Button size="sm" variant={variant} className={className} disabled>
        {t('Open in builder')}
      </Button>
    );
  }
  return (
    <Button asChild size="sm" variant={variant} className={className}>
      <a
        href={route}
        onClick={(event) => {
          if (!domUtils.isPlainLeftClick(event)) return;
          if (
            chatPanelUtils.openBeside({ route, push: true, name: t('Flow') })
          ) {
            event.preventDefault();
          }
        }}
      >
        {t('Open in builder')}
      </a>
    </Button>
  );
}

function stepStatusWord(status: BuildPlanStep['status']): string {
  switch (status) {
    case 'done':
      return chatStatusUtils.statusLabel(ChatStatus.DONE);
    case 'in_progress':
      return chatStatusUtils.statusLabel(ChatStatus.WORKING);
    case 'failed':
      return chatStatusUtils.statusLabel(ChatStatus.FAILED);
    case 'pending':
      return t('Pending');
  }
}

function BuildStepRow({
  step,
  animateIn,
  reducedMotion,
}: {
  step: BuildPlanStep;
  animateIn: boolean;
  reducedMotion: boolean;
}) {
  return (
    <motion.li
      className="flex items-center gap-3 border-t border-gray-4 py-2.5"
      initial={animateIn ? { opacity: 0, y: reducedMotion ? 0 : 4 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: MOTION.base, ease: MOTION.easeOut }}
    >
      <BuildStepIcon status={step.status} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="sr-only">{stepStatusWord(step.status)}</span>
        <TextWithTooltip tooltipMessage={step.label}>
          <div
            className={cn(
              'line-clamp-2 break-words text-sm',
              step.status === 'pending' ? 'text-gray-9' : 'text-gray-12',
            )}
          >
            {step.label}
          </div>
        </TextWithTooltip>
        {step.status === 'failed' && step.error && (
          <motion.div
            initial={animateIn && !reducedMotion ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            transition={{ duration: MOTION.base, ease: MOTION.easeOut }}
          >
            <TextWithTooltip tooltipMessage={step.error}>
              <div
                className={cn(
                  'line-clamp-2 break-words text-[13px] leading-5',
                  statusColors.of(ChatStatus.FAILED).text,
                )}
              >
                {step.error}
              </div>
            </TextWithTooltip>
          </motion.div>
        )}
      </div>
    </motion.li>
  );
}

function BuildStepIcon({ status }: { status: BuildPlanStep['status'] }) {
  switch (status) {
    case 'done':
      return <ChatStatusIcon status={ChatStatus.DONE} />;
    case 'in_progress':
      return <ChatStatusIcon status={ChatStatus.WORKING} />;
    case 'failed':
      return <ChatStatusIcon status={ChatStatus.FAILED} />;
    case 'pending':
    default:
      return (
        <svg viewBox="0 0 16 16" aria-hidden className="size-4 shrink-0">
          <circle
            cx="8"
            cy="8"
            r="6.25"
            fill="none"
            strokeWidth="1.5"
            className="stroke-gray-7"
          />
        </svg>
      );
  }
}

type LiveSource = {
  thought: string;
  reasoning: string;
};
