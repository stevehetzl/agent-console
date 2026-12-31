// A Work row's pipeline stage, labels and PR (#36, #50), shared by Work and a ticket's page (#222).
import type { ReactNode } from 'react';
import { labels_of } from '@/lib/boards.mjs';
import type { BoardItem, LivePipeline, LiveRun } from '@/lib/data';
import { elapsed, pipeline_stage, runs_for } from '@/lib/pipeline-stage.mjs';
import { has_agent_queue } from '@/lib/projects.mjs';

export interface Badge {
    name: string;
    tone: 'owner' | 'critical' | 'good' | 'muted';
}
export interface Stage {
    key: string;
    label: string;
    tone: string;
    detail: string | null;
    run: LiveRun | null;
}
export type StageOf = (item: BoardItem) => Stage | null;

/**
 * Each row's stage (#50): its labels (an open PR's live ones), its linked PR (live, else its
 * own board row), that PR's CI, the runs in progress naming it and whether its repo has an agent
 * queue (`agent_queues`, #462).
 */
export function stages(rows: BoardItem[], live: LivePipeline, queues: Set<string> | null): StageOf {
    const ref = (repo: string | null, n: number | null) => `${repo}#${n}`;
    const pr_rows = new Map<string, BoardItem>();
    for (const r of rows) if (r.kind === 'pr' && r.repo && r.number) pr_rows.set(ref(r.repo, r.number), r);
    return item => {
        const open_prs = (item.repo && live.prs[item.repo]) || {};
        const own = item.kind === 'pr' && item.number ? open_prs[item.number] : undefined;
        const labels = own ? own.labels : labels_of(item);
        let pr = null;
        let ci = own?.ci ?? null;
        if (item.kind === 'issue' && item.pr) {
            const fresh = open_prs[item.pr];
            const row = pr_rows.get(ref(item.repo, item.pr));
            pr = {
                number: Number(item.pr),
                state: fresh ? 'open' : item.pr_state || 'open',
                labels: fresh ? fresh.labels : row ? labels_of(row) : []
            };
            ci = fresh?.ci ?? null;
        }
        const runs = runs_for(item, live.runs) as LiveRun[];
        const at = { kind: item.kind, state: item.state, labels };
        return pipeline_stage(at, { pr, ci, runs, queue: has_agent_queue(queues, item.repo) }) as Stage | null;
    };
}

/**
 * A stage as a badge; while a run is going, linked to it with how long it has run. Its reason
 * ("PR #436 needs your review") goes on its own line under the badge, where it can wrap (#73).
 */
export function StageBadge({ stage, now }: { stage: Stage; now: number }) {
    const run = stage.run;
    const since = run ? (run.status === 'queued' ? 'queued' : elapsed(run.started_at, now)) : null;
    const cls = `label tone-${stage.tone}`;
    const text = (
        <>
            {stage.label}
            {since && ` · ${since}`}
        </>
    );
    const badge = run ? (
        <a href={run.url} className={cls} title="The run on GitHub">
            {text}
        </a>
    ) : (
        <span className={cls}>{text}</span>
    );
    if (!stage.detail) return badge;
    return (
        <span className="stage">
            {badge}
            <span className="stage-detail">{stage.detail}</span>
        </span>
    );
}

/**
 * Labels by meaning, always with their word: the owner's and the review's in their colour. The
 * owner's `agent` toggle, when there is one, stands first, where the `agent` badge would (#410).
 */
export function Labels({ badges, toggle = null }: { badges: Badge[]; toggle?: ReactNode }) {
    return (
        <span className="work-labels">
            {toggle}
            {badges.map(b => (
                <span key={b.name} className={`label tone-${b.tone}`}>
                    {b.name}
                </span>
            ))}
        </span>
    );
}

export function PrLink({ pr }: { pr: { number: number; state: string; url: string } }) {
    return (
        <span className="work-pr">
            <a href={pr.url} className="num">
                #{pr.number}
            </a>{' '}
            <span className="muted">{pr.state}</span>
        </span>
    );
}
