/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See LICENSE.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Schedules for unattended agent runs. Pure date math on purpose: the runner,
 * the desktop scheduler service and tests all inject their own clock, so no
 * module here may call Date.now() directly.
 */

export const CLEANSLATE_SCHEDULE_INTERVAL_UNITS = ['minute', 'hour', 'day', 'week', 'month'] as const;

export type CleanSlateScheduleIntervalUnit = typeof CLEANSLATE_SCHEDULE_INTERVAL_UNITS[number];

/** How often a task fires. `every: 1` with a unit of `day` means every day. */
export interface ICleanSlateScheduleInterval {
	readonly unit: CleanSlateScheduleIntervalUnit;
	readonly every: number;
	/** Local wall-clock time for day/week/month schedules, or minutes-past-hour for hour schedules. */
	readonly at?: string;
	/** 0 (Sunday) through 6 (Saturday) for week schedules. */
	readonly weekday?: number;
	/**
	 * Several weekdays for one weekly schedule, e.g. "every monday and
	 * wednesday". When present it supersedes `weekday`.
	 */
	readonly weekdays?: readonly number[];
	/** 1 through 31 for month schedules; capped to the month's last day. */
	readonly dayOfMonth?: number;
}

export interface ICleanSlateScheduleSpec {
	readonly interval: ICleanSlateScheduleInterval;
}

const WEEKDAY_FULL_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** Longest alias first so "monday" wins over "mon" when both could match. */
const WEEKDAY_ALIASES: readonly (readonly [string, number])[] = [
	['sunday', 0], ['monday', 1], ['tuesday', 2], ['wednesday', 3], ['thursday', 4], ['friday', 5], ['saturday', 6],
	['tues', 2], ['thurs', 4], ['thur', 4], ['weds', 3],
	['sun', 0], ['mon', 1], ['tue', 2], ['wed', 3], ['thu', 4], ['fri', 5], ['sat', 6]
];

const WEEKDAY_PATTERN = new RegExp(`\\b(${WEEKDAY_ALIASES.map(([alias]) => alias).join('|')})\\b`, 'g');

const TIME_PATTERN = /^([01]?\d|2[0-4]):([0-5]\d)$/;
const INTERVAL_PATTERN = /^(\d+)\s*(minutes?|mins?|hours?|hrs?|days?|weeks?|months?)$/i;

/** `9am`, `5 pm`, `9:30am` — a time that names its own half of the day. */
const MERIDIEM_TIME_PATTERN = /(?:^|[\s@])(\d{1,2})(?::([0-5]\d))?\s*(am|pm)\b/g;
/** `at 9`, `at 17:00`, `@ 8:30` — a time introduced by "at". */
const AT_TIME_PATTERN = /(?:^|\s)(?:at|@)\s*(?:the\s+)?(\d{1,2})(?::([0-5]\d))?(?:\s*(am|pm))?(?:\s+o'?clock)?(?=[\s,]|$)/g;
/** A bare `17:00` with no "at" in front of it. */
const CLOCK_TIME_PATTERN = /(?:^|[\s,])(\d{1,2}):([0-5]\d)(?:\s*(am|pm))?\b/g;

export class CleanSlateScheduleError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'CleanSlateScheduleError';
	}
}

function parseTimeOfDay(value: string): { hours: number; minutes: number } {
	const match = TIME_PATTERN.exec(value.trim());
	if (!match) {
		throw new CleanSlateScheduleError(`Invalid time of day: ${value}`);
	}
	const hours = Number(match[1]);
	const minutes = Number(match[2]);
	// 24:00 is accepted as the boundary that lands on the start of the next day.
	if (hours === 24 && minutes !== 0) {
		throw new CleanSlateScheduleError(`Invalid time of day: ${value}`);
	}
	return { hours: hours % 24, minutes };
}

