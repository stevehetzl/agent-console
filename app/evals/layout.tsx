import { connection } from 'next/server';
import { Suspense } from 'react';
import { PickerShell, ProjectPicker, type PickerProject } from '@/components/project-picker';
import { projects } from '@/lib/data';
import { is_sandbox_project } from '@/lib/projects.mjs';

/** Every Evals page (#49) opens with the project picker: All, or one project's same tab. */
export default function EvalsLayout({ children }: LayoutProps<'/evals'>) {
    return (
        <>
            <div className="evals-bar">
                <Suspense fallback={<PickerShell />}>
                    <Picker />
                </Suspense>
            </div>
            {children}
        </>
    );
}

async function Picker() {
    await connection();
    let list: PickerProject[];
    try {
        // The replay sandbox (#209) is neither listed nor named (#212): on its pages the menu
        // says All, since no project is chosen
        list = (await projects())
            .filter(p => !is_sandbox_project(p))
            .map(p => ({ project: p.project, name: p.name, repo: p.repo }));
    } catch {
        // The page below says what went wrong; the picker still offers All
        list = [];
    }
    return <ProjectPicker projects={list} />;
}
