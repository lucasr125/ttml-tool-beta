import type {
	HyphenatorFunc,
	LocalLearningData,
	LocalLearningProfile,
	SegmentationEngineId,
} from "../types";
import { hasKana, splitJapaneseSyllables } from "./japanese-split";
import { getLearnedWordParts } from "./learned-rules";
import {
	getHyphenationLanguage,
	getSyllabificationEngine,
} from "./syllabification-engines";

export const LOCAL_LEARNING_MIN_WORDS = 15;
export const FAST_SYLLABLE_DURATION_MS = 220;

export interface SyllablePattern {
	syllableCount: number;
	groups: number[];
	key: string;
}

export const emptyLocalLearningData = (): LocalLearningData => ({
	profiles: {},
});

function normalizeProfile(
	profile: Partial<LocalLearningProfile> | undefined,
): LocalLearningProfile {
	const seenWords = profile?.seenWords ?? {};
	const existingCount = profile?.manualWordsObserved;
	const manualWordsObserved =
		typeof existingCount === "number" &&
		Number.isSafeInteger(existingCount) &&
		existingCount >= 0
			? existingCount
			: Object.keys(seenWords).length;
	return {
		manualWordsObserved,
		ready: manualWordsObserved >= LOCAL_LEARNING_MIN_WORDS,
		seenWords,
		patterns: profile?.patterns ?? {},
	};
}

export function normalizeLocalLearningData(
	data: LocalLearningData,
): LocalLearningData {
	const profiles: LocalLearningData["profiles"] = {};
	for (const [engine, profile] of Object.entries(data.profiles ?? {})) {
		profiles[engine as SegmentationEngineId] = normalizeProfile(profile);
	}
	return { profiles };
}

export function getLocalLearningProfile(
	data: LocalLearningData,
	referenceEngine: SegmentationEngineId,
): LocalLearningProfile {
	return normalizeProfile(data.profiles?.[referenceEngine]);
}

export function getLocalLearningWordCount(
	data: LocalLearningData,
	referenceEngine: SegmentationEngineId,
): number {
	return getLocalLearningProfile(data, referenceEngine).manualWordsObserved;
}

export function getLocalLearningPatternKey(
	syllableCount: number,
	groups: number[],
): string {
	return `${syllableCount}:${groups.join("+")}`;
}

function getReferenceSyllables(
	word: string,
	referenceEngine: SegmentationEngineId,
	hyphenator?: HyphenatorFunc,
): {
	chars: string[];
	syllables: string[];
	coreStart: number;
	coreEnd: number;
} | null {
	const parts = getLearnedWordParts(word);
	if (!parts) return null;

	const core = parts.chars.slice(parts.coreStart, parts.coreEnd).join("");
	const language = getHyphenationLanguage(referenceEngine);
	const syllables =
		referenceEngine === "japanese" && hasKana(core)
			? splitJapaneseSyllables(core)
			: language && hyphenator
				? hyphenator(core).split("\u00ad")
				: getSyllabificationEngine(referenceEngine).split(core);

	return {
		chars: parts.chars,
		syllables:
			syllables.length > 0 && syllables.join("") === core ? syllables : [core],
		coreStart: parts.coreStart,
		coreEnd: parts.coreEnd,
	};
}

function createPattern(
	syllables: string[],
	coreBoundaries: number[],
): SyllablePattern | null {
	if (syllables.length < 2 || coreBoundaries.length === 0) return null;

	const syllableBoundaries: number[] = [];
	let syllableOffset = 0;
	for (const syllable of syllables.slice(0, -1)) {
		syllableOffset += Array.from(syllable).length;
		syllableBoundaries.push(syllableOffset);
	}

	const mappedBoundaries = new Set<number>();
	for (const boundary of coreBoundaries) {
		let closest = 0;
		let distance = Number.POSITIVE_INFINITY;
		for (let index = 0; index < syllableBoundaries.length; index++) {
			const candidateDistance = Math.abs(syllableBoundaries[index] - boundary);
			if (candidateDistance < distance) {
				closest = index + 1;
				distance = candidateDistance;
			}
		}
		mappedBoundaries.add(closest);
	}

	const groups: number[] = [];
	let previous = 0;
	for (const boundary of [...mappedBoundaries].sort((a, b) => a - b)) {
		if (boundary > previous) groups.push(boundary - previous);
		previous = boundary;
	}
	if (previous < syllables.length) groups.push(syllables.length - previous);
	if (groups.length < 2) return null;

	return {
		syllableCount: syllables.length,
		groups,
		key: getLocalLearningPatternKey(syllables.length, groups),
	};
}