function formatTimeOfDay(hours: number, minutes: number): string {
	return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** Applies an am/pm marker to an hour read from free-form text. */
function applyMeridiem(hours: number, meridiem: string | undefined): number {
	if (meridiem === 'pm' && hours < 12) {
		return hours + 12;
	}
	if (meridiem === 'am' && hours === 12) {
		return 0;
	}
	return hours;
}

function weekdayFromName(value: string): number | undefined {
	const normalized = value.trim().toLowerCase();
	const alias = WEEKDAY_ALIASES.find(([name]) => normalized === name);
	return alias ? alias[1] : undefined;
}

/**
 * Every weekday named anywhere in the text, in the order they were written.
 * Reading the whole string (rather than one word after "every") is what makes
 * "every monday and wednesday" mean both days instead of only the first.
 */
function weekdaysInText(text: string): number[] {
	const found: number[] = [];
	for (const match of text.matchAll(WEEKDAY_PATTERN)) {
		const weekday = weekdayFromName(match[1]);
		if (weekday !== undefined && !found.includes(weekday)) {
			found.push(weekday);
		}
	}
	return found;
}

/**
 * Every distinct time of day mentioned in the text. A schedule can only fire
 * at one time, so more than one is rejected instead of silently dropping all
 * but the first.
 */
function timesOfDayInText(text: string): string[] {
	const found: string[] = [];
	const record = (hours: number, minutes: number, meridiem: string | undefined) => {
		const normalized = formatTimeOfDay(applyMeridiem(hours, meridiem), minutes);
		if (!found.includes(normalized)) {
			found.push(normalized);
		}
	};
	for (const match of text.matchAll(MERIDIEM_TIME_PATTERN)) {
		record(Number(match[1]), Number(match[2] ?? 0), match[3]);
	}
	for (const match of text.matchAll(AT_TIME_PATTERN)) {
		record(Number(match[1]), Number(match[2] ?? 0), match[3]);
	}
	for (const match of text.matchAll(CLOCK_TIME_PATTERN)) {
		record(Number(match[1]), Number(match[2]), match[3]);
	}
	return found;
}

function singularUnit(unit: string): CleanSlateScheduleIntervalUnit {
	const normalized = unit.toLowerCase().replace(/s$/, '');
	if (normalized === 'min') {
		return 'minute';
	}
	if (normalized === 'hr') {
		return 'hour';
	}
	return normalized as CleanSlateScheduleIntervalUnit;
}

/**
 * Parses a human schedule such as `run the tests every night at 2:00`,
 * `every 15 minutes`, `every monday at 9am`, `every weekday at 9am`,
 * `every monday and wednesday at 9am`, `daily at 8pm` or
 * `monthly on the 1st at 8:00`.
 */
export function parseCleanSlateSchedule(text: string): ICleanSlateScheduleSpec {
	const normalized = text.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
	if (!normalized) {
		throw new CleanSlateScheduleError('A schedule is required.');
	}

	const times = timesOfDayInText(normalized);
	if (times.length > 1) {
		throw new CleanSlateScheduleError(
			`CleanSlate can only run a task at one time of day, but this schedule names ${times.join(' and ')}. `
			+ 'Create one task per time.'
		);
	}
	const atTime = times[0];

	const onMatch = /(?:^|\s)on\s+(?:(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?|([a-z]+))(?:\s|$)/.exec(normalized);
	const dayOfMonth = onMatch?.[1] !== undefined ? Number(onMatch[1]) : undefined;

	const everyMatch = /(?:^|\s)every(?:\s+(?:other|second))?\s+(.+?)(?:\s+at\s|\s+on\s|$)/.exec(normalized);
	const everyOther = /(?:^|\s)every\s+(?:other|second)\s/.test(normalized);
	const prefixMatch = /^(daily|nightly|weekly|monthly|hourly|minutely)\b/.exec(normalized);

	const everyText = everyMatch ? everyMatch[1].trim() : '';
	const intervalMatch = INTERVAL_PATTERN.exec(everyText);
	const every = everyOther ? 2 : undefined;

	// "every weekday" and "every weekend" name a set rather than a single day.
	const weekdaySet = /(?:^|\s)weekdays?(?:\s|$)/.test(normalized) && !/(?:^|\s)weekends?(?:\s|$)/.test(normalized)
		? [1, 2, 3, 4, 5]
		: /(?:^|\s)weekends?(?:\s|$)/.test(normalized)
			? [0, 6]
			: undefined;
	const namedWeekdays = weekdaySet ?? weekdaysInText(normalized);

	// Explicit counts first: `every 15 minutes`, `every 2 weeks`.
	if (intervalMatch) {
		const count = Math.max(1, Number(intervalMatch[1]));
		const unit = singularUnit(intervalMatch[2]);
		return buildInterval(unit, every ?? count, { atTime, weekdays: namedWeekdays, dayOfMonth });
	}

	// Prefix forms: `daily at 8pm`, `monthly on the 1st at 8:00`, `hourly`.
	if (prefixMatch) {
		const unit: CleanSlateScheduleIntervalUnit = prefixMatch[1] === 'daily' ? 'day'
			: prefixMatch[1] === 'nightly' ? 'day'
			: prefixMatch[1] === 'weekly' ? 'week'
			: prefixMatch[1] === 'monthly' ? 'month'
			: prefixMatch[1] === 'hourly' ? 'hour'
			: 'minute';
		return buildInterval(unit, 1, { atTime, weekdays: namedWeekdays, dayOfMonth });
	}

	// Bare-word forms after "every": `every night`, `every monday`, `every week`.
	if (everyMatch) {
		const word = everyText;
		if (word === 'night' || word === 'nightly') {
			return buildInterval('day', every ?? 1, { atTime, defaultAt: '02:00' });
		}
		if (word === 'day' || word === 'morning') {
			return buildInterval('day', every ?? 1, { atTime, defaultAt: '09:00' });
		}
		if (namedWeekdays.length) {
			return buildInterval('week', every ?? 1, { atTime, weekdays: namedWeekdays, defaultAt: '09:00' });
		}
		if (word === 'week' || word === 'weeks') {
			return buildInterval('week', every ?? 1, { atTime, weekdays: [1], defaultAt: '09:00' });
		}
		if (word === 'month' || word === 'months') {
			return buildInterval('month', every ?? 1, { atTime, dayOfMonth, defaultAt: '09:00' });
		}
		if (word === 'hour' || word === 'hours') {
			return buildInterval('hour', every ?? 1, { atTime });
		}
		if (word === 'minute' || word === 'minutes' || word === 'min' || word === 'mins') {
			return buildInterval('minute', every ?? 1, {});
		}
	}

	// A named weekday with no "every": `monday at 9am`.
	if (namedWeekdays.length) {
		return buildInterval('week', 1, { atTime, weekdays: namedWeekdays, defaultAt: '09:00' });
	}

	// A bare time with no unit at all reads as a daily schedule.
	if (atTime) {
		return buildInterval('day', 1, { atTime });
	}

	throw new CleanSlateScheduleError(`Unrecognized schedule: ${text}`);
}

function buildInterval(
	unit: CleanSlateScheduleIntervalUnit,
	every: number,
	fields: { atTime?: string; defaultAt?: string; weekdays?: readonly number[]; dayOfMonth?: number }
): ICleanSlateScheduleSpec {
	if (fields.dayOfMonth !== undefined && (fields.dayOfMonth < 1 || fields.dayOfMonth > 31)) {
		throw new CleanSlateScheduleError(`Invalid day of month: ${fields.dayOfMonth}`);
	}
	if (unit === 'minute') {
		return { interval: { unit, every } };
	}
	if (unit === 'hour') {
		// For hour schedules `at` carries the minutes-past-hour, not a full time.
		const minutes = fields.atTime ? parseTimeOfDay(fields.atTime).minutes : undefined;
		return { interval: { unit, every, at: minutes === undefined ? undefined : `00:${String(minutes).padStart(2, '0')}` } };
	}
	if (unit === 'week') {
		const weekdays = [...new Set(fields.weekdays ?? [1])].sort((a, b) => a - b);
		return {
			interval: {
				unit,
				every,
				at: fields.atTime ?? fields.defaultAt ?? '09:00',
				weekday: weekdays[0],
				weekdays: weekdays.length > 1 ? weekdays : undefined
			}
		};
	}
	return { interval: { unit, every, at: fields.atTime ?? fields.defaultAt ?? '09:00', dayOfMonth: unit === 'month' ? fields.dayOfMonth ?? 1 : undefined } };
}

export function isCleanSlateScheduleInterval(value: unknown): value is ICleanSlateScheduleInterval {
	const interval = value as ICleanSlateScheduleInterval;
	return !!interval
		&& CLEANSLATE_SCHEDULE_INTERVAL_UNITS.includes(interval.unit)
		&& typeof interval.every === 'number'
		&& Number.isFinite(interval.every)
		&& interval.every >= 1
		&& (interval.at === undefined || typeof interval.at === 'string')
		&& (interval.weekday === undefined || (typeof interval.weekday === 'number' && interval.weekday >= 0 && interval.weekday <= 6))
		&& (interval.weekdays === undefined || (Array.isArray(interval.weekdays)
			&& interval.weekdays.length > 0
			&& interval.weekdays.every(day => typeof day === 'number' && day >= 0 && day <= 6)))
		&& (interval.dayOfMonth === undefined || (typeof interval.dayOfMonth === 'number' && interval.dayOfMonth >= 1 && interval.dayOfMonth <= 31));
}

/** Fills gaps in a persisted schedule so a partially-saved task still schedules. */
export function normalizeCleanSlateSchedule(value: ICleanSlateScheduleSpec | undefined): ICleanSlateScheduleSpec {
	if (!value || !isCleanSlateScheduleInterval(value.interval)) {
		return { interval: { unit: 'day', every: 1, at: '09:00' } };
	}
	const interval = value.interval;
	if (interval.unit === 'minute') {
		return { interval: { unit: 'minute', every: Math.max(1, Math.floor(interval.every)) } };
	}
	const weekdays = interval.weekdays ? [...new Set(interval.weekdays)].sort((a, b) => a - b) : undefined;
	return {
		interval: {
			...interval,
			every: Math.max(1, Math.floor(interval.every)),
			at: interval.at === undefined ? '09:00' : normalizeTimeOfDay(interval.at),
			weekdays: weekdays && weekdays.length > 1 ? weekdays : undefined
		}
	};
}

function normalizeTimeOfDay(value: string): string {
	const { hours, minutes } = parseTimeOfDay(value);
	return formatTimeOfDay(hours, minutes);
}

/** The weekdays a weekly schedule fires on, whether stored as one or as a list. */
function effectiveWeekdays(interval: ICleanSlateScheduleInterval): number[] {
	if (interval.weekdays && interval.weekdays.length) {
		return [...interval.weekdays];
	}
	return [interval.weekday ?? 1];
}

/** Local-time date math helpers; scheduler semantics live in wall-clock time. */
function daysInMonth(year: number, monthIndex: number): number {
	return new Date(year, monthIndex + 1, 0).getDate();
}

function atTimeOfDay(from: Date, hours: number, minutes: number): Date {
	return new Date(from.getFullYear(), from.getMonth(), from.getDate(), hours, minutes, 0, 0);
}

/**
 * The first moment strictly after `from` at which this schedule fires.
 * All computations are in the local time of the process that owns the schedule.
 */
export function nextCleanSlateScheduleRun(spec: ICleanSlateScheduleSpec, from: Date): Date {
	const interval = spec.interval;
	const every = Math.max(1, Math.floor(interval.every));
	switch (interval.unit) {
		case 'minute': {
			const base = new Date(from.getFullYear(), from.getMonth(), from.getDate(), from.getHours(), from.getMinutes() + 1);
			return alignMinutes(base, every);
		}
		case 'hour': {
			const minutes = interval.at === undefined ? 0 : parseTimeOfDay(interval.at).minutes;
			const candidate = atTimeOfDay(from, from.getHours(), minutes);
			if (candidate > from) {
				return candidate;
			}
			return new Date(candidate.getFullYear(), candidate.getMonth(), candidate.getDate(), candidate.getHours() + every, minutes);
		}
		case 'day': {
			const at = parseTimeOfDay(interval.at ?? '09:00');
			let candidate = atTimeOfDay(from, at.hours, at.minutes);
			if (candidate <= from) {
				candidate = new Date(from.getFullYear(), from.getMonth(), from.getDate() + every, at.hours, at.minutes);
			}
			return candidate;
		}
		case 'week': {
			const at = parseTimeOfDay(interval.at ?? '09:00');
			const weekdays = effectiveWeekdays(interval);
			if (weekdays.length === 1) {
				const daysUntilWeekday = (weekdays[0] - from.getDay() + 7) % 7;
				let candidate = atTimeOfDay(new Date(from.getFullYear(), from.getMonth(), from.getDate() + daysUntilWeekday), at.hours, at.minutes);
				if (candidate <= from) {
					candidate = new Date(candidate.getFullYear(), candidate.getMonth(), candidate.getDate() + 7 * every, at.hours, at.minutes);
				}
				return candidate;
			}
			// Several weekdays: the next listed day, at most a week out.
			for (let offset = 0; offset <= 7; offset++) {
				const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
				if (!weekdays.includes(day.getDay())) {
					continue;
				}
				const candidate = atTimeOfDay(day, at.hours, at.minutes);
				if (candidate > from) {
					return candidate;
				}
			}
			const fallback = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 7, at.hours, at.minutes);
			return fallback;
		}
		case 'month': {
			const at = parseTimeOfDay(interval.at ?? '09:00');
			const requested = Math.min(Math.max(1, interval.dayOfMonth ?? 1), 31);
			const dayOfMonth = Math.min(requested, daysInMonth(from.getFullYear(), from.getMonth()));
			let candidate = new Date(from.getFullYear(), from.getMonth(), dayOfMonth, at.hours, at.minutes);
			if (candidate <= from) {
				const anchorMonth = new Date(from.getFullYear(), from.getMonth() + every, 1);
				const capped = Math.min(requested, daysInMonth(anchorMonth.getFullYear(), anchorMonth.getMonth()));
				candidate = new Date(anchorMonth.getFullYear(), anchorMonth.getMonth(), capped, at.hours, at.minutes);
			}
			return candidate;
		}
	}
}

function alignMinutes(base: Date, stepMinutes: number): Date {
	const minuteOfDay = base.getHours() * 60 + base.getMinutes();
	const remainder = minuteOfDay % stepMinutes;
	return remainder === 0 ? base : new Date(base.getFullYear(), base.getMonth(), base.getDate(), base.getHours(), base.getMinutes() + (stepMinutes - remainder));
}

/** A missed occurrence: the app was closed (or the machine asleep) when it was due. */
export interface ICleanSlateMissedScheduleOccurrence {
	readonly dueAt: number;
}

/**
 * Occurrences of the schedule between `from` (exclusive) and `to` (inclusive)
 * that the scheduler never started. When several piled up during an outage,
 * only the most recent is reported: it is the one worth showing, and the
 * scheduler never back-fills the older ones.
 */
export function missedCleanSlateScheduleRuns(
	spec: ICleanSlateScheduleSpec,
	from: number,
	to: number,
	options: { readonly alreadyStarted?: readonly number[] } = {}
): ICleanSlateMissedScheduleOccurrence[] {
	const started = new Set(options.alreadyStarted ?? []);
	let latestMissed: number | undefined;
	let cursor = from;
	// Cap the walk so a long outage on a fine-grained schedule cannot spin.
	for (let iteration = 0; iteration < 10_000; iteration++) {
		const next = nextCleanSlateScheduleRun(spec, new Date(cursor)).getTime();
		if (next > to) {
			break;
		}
		if (!started.has(next)) {
			latestMissed = next;
		}
		cursor = next;
	}
	return latestMissed === undefined ? [] : [{ dueAt: latestMissed }];
}

/**
 * Formats a schedule for the sidebar: `Every day at 02:00`,
 * `Every 15 minutes`, `Every Friday at 17:00`,
 * `Every Monday and Wednesday at 09:00`, `Monthly on the 1st at 08:00`.
 */
export function formatCleanSlateSchedule(spec: ICleanSlateScheduleSpec): string {
	const interval = spec.interval;
	switch (interval.unit) {
		case 'minute':
			return interval.every === 1 ? 'Every minute' : `Every ${interval.every} minutes`;
		case 'hour':
			return interval.every === 1 ? 'Every hour' : `Every ${interval.every} hours`;
		case 'day':
			return interval.every === 1 ? `Every day at ${interval.at ?? '09:00'}` : `Every ${interval.every} days at ${interval.at ?? '09:00'}`;
		case 'week': {
			const weekdays = effectiveWeekdays(interval);
			const day = weekdays.length > 1
				? weekdays.map(weekday => WEEKDAY_FULL_NAMES[weekday]).join(', ')
				: WEEKDAY_FULL_NAMES[weekdays[0]];
			return interval.every === 1 ? `Every ${day} at ${interval.at ?? '09:00'}` : `Every ${interval.every} weeks on ${day} at ${interval.at ?? '09:00'}`;
		}
		case 'month': {
			const ordinal = ordinalDay(interval.dayOfMonth ?? 1);
			return `Monthly on the ${ordinal} at ${interval.at ?? '09:00'}`;
		}
	}
}

function ordinalDay(day: number): string {
	const tens = day % 100;
	if (tens >= 11 && tens <= 13) {
		return `${day}th`;
	}
	switch (day % 10) {
		case 1: return `${day}st`;
		case 2: return `${day}nd`;
		case 3: return `${day}rd`;
		default: return `${day}th`;
	}
}
