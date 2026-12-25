/** An outcome as an outlined badge in its status colour, always with its word. */
export function Outcome({ value }: { value: string | null }) {
    const v = value || 'unknown';
    return <span className={`badge ${v}`}>{v}</span>;
}
