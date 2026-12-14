// Just enough of the "obsidian" module for the unit tests to load the plugin's plain functions.
export class ListValue {}
export class NullValue {}
export class TFile {}
export class Plugin {}
export class PluginSettingTab {}
export class Setting {}
export class TFolder {}
export const requestUrl = async () => ({ status: 404 });
export const moment = (s) => ({ isValid: () => !Number.isNaN(Date.parse(s)), format: () => new Date(s + (s.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) });
export function getAllTags(cache) {
	const fm = cache?.frontmatter?.tags;
	const fromFront = (Array.isArray(fm) ? fm : fm ? [fm] : []).map((t) => "#" + String(t).replace(/^#/, ""));
	return [...(cache?.tags ?? []).map((t) => t.tag), ...fromFront];
}
