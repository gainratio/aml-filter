// Screening sensitivity config — the threshold knob, persisted in the settings
// table beside ANALYST_NAME_KEY / LAST_SYNCED_VERSION_KEY. A single global
// sensitivity ("strict" | "balanced" | "lenient") maps to the parity-locked
// PRESETS threshold; an optional per-source-list override lets one list screen
// tighter or looser than the rest. Default is "balanced" so an unconfigured
// workstation keeps today's 0.65 floor EXACTLY — this is a non-breaking add.

import { PRESETS, type Preset } from "@amlfilter/browser";
import type { WorkstationStore } from "./types";

/** Settings key for the global screening sensitivity. */
export const SCREENING_SENSITIVITY_KEY = "screening_sensitivity";
/** Settings key for the per-source-list sensitivity overrides (JSON). */
export const SCREENING_THRESHOLD_OVERRIDES_KEY =
	"screening_threshold_overrides";

/** Per-source-list sensitivity overrides, keyed by source_list. */
export type ThresholdOverrides = Readonly<Record<string, Preset>>;

/** The stored values the strictness is read from; null when never set. */
export type ScreeningSettings = Readonly<
	Record<
		typeof SCREENING_SENSITIVITY_KEY | typeof SCREENING_THRESHOLD_OVERRIDES_KEY,
		string | null
	>
>;

/** The resolved screening config the services consume. */
export interface ScreeningConfig {
	readonly sensitivity: Preset;
	readonly overrides: ThresholdOverrides;
}

const DEFAULT_SENSITIVITY: Preset = "balanced";

/** The settings surface this module needs — a narrow slice of WorkstationStore. */
export interface SettingsStore {
	getSetting(key: string): Promise<string | null>;
	setSetting(key: string, value: string): Promise<void>;
}

function isPreset(value: unknown): value is Preset {
	return value === "strict" || value === "balanced" || value === "lenient";
}

/**
 * The screening threshold for a given sensitivity, honoring a per-list override
 * when `sourceList` is supplied and present in `overrides`. Returns the exact
 * PRESETS threshold (0.75 / 0.65 / 0.55) so tiering stays parity-consistent.
 */
export function resolveThreshold(
	sensitivity: Preset,
	overrides: ThresholdOverrides,
	sourceList?: string,
): number {
	const effective =
		sourceList !== undefined && isPreset(overrides[sourceList])
			? overrides[sourceList]
			: sensitivity;
	return PRESETS[effective].threshold;
}

/** Parse persisted overrides, dropping any entry that is not a known preset. */
function parseOverrides(raw: string | null): ThresholdOverrides {
	if (raw === null) {
		return {};
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return {};
	}
	if (typeof parsed !== "object" || parsed === null) {
		return {};
	}
	const out: Record<string, Preset> = {};
	for (const [list, value] of Object.entries(parsed)) {
		if (isPreset(value)) {
			out[list] = value;
		}
	}
	return out;
}

/** Read the stored strictness as it is, so a check can name what it went by. */
export async function readScreeningSettings(
	store: SettingsStore,
): Promise<ScreeningSettings> {
	const [sensitivity, overrides] = await Promise.all([
		store.getSetting(SCREENING_SENSITIVITY_KEY),
		store.getSetting(SCREENING_THRESHOLD_OVERRIDES_KEY),
	]);
	return {
		[SCREENING_SENSITIVITY_KEY]: sensitivity,
		[SCREENING_THRESHOLD_OVERRIDES_KEY]: overrides,
	};
}

/**
 * What the stored strictness means, defaulting to "balanced" / no overrides when
 * unset or malformed — so a fresh or never-configured DB screens at exactly the
 * legacy 0.65 floor.
 */
export function parseScreeningSettings(
	settings: ScreeningSettings,
): ScreeningConfig {
	const sensitivity = settings[SCREENING_SENSITIVITY_KEY];
	return {
		sensitivity: isPreset(sensitivity) ? sensitivity : DEFAULT_SENSITIVITY,
		overrides: parseOverrides(settings[SCREENING_THRESHOLD_OVERRIDES_KEY]),
	};
}

/** Load the screening config from the settings table. */
export async function loadScreeningConfig(
	store: SettingsStore,
): Promise<ScreeningConfig> {
	return parseScreeningSettings(await readScreeningSettings(store));
}

/** Save the screening config. Every customer becomes due in the same step. */
export function saveScreeningConfig(
	store: Pick<WorkstationStore, "saveScreeningSettings">,
	config: ScreeningConfig,
): Promise<void> {
	return store.saveScreeningSettings({
		[SCREENING_SENSITIVITY_KEY]: config.sensitivity,
		[SCREENING_THRESHOLD_OVERRIDES_KEY]: JSON.stringify(config.overrides),
	});
}