export function getLocalSyllablePattern(
	word: string,
	splitIndices: Iterable<number>,
	referenceEngine: SegmentationEngineId,
	hyphenator?: HyphenatorFunc,
): SyllablePattern | null {
	const parts = getReferenceSyllables(word, referenceEngine, hyphenator);
	if (!parts) return null;

	const boundaries = [...new Set(splitIndices)]
		.map((index) => index - parts.coreStart)
		.filter((index) => index > 0 && index < parts.coreEnd - parts.coreStart);

	return createPattern(parts.syllables, boundaries);
}

function updateProfile(
	data: LocalLearningData,
	referenceEngine: SegmentationEngineId,
	update: (profile: LocalLearningProfile) => LocalLearningProfile,
): LocalLearningData {
	const profile = getLocalLearningProfile(data, referenceEngine);
	return {
		...data,
		profiles: {
			...data.profiles,
			[referenceEngine]: update(profile),
		},
	};
}

export function recordLocalLearningObservation(
	data: LocalLearningData,
	referenceEngine: SegmentationEngineId,
): LocalLearningData {
	return updateProfile(data, referenceEngine, (profile) => {
		const manualWordsObserved = profile.manualWordsObserved + 1;
		return {
			...profile,
			manualWordsObserved,
			ready: manualWordsObserved >= LOCAL_LEARNING_MIN_WORDS,
		};
	});
}

export function patternDistance(
	left: Pick<SyllablePattern, "syllableCount" | "groups">,
	right: Pick<SyllablePattern, "syllableCount" | "groups">,
): number {
	if (
		left.syllableCount !== right.syllableCount ||
		left.groups.length !== right.groups.length
	) {
		return Number.POSITIVE_INFINITY;
	}
	return left.groups.reduce(
		(distance, size, index) => distance + Math.abs(size - right.groups[index]),
		0,
	);
}

export function recordLocalLearningSplit(
	data: LocalLearningData,
	word: string,
	splitIndices: Iterable<number>,
	referenceEngine: SegmentationEngineId,
	hyphenator?: HyphenatorFunc,
): LocalLearningData {
	const parts = getLearnedWordParts(word);
	if (!parts) return data;

	const wordKey = parts.key;
	const pattern = getLocalSyllablePattern(
		word,
		splitIndices,
		referenceEngine,
		hyphenator,
	);

	return updateProfile(data, referenceEngine, (profile) => {
		const previousKey = profile.seenWords[wordKey];
		const patternKey = pattern
			? (Object.entries(profile.patterns).find(
					([, existing]) => patternDistance(existing, pattern) === 0,
				)?.[0] ?? pattern.key)
			: "";
		if (previousKey === patternKey) return profile;

		const patterns = { ...profile.patterns };
		if (previousKey && patterns[previousKey]) {
			patterns[previousKey] = {
				...patterns[previousKey],
				positive: Math.max(0, patterns[previousKey].positive - 1),
			};
		}
		if (pattern) {
			const existing = patterns[patternKey];
			patterns[patternKey] = existing
				? { ...existing, positive: existing.positive + 1 }
				: {
						syllableCount: pattern.syllableCount,
						groups: pattern.groups,
						positive: 1,
						negative: 0,
						rejoins: 0,
					};
		}

		return {
			...profile,
			seenWords: { ...profile.seenWords, [wordKey]: patternKey },
			patterns,
		};
	});
}

export function recordLocalLearningRejoin(
	data: LocalLearningData,
	word: string,
	segments: string[],
	referenceEngine: SegmentationEngineId,
	durationMs: number,
	hyphenator?: HyphenatorFunc,
): LocalLearningData {
	let offset = 0;
	const splitIndices: number[] = [];
	for (const segment of segments.slice(0, -1)) {
		offset += Array.from(segment).length;
		splitIndices.push(offset);
	}
	const pattern = getLocalSyllablePattern(
		word,
		splitIndices,
		referenceEngine,
		hyphenator,
	);
	if (!pattern) return data;

	const parts = getReferenceSyllables(word, referenceEngine, hyphenator);
	const isFast =
		durationMs > 0 &&
		parts !== null &&
		durationMs / parts.syllables.length < FAST_SYLLABLE_DURATION_MS;

	return updateProfile(data, referenceEngine, (profile) => {
		const existing = profile.patterns[pattern.key];
		const current = existing ?? {
			syllableCount: pattern.syllableCount,
			groups: pattern.groups,
			positive: 0,
			negative: 0,
			rejoins: 0,
		};
		return {
			...profile,
			patterns: {
				...profile.patterns,
				[pattern.key]: {
					...current,
					negative: current.negative + (durationMs > 0 && !isFast ? 1 : 0),
					rejoins: current.rejoins + 1,
				},
			},
		};
	});
}

