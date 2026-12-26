'use client';

// The projects a chat's `#` menu offers tickets from (#243) and its `@` menu files from (#229),
// in the Chat panel and on Chat alike:
// a small button above the conversation, "+ Add projects" or the chosen names (their count when
// they don't fit), opening the shared dropdown (components/projects-dropdown.tsx) over the
// conversation. The choice and whether the list is open are the chat's
// (components/agent-chat.tsx: the `#` menu opens it too); the rules are lib/agent-chat.mjs's.
import type { RefObject } from 'react';
import { ProjectsDropdown } from '@/components/projects-dropdown';
import { project_choices, projects_label } from '@/lib/agent-chat.mjs';

export function ChatProjects({
    repos,
    ticked,
    open,
    buttonRef,
    onOpen,
    onEscape,
    onToggle,
    onAll
}: {
    /** The repos on Work */
    repos: string[];
    ticked: string[];
    open: boolean;
    buttonRef: RefObject<HTMLButtonElement | null>;
    onOpen: (open: boolean) => void;
    onEscape: () => void;
    onToggle: (repo: string) => void;
    onAll: () => void;
}) {
    const choices = project_choices(repos, ticked);
    const names = choices.filter(c => c.checked).map(c => c.name);
    const full = projects_label(names, true);

    return (
        <ProjectsDropdown
            className="agent-projects"
            choices={choices.map(c => ({ key: c.repo, name: c.name, title: c.repo, checked: c.checked }))}
            full={full}
            short={projects_label(names, false)}
            label={names.length ? `Projects: ${full}` : 'Add projects'}
            tooltip={names.length ? full : undefined}
            arrow={names.length > 0}
            hint="Pick projects to search with # and @."
            open={open}
            buttonRef={buttonRef}
            onOpen={onOpen}
            onEscape={onEscape}
            onToggle={onToggle}
            onAll={onAll}
        />
    );
}
