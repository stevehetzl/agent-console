import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { FullChat, OpenAbout } from '@/components/full-chat';
import { RobotIcon } from '@/components/robot-icon';
import { about_hash, full_url } from '@/lib/full-chat.mjs';
import { session } from '@/lib/session';

export const metadata: Metadata = { title: 'Chat · agent-console' };

/**
 * Chat (#225), for the owner only: Full chat (full/README.md) full size, in the one frame it shares with the Chat
 * panel. The page checks `session()` itself; anyone else gets `Visitor` and never the frame's address. What is said
 * goes between the browser and the Mac mini; this server only renders the frame.
 */
type Props = PageProps<'/chat'>;

export default function Chat({ searchParams }: Props) {
    return (
        <Suspense fallback={<p className="empty">Loading…</p>}>
            <Owner searchParams={searchParams} />
        </Suspense>
    );
}

async function Owner({ searchParams }: Pick<Props, 'searchParams'>) {
    await connection();
    const who = await session();
    if (!who) return <Visitor />;
    const full = full_url(process.env.FULL_CHAT_URL);
    if (!full) {
        return (
            <>
                <h1>Chat</h1>
                <div className="card empty">
                    Full chat’s address isn’t set (<code>FULL_CHAT_URL</code>), so there’s no chat here. See{' '}
                    <code>full/README.md</code>.
                </div>
            </>
        );
    }
    const about = about_hash(await searchParams);
    return about ? <OpenAbout about={about} /> : <FullChat />;
}

/**
 * What anyone else sees (#504), and the first page a visitor opens: what Chat is, a message box
 * that is off, and where to look around. All of it is fixed text: nothing is read for it.
 */
function Visitor() {
    return (
        <div className="chat-visitor">
            <div className="chat-visitor-intro">
                <RobotIcon className="chat-visitor-icon" size={40} stroke={1.6} />
                <h1>Chat</h1>
                <p>
                    Here the owner talks to Claude Code, running on their own Mac mini. It reads and changes the
                    projects, files issues and opens pull requests, and asks before anything that needs a person’s
                    word.
                </p>
                <p className="muted">
                    The chat is private, behind a passkey and a private network. The agents’ work is open to
                    everyone:
                </p>
                <nav className="chat-visitor-links" aria-label="Look around">
                    <Link href="/evals">
                        <strong>Evals</strong>
                        <span>How well the agents do, and what they cost</span>
                    </Link>
                    <Link href="/boards">
                        <strong>Work</strong>
                        <span>Every project’s board, and what’s running now</span>
                    </Link>
                    <Link href="/runs">
                        <strong>Runs</strong>
                        <span>Each agent run, step by step</span>
                    </Link>
                </nav>
            </div>
            <input
                className="chat-visitor-box"
                type="text"
                disabled
                aria-label="Message"
                placeholder="Only the owner can send messages"
            />
        </div>
    );
}