function applyGroups(
	parts: NonNullable<ReturnType<typeof getReferenceSyllables>>,
	groups: number[],
): string[] {
	const syllableGroups: string[] = [];
	let syllableOffset = 0;
	for (const size of groups) {
		syllableGroups.push(
			parts.syllables.slice(syllableOffset, syllableOffset + size).join(""),
		);
		syllableOffset += size;
	}

	syllableGroups[0] =
		parts.chars.slice(0, parts.coreStart).join("") + syllableGroups[0];
	syllableGroups[syllableGroups.length - 1] += parts.chars
		.slice(parts.coreEnd)
		.join("");
	return syllableGroups;
}

export function getLocalLearningSuggestion(
	word: string,
	data: LocalLearningData,
	referenceEngine: SegmentationEngineId,
	hyphenator?: HyphenatorFunc,
): string[] | null {
	const profile = getLocalLearningProfile(data, referenceEngine);
	if (!profile.ready) return null;
	const parts = getReferenceSyllables(word, referenceEngine, hyphenator);
	if (!parts || parts.syllables.length < 2) return null;

	const candidates = Object.values(profile.patterns)
		.filter(
			(pattern) =>
				pattern.syllableCount === parts.syllables.length &&
				pattern.groups.length > 1 &&
				pattern.groups.every((size) => Number.isInteger(size) && size > 0) &&
				pattern.groups.reduce((sum, size) => sum + size, 0) ===
					parts.syllables.length,
		)
		.map((pattern) => ({
			pattern,
			score: pattern.positive - pattern.negative,
		}))
		.filter(({ score }) => score > 0)
		.sort((left, right) => right.score - left.score);

	if (
		candidates.length === 0 ||
		(candidates.length > 1 && candidates[0].score === candidates[1].score)
	) {
		return null;
	}

	return applyGroups(parts, candidates[0].pattern.groups);
}

export function updateLocalLearningPattern(
	data: LocalLearningData,
	referenceEngine: SegmentationEngineId,
	oldKey: string,
	groups: number[],
): LocalLearningData {
	return updateProfile(data, referenceEngine, (profile) => {
		const pattern = profile.patterns[oldKey];
		if (
			!pattern ||
			groups.length < 2 ||
			groups.some((size) => !Number.isInteger(size) || size <= 0) ||
			groups.reduce((sum, size) => sum + size, 0) !== pattern.syllableCount
		) {
			return profile;
		}

		const newKey = getLocalLearningPatternKey(pattern.syllableCount, groups);
		if (newKey === oldKey) return profile;
		const existing = profile.patterns[newKey];
		const patterns = { ...profile.patterns };
		delete patterns[oldKey];
		patterns[newKey] = existing
			? {
					...existing,
					positive: existing.positive + pattern.positive,
					negative: existing.negative + pattern.negative,
					rejoins: existing.rejoins + pattern.rejoins,
				}
			: { ...pattern, groups };
		const seenWords = Object.fromEntries(
			Object.entries(profile.seenWords).map(([word, key]) => [
				word,
				key === oldKey ? newKey : key,
			]),
		);
		return { ...profile, patterns, seenWords };
	});
}

export function deleteLocalLearningPattern(
	data: LocalLearningData,
	referenceEngine: SegmentationEngineId,
	key: string,
): LocalLearningData {
	return updateProfile(data, referenceEngine, (profile) => {
		if (!profile.patterns[key]) return profile;
		const patterns = { ...profile.patterns };
		delete patterns[key];
		const seenWords = Object.fromEntries(
			Object.entries(profile.seenWords).map(([word, patternKey]) => [
				word,
				patternKey === key ? "" : patternKey,
			]),
		);
		return { ...profile, patterns, seenWords };
	});
}
