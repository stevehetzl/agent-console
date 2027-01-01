import type { Metadata } from 'next';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { FullSettings } from '@/components/full-chat';
import { SettingsPanes } from '@/components/settings-panes';
import { full_url } from '@/lib/full-chat.mjs';
import { session } from '@/lib/session';

export const metadata: Metadata = { title: 'Chat settings · agent-console' };

/**
 * Settings' Chat pane (#489): what the Mac mini keeps about Full chat, for the owner on a page of the
 * mini's own in a frame (docs/chat.md). Anyone else gets the setting turned off, never the frame's address.
 */
export default function ChatSettingsPage() {
    return (
        <SettingsPanes open="chat" note="Kept on the Mac mini, for every device, and applied at once.">
            <section className="card" aria-labelledby="chat">
                <h2 id="chat" className="section-title">
                    Chat
                </h2>
                <Suspense fallback={<p className="empty">Loading…</p>}>
                    <Owner />
                </Suspense>
            </section>
        </SettingsPanes>
    );
}

async function Owner() {
    await connection();
    if (!(await session())) {
        // The mini's own setting (full/page/settings.html), off and without its value, which only the mini knows
        return (
            <>
                <div className="setting">
                    <label htmlFor="places">Chats at once</label>
                    <select id="places" disabled aria-describedby="places-about">
                        <option>Set by the owner</option>
                    </select>
                </div>
                <p id="places-about" className="muted">
                    How many chats can work on the Mac mini at the same time. Only the owner can see or change it.
                </p>
            </>
        );
    }
    const url = full_url(process.env.FULL_CHAT_URL);
    return url ? <FullSettings url={url} /> : <p className="empty">Full chat’s address isn’t set, so there’s nothing to set here.</p>;
}
