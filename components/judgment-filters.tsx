'use client';

// The Judgments list's filters (#168) as dropdowns (#477): outcome, judge and sort, one choice
// each, so native selects. They're in the URL, and the server filters the list by them. The
// rules: lib/eval-stats.mjs.
import { useRouter } from 'next/navigation';
import { useOptimistic, useTransition } from 'react';
import { judgments_search } from '@/lib/eval-stats.mjs';

interface Chosen {
    outcome: string;
    judge: string;
    sort: string;
}

interface Option {
    key: string;
    label: string;
    /** How many judgments the list has with this picked */
    count?: number;
}

export function JudgmentFilters({
    base,
    view,
    outcomes,
    judges,
    sorts
}: {
    /** The page's path */
    base: string;
    /** What the URL picks */
    view: Chosen;
    outcomes: Option[];
    judges: Option[];
    sorts: Option[];
}) {
    const router = useRouter();
    const [, start] = useTransition();
    // A dropdown shows its pick at once; the URL has it once the page has followed. A second
    // pick before then builds on the first
    const [chosen, set_chosen] = useOptimistic(view);

    /** A change of filter starts at page 1, and the list stays in view. */
    const choose = (change: Partial<Chosen>) => {
        const next = { ...chosen, ...change };
        start(() => {
            set_chosen(next);
            router.push(`${base}${judgments_search(next)}#judgments`, { scroll: false });
        });
    };

    return (
        <div className="judgment-filters">
            <Filter label="Outcome" options={outcomes} value={chosen.outcome} onPick={outcome => choose({ outcome })} />
            <Filter label="Judge" options={judges} value={chosen.judge} onPick={judge => choose({ judge })} />
            <Filter label="Sort" options={sorts} value={chosen.sort} onPick={sort => choose({ sort })} />
        </div>
    );
}

/** One dropdown beside its name, each option with its count. */
function Filter({
    label,
    options,
    value,
    onPick
}: {
    label: string;
    options: Option[];
    value: string;
    onPick: (key: string) => void;
}) {
    return (
        <label className="judgment-filter">
            <span className="muted">{label}</span>
            <select value={value} onChange={e => onPick(e.target.value)}>
                {options.map(o => (
                    <option key={o.key} value={o.key}>
                        {o.count === undefined ? o.label : `${o.label} (${o.count})`}
                    </option>
                ))}
            </select>
        </label>
    );
}
