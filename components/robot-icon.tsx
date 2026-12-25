// Chat's icon (#240), the same everywhere: the top-right button, its panel and the sidebar.
// `size` and `stroke` (in the icon's own 24-unit box) fit it to its neighbours.

export function RobotIcon({
    className,
    size = 16,
    stroke = 1.8
}: {
    className: string;
    size?: number;
    stroke?: number;
}) {
    return (
        <svg className={className} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
            <g fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
                <rect x="4" y="8" width="16" height="12" rx="3" />
                <path d="M12 8V4.5" />
                <circle cx="12" cy="3.5" r="1" />
                <path d="M2 13v3M22 13v3" />
            </g>
            <g fill="currentColor">
                <circle cx="9" cy="13.5" r="1.4" />
                <circle cx="15" cy="13.5" r="1.4" />
                <rect x="9" y="16.6" width="6" height="1.4" rx="0.7" />
            </g>
        </svg>
    );
}
