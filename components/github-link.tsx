// The "GitHub" link on a ticket's page and in the Library (#349): the word, then the
// open-in-new-tab icon, so both look and read the same.

/**
 * A link to GitHub in a new tab. `what` is what it opens, for screen readers: the accessible
 * name starts with the visible word.
 */
export function GitHubLink({ href, what }: { href: string; what: 'this issue' | 'this PR' | 'this document' }) {
    return (
        <a
            href={href}
            className="github-link"
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`GitHub, ${what} (opens in a new tab)`}
        >
            GitHub
            <NewTabIcon />
        </a>
    );
}

/** A box with an arrow leaving its top right corner, as big as the text beside it. */
function NewTabIcon() {
    return (
        <svg
            viewBox="0 0 24 24"
            width="1em"
            height="1em"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <path d="M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5" />
            <path d="M14 3h7v7M21 3l-10 10" />
        </svg>
    );
}
