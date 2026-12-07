import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { normalizeQCSettings, type QCSettings } from "./logic";

const storedQCSettingsAtom = atomWithStorage<QCSettings>(
	"qualityCheckerSettings",
	{
		maxCharactersPerLine: 42,
		maxLinesPerCaption: 2,
		maxCps: 21,
		maxWpm: 300,
		minDurationMs: 1000,
		maxDurationMs: 20000,
		minGapMs: 500,
		checkOverlaps: true,
		checkReadability: true,
		checkContent: true,
		checkStructural: true,
	},
);

export const qcSettingsAtom = atom(
	(get) => normalizeQCSettings(get(storedQCSettingsAtom)),
	(get, set, update: QCSettings | ((current: QCSettings) => QCSettings)) => {
		const current = normalizeQCSettings(get(storedQCSettingsAtom));
		const next = typeof update === "function" ? update(current) : update;
		set(storedQCSettingsAtom, normalizeQCSettings(next));
	},
);
