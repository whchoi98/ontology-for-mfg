'use client';

// Live rendering of one /api/chat assistant turn (lib/agent-steps): progress
// notes and tool cards in stream order, then the answer as Markdown. Shared by
// /chat and the Manny popup so both show what the agent is doing between
// tool calls instead of a bare "…".

import { AlertTriangle, Check, ChevronRight, Loader2 } from 'lucide-react';
import { type AgentStep, type ToolStep, answerStart } from '@/lib/agent-steps';
import { MarkdownView } from '@/components/MarkdownView';

// One row per tool call: state, tool name, result hint. The arguments open
// below it. Only a failed call takes a colour.
function ToolCard({ step }: { step: ToolStep }) {
  const icon =
    step.status === 'running' ? <Loader2 className="w-4 h-4 shrink-0 animate-spin text-ink-400" strokeWidth={1.5} aria-hidden />
    : step.status === 'error' ? <AlertTriangle className="w-4 h-4 shrink-0 text-bad" strokeWidth={1.5} aria-hidden />
    : <Check className="w-4 h-4 shrink-0 text-ink-500" strokeWidth={1.5} aria-hidden />;
  return (
    <details className="group rounded-md border border-ink-700 bg-ink-900 text-xs" data-testid="agent-tool-step">
      <summary className="flex items-center gap-2 h-8 px-2 cursor-pointer list-none">
        {icon}
        <span className="shrink-0 font-mono text-ink-100">{step.name}</span>
        <span className="flex-1 min-w-0 truncate text-ink-500">
          {step.status === 'running' ? '실행 중…' : step.summary}
        </span>
        <ChevronRight className="w-4 h-4 shrink-0 text-ink-500 group-open:rotate-90" strokeWidth={1.5} aria-hidden />
      </summary>
      <pre className="px-2 pb-2 font-mono text-2xs text-ink-400 whitespace-pre-wrap break-all">
        {JSON.stringify(step.args, null, 2)}
      </pre>
    </details>
  );
}

export function AgentSteps({ steps, streaming }: { steps: AgentStep[]; streaming: boolean }) {
  const start = answerStart(steps);
  const last = steps[steps.length - 1];
  // Between a tool result and the model's next text nothing streams — say so.
  const waiting = streaming && (!last || (last.kind === 'tool' && last.status !== 'running'));
  return (
    <div className="space-y-2">
      {steps.map((s, i) => {
        if (s.kind === 'tool') return <ToolCard key={i} step={s} />;
        if (i < start) {
          return (
            <div key={i} className="text-ink-400" data-testid="agent-note-step">
              <MarkdownView text={s.text} />
            </div>
          );
        }
        return <MarkdownView key={i} text={s.text} />;
      })}
      {waiting && (
        <div className="flex items-center gap-2 text-xs text-ink-500" data-testid="agent-waiting">
          <Loader2 className="w-4 h-4 shrink-0 animate-spin" strokeWidth={1.5} aria-hidden />
          {last ? '결과를 정리하고 있습니다…' : '질문을 분석하고 있습니다…'}
        </div>
      )}
    </div>
  );
}
