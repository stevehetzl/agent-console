'use client';

// Runs' filters (#271): a multi-select dropdown each for status, project and agent, the one Work
// and the chat have (components/projects-dropdown.tsx). They're in the URL
// (`?status=failed&status=running&project=…&needs=you`), replaced as boxes are ticked (no history
// entry for each), and the server filters the runs by them. Which list is open lives here, so the
// 15 s refresh keeps it. The rules: lib/runs-feed.mjs.
import { useRouter } from 'next/navigation';
import { useOptimistic, useRef, useState, useTransition } from 'react';
import { ProjectsDropdown } from '@/components/projects-dropdown';
import { filter_label } from '@/lib/filter-label.mjs';
import { toggle_choice } from '@/lib/boards.mjs';
import { agents_of, filter_href, STATUSES } from '@/lib/runs-feed.mjs';

interface Chosen {
    status: string[];
    project: string[];
    agent: string[];
    needs: boolean;
}

export function RunsFilters({
    view,
    projects
}: {
    /** The boxes the URL ticks */
    view: Chosen;
    projects: { project: string; name: string; repo: string; agent_workflows: string[] }[];
}) {
    const router = useRouter();
    const [, start] = useTransition();
    // The boxes show a tick at once; the URL has it once the page has followed. A second tick
    // before then builds on the first
    const [chosen, set_chosen] = useOptimistic(view);

    const choose = (change: Partial<Chosen>) => {
        const next = { ...chosen, ...change };
        const offered: string[] = agents_of(projects, next.project);
        next.agent = next.agent.filter(a => offered.includes(a));
        start(() => {
            set_chosen(next);
            router.replace(filter_href(next, {}, projects), { scroll: false });
        });
    };

    const agents: string[] = agents_of(projects, chosen.project);

    return (
        <div className="runs-dropdowns">
            <Filter
                name="Status"
                one="status"
                many="statuses"
                options={STATUSES.map(s => ({ key: s.key, name: s.label }))}
                ticked={chosen.status}
                onChoose={status => choose({ status })}
                extra={{
                    label: 'Only tickets that need you',
                    checked: chosen.needs,
                    onChange: () => choose({ needs: !chosen.needs })
                }}
            />
            <Filter
                name="Projects"
                one="project"
                options={projects.map(p => ({ key: p.project, name: p.name }))}
                ticked={chosen.project}
                onChoose={project => choose({ project })}
            />
            <Filter
                name="Agents"
                one="agent"
                options={agents.map(a => ({ key: a, name: a }))}
                ticked={chosen.agent}
                onChoose={agent => choose({ agent })}
            />
        </div>
    );
}

/** One of the dropdowns: its button says "All …", else the ticked names or their count. */
function Filter({
    name,
    one,
    many = `${one}s`,
    options,
    ticked,
    onChoose,
    extra
}: {
    name: string;
    one: string;
    many?: string;
    options: { key: string; name: string }[];
    ticked: string[];
    onChoose: (ticked: string[]) => void;
    extra?: { label: string; checked: boolean; onChange: () => void };
}) {
    const [open, set_open] = useState(false);
    const button = useRef<HTMLButtonElement | null>(null);
    const known = options.map(o => o.key);
    const names = options.filter(o => ticked.includes(o.key)).map(o => o.name);
    const full: string = filter_label(names, known.length, true, one, many);

    return (
        <ProjectsDropdown
            className="list-filter"
            choices={options.map(o => ({ ...o, title: o.name, checked: ticked.includes(o.key) }))}
            full={full}
            short={filter_label(names, known.length, false, one, many)}
            label={full === `All ${many}` ? full : `${name}: ${full}`}
            tooltip={full}
            groupLabel={name}
            allLabel={`All ${many}`}
            extra={extra}
            open={open}
            buttonRef={button}
            onOpen={set_open}
            onEscape={() => {
                set_open(false);
                button.current?.focus();
            }}
            onToggle={key => onChoose(toggle_choice(ticked, key, known))}
            onAll={() => onChoose(ticked.length === known.length ? [] : known)}
        />
    );
}
