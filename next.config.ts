import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
    cacheComponents: true,
    partialPrefetching: true,
    async redirects() {
        // The first match wins, so the specific ones come before the /p catch-all
        return [
            // Links to one run from before projects (#11) were all InvokeDB's. /runs itself is
            // the Runs page (#233): a redirect runs before pages, so none may name a page
            { source: '/runs/:id', destination: '/evals/invokedb/runs/:id', permanent: true },
            // The repo and its project were agent-evals until 2026-11-29
            { source: '/p/agent-evals', destination: '/evals/agent-console', permanent: true },
            {
                source: '/p/agent-evals/:path*',
                destination: '/evals/agent-console/:path*',
                permanent: true
            },
            { source: '/evals/agent-evals', destination: '/evals/agent-console', permanent: true },
            {
                source: '/evals/agent-evals/:path*',
                destination: '/evals/agent-console/:path*',
                permanent: true
            },
            // A project's Evals tab became Judges (#158)
            {
                source: '/evals/:project/evals',
                destination: '/evals/:project/judges',
                permanent: true
            },
            // Work was at / until Evals became the page the console opens on: links to one of its
            // boards or Done pages still reach it (the query is passed on)
            {
                source: '/',
                has: [{ type: 'query', key: 'board' }],
                destination: '/boards',
                permanent: false
            },
            {
                source: '/',
                has: [{ type: 'query', key: 'done' }],
                destination: '/boards',
                permanent: false
            },
            // Temporary, so browsers don't cache which page is the default
            { source: '/', destination: '/evals', permanent: false },
            // Work isn't at /work: that was a permanent redirect to /, which browsers cache
            { source: '/work', destination: '/boards', permanent: false },
            // Plan with Claude became the Agent panel on Work (#63)
            { source: '/plan', destination: '/boards', permanent: false },
            // The project pages moved under /evals (#49)
            { source: '/p', destination: '/evals', permanent: true },
            { source: '/p/:path*', destination: '/evals/:path*', permanent: true }
        ];
    }
};

export default nextConfig;
