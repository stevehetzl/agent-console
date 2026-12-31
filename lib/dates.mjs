// InvokeDB's /api/v1 answers date cells as 'YYYY-MM-DD hh:mm:SS A' in UTC, where SS is
// hundredths of a second (an old format of the API), so the seconds are lost on the way out.
// It stores the full time; it only reads back to the minute.

const DB_DATE = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d) (AM|PM)$/;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Milliseconds since the epoch from an InvokeDB date cell or an ISO string; NaN if neither. */
export function parse_db_date(value) {
    if (value instanceof Date) return value.getTime();
    if (typeof value !== 'string') return NaN;
    const m = DB_DATE.exec(value.trim());
    if (!m) return Date.parse(value);
    const [, y, mo, d, h, mi, hundredths, ampm] = m;
    const hour = (Number(h) % 12) + (ampm === 'PM' ? 12 : 0);
    return Date.UTC(Number(y), Number(mo) - 1, Number(d), hour, Number(mi), 0, Number(hundredths) * 10);
}

/** Whether two dates (either form) fall in the same minute, the most InvokeDB reads back. */
export function same_minute(a, b) {
    const x = parse_db_date(a);
    const y = parse_db_date(b);
    if (Number.isNaN(x) || Number.isNaN(y)) return false;
    return Math.floor(x / MINUTE) === Math.floor(y / MINUTE);
}

// Pages show times through components/local-time.tsx, which gives these the reader's zone (#471).

/** @typedef {string | number | Date | null | undefined} DateValue an InvokeDB date cell, ISO or ms */

/** @param {DateValue} value */
const to_ms = value => (typeof value === 'number' ? value : parse_db_date(value));

const FORMATS = new Map();

/** A date format in a zone (the browser's own without one), made once: a page can hold hundreds of times. */
function format(name, zone, options) {
    const key = `${name} ${zone ?? ''}`;
    let made = FORMATS.get(key);
    if (!made) {
        made = new Intl.DateTimeFormat('en-US', { ...options, timeZone: zone });
        FORMATS.set(key, made);
    }
    return made;
}

const DATE = /** @type {const} */ ({ month: 'short', day: 'numeric' });
const DATE_YEAR = /** @type {const} */ ({ ...DATE, year: 'numeric' });
const CLOCK = /** @type {const} */ ({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const year_in = (ms, zone) => format('year', zone, { year: 'numeric' }).format(ms);

/** The calendar day a time falls on in a zone, as a count of days. */
function day_in(ms, zone) {
    const parts = format('day', zone, { year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(ms);
    const part = type => Number(parts.find(p => p.type === type)?.value);
    return Date.UTC(part('year'), part('month') - 1, part('day')) / DAY;
}

/**
 * A time with its zone's name, 'Dec 31, 08:49 EST', or '–' when it isn't a time.
 * @param {DateValue} at
 * @param {string} [zone] the browser's own unless given
 * @param {{ now?: number, name?: boolean }} [opts] `now`: name the year when it isn't `now`'s;
 *   `name: false`: without the zone's name
 * @returns {string}
 */
export function zoned_time(at, zone, { now, name = true } = {}) {
    const ms = to_ms(at);
    if (!Number.isFinite(ms)) return '–';
    const with_year = now !== undefined && year_in(ms, zone) !== year_in(now, zone);
    return format(`time ${with_year} ${name}`, zone, {
        ...(with_year ? DATE_YEAR : DATE),
        ...CLOCK,
        ...(name ? { timeZoneName: 'short' } : {})
    }).format(ms);
}

/**
 * How long ago a recent time was: 'just now', '5 min ago', '2 h ago' (under a day) or
 * 'yesterday' (the zone's day before). Null for an older one, or what isn't a time.
 * @param {DateValue} value
 * @param {number} now
 * @param {string} [zone] the browser's own unless given
 * @returns {string | null}
 */
export function recent_age(value, now, zone) {
    const ms = to_ms(value);
    if (!Number.isFinite(ms)) return null;
    const ago = now - ms;
    if (ago < MINUTE) return 'just now';
    if (ago < HOUR) return `${Math.floor(ago / MINUTE)} min ago`;
    if (ago < DAY) return `${Math.floor(ago / HOUR)} h ago`;
    // Over 24 hours ago yet the same day: the 25-hour day when summer time ends
    return day_in(now, zone) - day_in(ms, zone) <= 1 ? 'yesterday' : null;
}

/**
 * How long ago a time was, short: `recent_age`, else its date in the zone, 'Nov 24'
 * ('Nov 24, 2025' in another year); '–' if it isn't a time.
 * @param {DateValue} value
 * @param {number} now
 * @param {string} [zone] the browser's own unless given
 * @returns {string}
 */
export function relative_time(value, now, zone) {
    const ms = to_ms(value);
    if (!Number.isFinite(ms)) return '–';
    const age = recent_age(ms, now, zone);
    if (age) return age;
    const with_year = year_in(ms, zone) !== year_in(now, zone);
    return format(`date ${with_year}`, zone, with_year ? DATE_YEAR : DATE).format(ms);
}
