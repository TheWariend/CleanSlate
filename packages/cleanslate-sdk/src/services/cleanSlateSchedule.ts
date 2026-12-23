/*---------------------------------------------------------------------------------------------
 * Copyright (c) CleanSlate. All rights reserved.
 * Licensed under the MIT License. See LICENSE.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Schedules for unattended agent runs. Pure date math on purpose: the runner,
 * the desktop scheduler service and tests all inject their own clock, so no
 * module here may call Date.now() directly.
 *
 * The parser never guesses. A schedule it cannot represent exactly is rejected
 * with a message naming what it could not read, because silently saving a
 * different schedule than the one written is worse than refusing it.
 */

export const CLEANSLATE_SCHEDULE_INTERVAL_UNITS = ['minute', 'hour', 'day', 'week', 'month'] as const;

export type CleanSlateScheduleIntervalUnit = typeof CLEANSLATE_SCHEDULE_INTERVAL_UNITS[number];

/** How often a task fires. `every: 1` with a unit of `day` means every day. */
export interface ICleanSlateScheduleInterval {
	readonly unit: CleanSlateScheduleIntervalUnit;
	readonly every: number;
	/** Local wall-clock time for day/week/month schedules, or minutes-past-hour for hour schedules. */
	readonly at?: string;
	/**
	 * Every time of day the schedule fires at, e.g. "every day at 9am and 5pm".
	 * When present it supersedes `at`, which keeps the first entry so older
	 * readers still see a usable time.
	 */
	readonly times?: readonly string[];
	/** 0 (Sunday) through 6 (Saturday) for week schedules. */
	readonly weekday?: number;
	/**
	 * Several weekdays for one weekly schedule, e.g. "every monday and
	 * wednesday". When present it supersedes `weekday`.
	 */
	readonly weekdays?: readonly number[];
	/** 1 through 31 for month schedules; capped to the month's last day. */
	readonly dayOfMonth?: number;
	/**
	 * Several days of the month, e.g. "every 1st and 15th". When present it
	 * supersedes `dayOfMonth`.
	 */
	readonly daysOfMonth?: readonly number[];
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
/** `1st`, `15th`, `22nd` — a day of the month. */
const ORDINAL_DAY_PATTERN = /\b(\d{1,2})(?:st|nd|rd|th)\b/g;
/** `first monday`, `last friday` — an nth weekday, which this scheduler cannot express. */
const NTH_WEEKDAY_PATTERN = /\b(first|second|third|fourth|fifth|last)\s+(?:[a-z]+\s+)?(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/;
/** `except sunday`, `excluding friday`, `but not monday`. */
const EXCEPT_PATTERN = /(?:^|\s)(?:except|excluding|but\s+not|other\s+than)\s+(.+)$/;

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
 * Every distinct time of day mentioned in the text, in the order written.
 * Several times are a real schedule ("every day at 9am and 5pm"), so they are
 * kept as a list rather than collapsed to the first one.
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

/** Every day of the month written as an ordinal, e.g. "the 1st and 15th". */
function daysOfMonthInText(text: string): number[] {
	const found: number[] = [];
	for (const match of text.matchAll(ORDINAL_DAY_PATTERN)) {
		const day = Number(match[1]);
		// An ordinal outside 1–31 is not a day of any month. Dropping it would
		// silently turn "the 40th" into "the 1st", so it is rejected instead.
		if (day < 1 || day > 31) {
			throw new CleanSlateScheduleError(`There is no day ${match[0]} in a month.`);
		}
		if (!found.includes(day)) {
			found.push(day);
		}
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

/** `weekdays` names Monday through Friday; `weekends` names Saturday and Sunday. */
function weekdayKeywordSet(text: string): number[] | undefined {
	const weekdays = /(?:^|\s)weekdays?(?:\s|$)/.test(text) ? [1, 2, 3, 4, 5] : [];
	const weekends = /(?:^|\s)weekends?(?:\s|$)/.test(text) ? [0, 6] : [];
	const union = [...weekdays, ...weekends];
	return union.length ? union : undefined;
}

/**
 * Parses a human schedule such as `run the tests every night at 2:00`,
 * `every 15 minutes`, `every monday at 9am`, `every weekday at 9am`,
 * `every monday and wednesday at 9am`, `every day except sunday at 9am`,
 * `every 2 weeks on monday and friday`, `every day at 9am and 5pm`,
 * `daily at 8pm`, `monthly on the 1st at 8:00` or `every 1st and 15th at 8:00`.
 */
export function parseCleanSlateSchedule(text: string): ICleanSlateScheduleSpec {
	const normalized = text.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
	if (!normalized) {
		throw new CleanSlateScheduleError('A schedule is required.');
	}

	// An nth weekday ("first monday of the month") is a real schedule this
	// scheduler cannot express. Rejecting it is the only honest answer.
	const nthWeekday = NTH_WEEKDAY_PATTERN.exec(normalized);
	if (nthWeekday) {
		throw new CleanSlateScheduleError(
			`CleanSlate cannot schedule "${nthWeekday[0]}". Use a day of the month instead, such as "monthly on the 1st at 9:00".`
		);
	}

	const times = timesOfDayInText(normalized);
	const atTime = times[0];

	// "except sunday" removes days from whatever set the rest of the text names.
	const exceptMatch = EXCEPT_PATTERN.exec(normalized);
	const excludedWeekdays = exceptMatch ? weekdaysInText(exceptMatch[1]) : [];
	const baseText = exceptMatch ? normalized.slice(0, exceptMatch.index) : normalized;

	const baseWeekdays = [...new Set([
		...(weekdayKeywordSet(baseText) ?? []),
		...weekdaysInText(baseText)
	])].sort((left, right) => left - right);

	let namedWeekdays: number[] | undefined = baseWeekdays.length ? baseWeekdays : undefined;
	let excludesDays = false;
	if (excludedWeekdays.length) {
		const base = namedWeekdays ?? [0, 1, 2, 3, 4, 5, 6];
		namedWeekdays = base.filter(day => !excludedWeekdays.includes(day));
		excludesDays = true;
		if (!namedWeekdays.length) {
			throw new CleanSlateScheduleError(`This schedule excludes every day of the week: ${text}`);
		}
	}

	const daysOfMonth = daysOfMonthInText(normalized);

	const everyMatch = /(?:^|\s)every(?:\s+(?:other|second))?\s+(.+?)(?:\s+at\s|\s+on\s|$)/.exec(normalized);
	const everyOther = /(?:^|\s)every\s+(?:other|second)\s/.test(normalized);
	const prefixMatch = /^(daily|nightly|weekly|monthly|hourly|minutely)\b/.exec(normalized);

	const everyText = everyMatch ? everyMatch[1].trim() : '';
	const intervalMatch = INTERVAL_PATTERN.exec(everyText);
	const every = everyOther ? 2 : undefined;

	/** A day schedule that excludes weekdays is really a weekly schedule. */
	const unitFor = (unit: CleanSlateScheduleIntervalUnit): CleanSlateScheduleIntervalUnit =>
		excludesDays && unit === 'day' ? 'week' : unit;

	const build = (unit: CleanSlateScheduleIntervalUnit, count: number, defaultAt?: string): ICleanSlateScheduleSpec => {
		const resolved = unitFor(unit);
		if ((resolved === 'minute' || resolved === 'hour') && times.length > 1) {
			throw new CleanSlateScheduleError(
				`CleanSlate cannot run a task at ${times.join(' and ')} on an ${resolved === 'hour' ? 'hourly' : 'every-minute'} schedule. `
				+ 'Use a daily schedule for several times of day.'
			);
		}
		return buildInterval(resolved, count, {
			times,
			defaultAt,
			weekdays: namedWeekdays,
			daysOfMonth
		});
	};

	// Explicit counts first: `every 15 minutes`, `every 2 weeks`.
	if (intervalMatch) {
		const count = Math.max(1, Number(intervalMatch[1]));
		return build(singularUnit(intervalMatch[2]), every ?? count);
	}

	// Prefix forms: `daily at 8pm`, `monthly on the 1st at 8:00`, `hourly`.
	if (prefixMatch) {
		const unit: CleanSlateScheduleIntervalUnit = prefixMatch[1] === 'daily' ? 'day'
			: prefixMatch[1] === 'nightly' ? 'day'
			: prefixMatch[1] === 'weekly' ? 'week'
			: prefixMatch[1] === 'monthly' ? 'month'
			: prefixMatch[1] === 'hourly' ? 'hour'
			: 'minute';
		return build(unit, 1);
	}

	// Bare-word forms after "every": `every night`, `every monday`, `every week`.
	if (everyMatch) {
		const word = everyText;
		if (word === 'night' || word === 'nightly') {
			return build('day', every ?? 1, '02:00');
		}
		if (word === 'day' || word === 'morning') {
			return build('day', every ?? 1, '09:00');
		}
		if (namedWeekdays?.length) {
			return build('week', every ?? 1, '09:00');
		}
		if (word === 'week' || word === 'weeks') {
			return build('week', every ?? 1, '09:00');
		}
		if (word === 'month' || word === 'months') {
			return build('month', every ?? 1, '09:00');
		}
		if (word === 'hour' || word === 'hours') {
			return build('hour', every ?? 1);
		}
		if (word === 'minute' || word === 'minutes' || word === 'min' || word === 'mins') {
			return build('minute', every ?? 1);
		}
		// `every 1st and 15th`: days of the month with no unit word.
		if (daysOfMonth.length) {
			return build('month', every ?? 1, '09:00');
		}
		// An "every …" clause this parser does not understand must not fall
		// through to a daily schedule: that would save a different schedule
		// than the one written.
		throw new CleanSlateScheduleError(
			`CleanSlate does not understand "${everyText}" in this schedule. Try "every day at 9:00", "every monday at 9:00" or "every 15 minutes".`
		);
	}

	// A named weekday with no "every": `monday at 9am`.
	if (namedWeekdays?.length) {
		return build('week', 1, '09:00');
	}

	// Days of the month with no "every": `on the 1st and 15th at 8:00`.
	if (daysOfMonth.length) {
		return build('month', 1, '09:00');
	}

	// A bare time with no unit at all reads as a daily schedule.
	if (atTime) {
		return build('day', 1);
	}

	throw new CleanSlateScheduleError(`Unrecognized schedule: ${text}`);
}

function buildInterval(
	unit: CleanSlateScheduleIntervalUnit,
	every: number,
	fields: {
		times?: readonly string[];
		defaultAt?: string;
		weekdays?: readonly number[];
		daysOfMonth?: readonly number[];
	}
): ICleanSlateScheduleSpec {
	const invalidDay = fields.daysOfMonth?.find(day => day < 1 || day > 31);
	if (invalidDay !== undefined) {
		throw new CleanSlateScheduleError(`Invalid day of month: ${invalidDay}`);
	}
	if (unit === 'minute') {
		return { interval: { unit, every } };
	}
	if (unit === 'hour') {
		// For hour schedules `at` carries the minutes-past-hour, not a full time.
		const minutes = fields.times?.length ? parseTimeOfDay(fields.times[0]).minutes : undefined;
		return { interval: { unit, every, at: minutes === undefined ? undefined : `00:${String(minutes).padStart(2, '0')}` } };
	}
	const times = fields.times?.length ? [...fields.times] : [fields.defaultAt ?? '09:00'];
	const at = times[0];
	const timesField = times.length > 1 ? times : undefined;
	if (unit === 'week') {
		const weekdays = [...new Set(fields.weekdays ?? [1])].sort((left, right) => left - right);
		return {
			interval: {
				unit,
				every,
				at,
				times: timesField,
				weekday: weekdays[0],
				weekdays: weekdays.length > 1 ? weekdays : undefined
			}
		};
	}
	if (unit === 'month') {
		const days = [...new Set(fields.daysOfMonth ?? [1])].sort((left, right) => left - right);
		return {
			interval: {
				unit,
				every,
				at,
				times: timesField,
				dayOfMonth: days[0],
				daysOfMonth: days.length > 1 ? days : undefined
			}
		};
	}
	return { interval: { unit, every, at, times: timesField } };
}

function isDayList(value: unknown): value is readonly number[] {
	return Array.isArray(value)
		&& value.length > 0
		&& value.every(day => typeof day === 'number' && Number.isInteger(day) && day >= 0 && day <= 31);
}

export function isCleanSlateScheduleInterval(value: unknown): value is ICleanSlateScheduleInterval {
	const interval = value as ICleanSlateScheduleInterval;
	return !!interval
		&& CLEANSLATE_SCHEDULE_INTERVAL_UNITS.includes(interval.unit)
		&& typeof interval.every === 'number'
		&& Number.isFinite(interval.every)
		&& interval.every >= 1
		&& (interval.at === undefined || typeof interval.at === 'string')
		&& (interval.times === undefined || (Array.isArray(interval.times)
			&& interval.times.length > 0
			&& interval.times.every(time => typeof time === 'string')))
		&& (interval.weekday === undefined || (typeof interval.weekday === 'number' && interval.weekday >= 0 && interval.weekday <= 6))
		&& (interval.weekdays === undefined || isDayList(interval.weekdays))
		&& (interval.dayOfMonth === undefined || (typeof interval.dayOfMonth === 'number' && interval.dayOfMonth >= 1 && interval.dayOfMonth <= 31))
		&& (interval.daysOfMonth === undefined || isDayList(interval.daysOfMonth));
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
	const weekdays = interval.weekdays ? [...new Set(interval.weekdays)].sort((left, right) => left - right) : undefined;
	const daysOfMonth = interval.daysOfMonth ? [...new Set(interval.daysOfMonth)].sort((left, right) => left - right) : undefined;
	const times = interval.times
		? [...new Set(interval.times.map(normalizeTimeOfDay))]
		: undefined;
	return {
		interval: {
			...interval,
			every: Math.max(1, Math.floor(interval.every)),
			at: interval.at === undefined ? '09:00' : normalizeTimeOfDay(interval.at),
			times: times && times.length > 1 ? times : undefined,
			weekdays: weekdays && weekdays.length > 1 ? weekdays : undefined,
			daysOfMonth: daysOfMonth && daysOfMonth.length > 1 ? daysOfMonth : undefined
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

/** The days of the month a monthly schedule fires on. */
function effectiveDaysOfMonth(interval: ICleanSlateScheduleInterval): number[] {
	if (interval.daysOfMonth && interval.daysOfMonth.length) {
		return [...interval.daysOfMonth];
	}
	return [interval.dayOfMonth ?? 1];
}

/** Every time of day a schedule fires at, whether stored as one or as a list. */
function effectiveTimes(interval: ICleanSlateScheduleInterval): string[] {
	if (interval.times && interval.times.length) {
		return [...interval.times];
	}
	return [interval.at ?? '09:00'];
}

/** Local-time date math helpers; scheduler semantics live in wall-clock time. */
function daysInMonth(year: number, monthIndex: number): number {
	return new Date(year, monthIndex + 1, 0).getDate();
}

function atTimeOfDay(from: Date, hours: number, minutes: number): Date {
	return new Date(from.getFullYear(), from.getMonth(), from.getDate(), hours, minutes, 0, 0);
}

/**
 * Days since the epoch for a local calendar date. Built from UTC parts so a
 * daylight-saving change cannot shift the count by an hour.
 */
function dayNumber(date: Date): number {
	return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

/** 1970-01-05 was a Monday, so week 0 starts on a Monday in local time. */
const WEEK_ANCHOR_DAY_NUMBER = 4;

/**
 * Which week a date falls in, counted from a fixed Monday. "Every 2 weeks"
 * needs a stable anchor: counting from the previous occurrence would make the
 * answer depend on when the question was asked.
 */
function weekIndex(date: Date): number {
	return Math.floor((dayNumber(date) - WEEK_ANCHOR_DAY_NUMBER) / 7);
}

/** The earliest of several candidate times on one day that is still ahead. */
function earliestAfter(from: Date, day: Date, times: readonly { hours: number; minutes: number }[]): Date | undefined {
	let best: Date | undefined;
	for (const at of times) {
		const candidate = atTimeOfDay(day, at.hours, at.minutes);
		if (candidate > from && (!best || candidate < best)) {
			best = candidate;
		}
	}
	return best;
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
			const times = effectiveTimes(interval).map(parseTimeOfDay);
			// Today, then the next allowed day: `every: 2` skips tomorrow.
			for (const offset of [0, every]) {
				const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
				const candidate = earliestAfter(from, day, times);
				if (candidate) {
					return candidate;
				}
			}
			const at = times[0];
			return atTimeOfDay(new Date(from.getFullYear(), from.getMonth(), from.getDate() + every), at.hours, at.minutes);
		}
		case 'week': {
			const times = effectiveTimes(interval).map(parseTimeOfDay);
			const weekdays = effectiveWeekdays(interval);
			// A multi-week schedule can skip a whole cycle, so the walk has to
			// cover `every` weeks plus the current one.
			const horizon = 7 * every + 7;
			for (let offset = 0; offset <= horizon; offset++) {
				const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
				if (!weekdays.includes(day.getDay())) {
					continue;
				}
				if (every > 1 && weekIndex(day) % every !== 0) {
					continue;
				}
				const candidate = earliestAfter(from, day, times);
				if (candidate) {
					return candidate;
				}
			}
			const at = times[0];
			return atTimeOfDay(new Date(from.getFullYear(), from.getMonth(), from.getDate() + 7 * every), at.hours, at.minutes);
		}
		case 'month': {
			const times = effectiveTimes(interval).map(parseTimeOfDay);
			const requested = effectiveDaysOfMonth(interval).map(day => Math.min(Math.max(1, day), 31));
			for (const monthOffset of [0, every]) {
				const anchor = new Date(from.getFullYear(), from.getMonth() + monthOffset, 1);
				const lastDay = daysInMonth(anchor.getFullYear(), anchor.getMonth());
				let best: Date | undefined;
				for (const day of requested) {
					const candidate = earliestAfter(from, new Date(anchor.getFullYear(), anchor.getMonth(), Math.min(day, lastDay)), times);
					if (candidate && (!best || candidate < best)) {
						best = candidate;
					}
				}
				if (best) {
					return best;
				}
			}
			const anchor = new Date(from.getFullYear(), from.getMonth() + every, 1);
			const lastDay = daysInMonth(anchor.getFullYear(), anchor.getMonth());
			const at = times[0];
			return new Date(anchor.getFullYear(), anchor.getMonth(), Math.min(requested[0], lastDay), at.hours, at.minutes);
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

/** `09:00`, or `09:00 and 17:00` when the schedule names several times. */
function formatTimes(interval: ICleanSlateScheduleInterval): string {
	return effectiveTimes(interval).join(' and ');
}

/** `Monday`, `Monday and Wednesday`, `Monday, Tuesday and Friday`. */
function formatDayList(days: readonly number[]): string {
	const names = days.map(day => WEEKDAY_FULL_NAMES[day]);
	if (names.length <= 1) {
		return names[0] ?? '';
	}
	if (names.length === 2) {
		return `${names[0]} and ${names[1]}`;
	}
	return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Formats a schedule for the sidebar: `Every day at 02:00`,
 * `Every 15 minutes`, `Every Friday at 17:00`,
 * `Every Monday and Wednesday at 09:00`, `Monthly on the 1st at 08:00`,
 * `Every day at 09:00 and 17:00`.
 */
export function formatCleanSlateSchedule(spec: ICleanSlateScheduleSpec): string {
	const interval = spec.interval;
	switch (interval.unit) {
		case 'minute':
			return interval.every === 1 ? 'Every minute' : `Every ${interval.every} minutes`;
		case 'hour':
			return interval.every === 1 ? 'Every hour' : `Every ${interval.every} hours`;
		case 'day':
			return interval.every === 1
				? `Every day at ${formatTimes(interval)}`
				: `Every ${interval.every} days at ${formatTimes(interval)}`;
		case 'week': {
			const day = formatDayList(effectiveWeekdays(interval));
			return interval.every === 1
				? `Every ${day} at ${formatTimes(interval)}`
				: `Every ${interval.every} weeks on ${day} at ${formatTimes(interval)}`;
		}
		case 'month': {
			const days = effectiveDaysOfMonth(interval).map(ordinalDay);
			const day = days.length <= 1 ? days[0] : `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}`;
			return `Monthly on the ${day} at ${formatTimes(interval)}`;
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
