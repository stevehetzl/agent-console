'use client';

// Copy a text to the clipboard (#274, the Library's Raw view), saying whether it worked.
import { useState } from 'react';

export function CopyButton({ text }: { text: string }) {
    const [said, setSaid] = useState<string | null>(null);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(text);
            setSaid('Copied');
        } catch {
            setSaid('Couldn’t copy');
        }
        setTimeout(() => setSaid(null), 2000);
    };
    return (
        <button type="button" onClick={copy} aria-live="polite">
            {said ?? 'Copy'}
        </button>
    );
}
