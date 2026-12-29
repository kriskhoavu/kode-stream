import type { HarnessSourceSettings } from '../../lib/types';
import { formatAgo } from '../harness/vocabulary';

/** When Headless last looked in a source and what it found, for the line beside a switch. */
export function lastLook(source: HarnessSourceSettings, now: number): string {
	if (!source.lastCheckedAt) return 'Not looked yet';
	return `Looked ${formatAgo(source.lastCheckedAt, now)}${source.lastFound !== undefined ? ` · ${source.lastFound} new` : ''}`;
}

/** The same fact, short, for the first line of the tab. */
export function lookFact(source: HarnessSourceSettings, now: number): string {
	if (!source.lastCheckedAt) return 'not looked yet';
	return `${source.lastFound !== undefined ? `${source.lastFound} new · ` : ''}${formatAgo(source.lastCheckedAt, now)}`;
}
