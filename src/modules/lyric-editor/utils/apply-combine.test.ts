import { createStore } from "jotai";
import { describe, expect, it } from "vitest";
import {
	segmentationEngineAtom,
	segmentationLearningReferenceEngineAtom,
	segmentationLocalLearningDataAtom,
} from "$/modules/segmentation/states";
import type { LocalLearningData } from "$/modules/segmentation/types";
import { lyricLinesAtom, selectedWordsAtom } from "$/states/main";
import { newLyricLine, newLyricWord, type TTMLLyric } from "$/types/ttml";
import { applyCombine } from "./apply-combine";

describe("applyCombine local learning feedback", () => {
	it("records a rejoin of an active syllable pattern", () => {
		const store = createStore();
		const first = {
			...newLyricWord(),
			word: "e",
			startTime: 100,
			endTime: 600,
		};
		const second = {
			...newLyricWord(),
			word: "verything",
			startTime: 600,
			endTime: 1800,
		};
		const line = { ...newLyricLine(), words: [first, second] };
		store.set(lyricLinesAtom, {
			lyricLines: [line],
			metadata: [],
			marks: [],
			sections: [],
		} satisfies TTMLLyric);
		store.set(selectedWordsAtom, new Set([first.id, second.id]));
		store.set(segmentationEngineAtom, "local-learning");
		store.set(segmentationLearningReferenceEngineAtom, "prosodic");

		const localData: LocalLearningData = {
			profiles: {
				prosodic: {
					manualWordsObserved: 15,
					ready: true,
					seenWords: Object.fromEntries(
						Array.from({ length: 15 }, (_, index) => [
							`observed-${index}`,
							"3:1+2",
						]),
					),
					patterns: {
						"3:1+2": {
							syllableCount: 3,
							groups: [1, 2],
							positive: 4,
							negative: 0,
							rejoins: 0,
						},
					},
				},
			},
		};
		store.set(segmentationLocalLearningDataAtom, localData);

		expect(
			applyCombine(store, 0, { applyToAll: false, ignoreCase: true }),
		).toBe(true);
		expect(store.get(lyricLinesAtom).lyricLines[0].words[0].word).toBe(
			"everything",
		);
		expect(
			store.get(segmentationLocalLearningDataAtom).profiles.prosodic?.patterns[
				"3:1+2"
			],
		).toMatchObject({ positive: 4, negative: 1, rejoins: 1 });
	});
});
