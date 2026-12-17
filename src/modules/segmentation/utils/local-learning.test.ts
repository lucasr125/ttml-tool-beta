import { describe, expect, it } from "vitest";
import { newLyricWord } from "$/types/ttml";
import type { SegmentationConfig } from "../types";
import {
	emptyLocalLearningData,
	getLocalLearningSuggestion,
	getLocalLearningWordCount,
	recordLocalLearningObservation,
	recordLocalLearningRejoin,
	recordLocalLearningSplit,
} from "./local-learning";
import { segmentWord } from "./segmentation";
import { getSyllabificationEngine } from "./syllabification-engines";

const referenceEngine = "prosodic";
const examples = [
	"everything",
	"idea",
	"actually",
	"anyone",
	"exactly",
	"whatever",
	"everyone",
	"serious",
	"possible",
	"lieutenant",
	"officer",
	"terrible",
	"forever",
	"interesting",
	"interested",
];

function teachFirstSyllable(
	data: ReturnType<typeof emptyLocalLearningData>,
	word: string,
) {
	const syllables = getSyllabificationEngine(referenceEngine).split(word);
	return recordLocalLearningSplit(
		data,
		word,
		[Array.from(syllables[0]).length],
		referenceEngine,
	);
}

function observeManualCut(
	data: ReturnType<typeof emptyLocalLearningData>,
	word: string,
) {
	return recordLocalLearningObservation(
		teachFirstSyllable(data, word),
		referenceEngine,
	);
}

describe("local learning segmentation", () => {
	it("waits for 15 manual observations and applies the pattern to new words", () => {
		let data = emptyLocalLearningData();
		for (const word of examples.slice(0, 14))
			data = observeManualCut(data, word);

		expect(getLocalLearningWordCount(data, referenceEngine)).toBe(14);
		expect(
			getLocalLearningSuggestion("radio", data, referenceEngine),
		).toBeNull();

		data = observeManualCut(data, examples[14]);
		expect(getLocalLearningWordCount(data, referenceEngine)).toBe(15);

		const targetSyllables =
			getSyllabificationEngine(referenceEngine).split("radio");
		expect(getLocalLearningSuggestion("radio", data, referenceEngine)).toEqual([
			targetSyllables[0],
			targetSyllables.slice(1).join(""),
		]);
	});

	it("blocks automatic cuts while learning and applies them after readiness", () => {
		let data = emptyLocalLearningData();
		for (const word of examples) data = observeManualCut(data, word);
		const config: SegmentationConfig = {
			engine: "local-learning",
			splitCJK: true,
			splitEnglish: true,
			punctuationWeight: 0.2,
			punctuationMode: "merge",
			removeEmptySegments: true,
			ignoreList: new Set(),
			customRules: new Map(),
			learnedRules: new Map([["radio", [2]]]),
			localLearningData: data,
			learningReferenceEngine: referenceEngine,
			localLearningMode: true,
		};

		const word = {
			...newLyricWord(),
			word: "radio",
			startTime: 0,
			endTime: 800,
		};
		expect(segmentWord(word, config).map(({ word }) => word)).toEqual([
			"radio",
		]);

		const targetSyllables =
			getSyllabificationEngine(referenceEngine).split("radio");
		expect(
			segmentWord(word, { ...config, localLearningMode: false }).map(
				({ word }) => word,
			),
		).toEqual([targetSyllables[0], targetSyllables.slice(1).join("")]);
	});

	it("counts repeated observations while consolidating identical patterns", () => {
		let data = observeManualCut(emptyLocalLearningData(), "everything");
		data = observeManualCut(data, "EVERYTHING");
		expect(getLocalLearningWordCount(data, referenceEngine)).toBe(2);
		expect(
			Object.keys(data.profiles[referenceEngine]?.patterns ?? {}),
		).toHaveLength(1);
	});

	it("treats fast rejoining as attention, not a penalty", () => {
		let data = observeManualCut(emptyLocalLearningData(), "everything");

		data = recordLocalLearningRejoin(
			data,
			"everything",
			["e", "verything"],
			referenceEngine,
			100,
		);
		const profile = data.profiles[referenceEngine];
		const pattern = Object.values(profile?.patterns ?? {})[0];
		expect(pattern).toMatchObject({ positive: 1, negative: 0, rejoins: 1 });
	});

	it("penalizes a rejoined pattern at a slower duration", () => {
		let data = observeManualCut(emptyLocalLearningData(), "everything");
		data = recordLocalLearningRejoin(
			data,
			"everything",
			["e", "verything"],
			referenceEngine,
			1800,
		);
		const pattern = Object.values(
			data.profiles[referenceEngine]?.patterns ?? {},
		)[0];
		expect(pattern).toMatchObject({ positive: 1, negative: 1, rejoins: 1 });
	});

	it("does not apply equally scored conflicting patterns", () => {
		const seenWords = Object.fromEntries(
			Array.from({ length: 15 }, (_, index) => [`observed-${index}`, ""]),
		);
		const data = {
			profiles: {
				prosodic: {
					manualWordsObserved: 15,
					ready: true,
					seenWords,
					patterns: {
						"3:1+2": {
							syllableCount: 3,
							groups: [1, 2],
							positive: 2,
							negative: 0,
							rejoins: 0,
						},
						"3:2+1": {
							syllableCount: 3,
							groups: [2, 1],
							positive: 2,
							negative: 0,
							rejoins: 0,
						},
					},
				},
			},
		};

		expect(
			getLocalLearningSuggestion("radio", data, referenceEngine),
		).toBeNull();
	});
});
