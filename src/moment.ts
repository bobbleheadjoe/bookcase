import { moment as obsidianMoment } from "obsidian";

/**
 * The parts of Moment.js this plugin uses, typed here so the code doesn't depend on Moment's own
 * type package being installed. Obsidian ships Moment itself; only its types live elsewhere.
 */
export interface Moment {
	format(format?: string): string;
	isValid(): boolean;
}

export type MomentFactory = (input?: string) => Moment;

export const moment = obsidianMoment as unknown as MomentFactory;
