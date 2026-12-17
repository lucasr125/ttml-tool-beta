import type { createStore } from "jotai";
import {
	segmentationEngineAtom,
	segmentationLearningHyphenatorAtom,
	segmentationLearningReferenceEngineAtom,
	segmentationLocalLearningDataAtom,
} from "$/modules/segmentation/states";
import {
	getLocalLearningProfile,
	getLocalSyllablePattern,
	recordLocalLearningRejoin,
} from "$/modules/segmentation/utils/local-learning";
import { learner } from "$/modules/segmentation/utils/local-learning-learner";
import {
	lyricLinesAtom,
	selectedLinesAtom,
	selectedWordsAtom,
} from "$/states/main";
import { error as logError } from "$/utils/logging";
import {
	type CombineOptions,
	combineSelection,
	getCombineWordSelection,
} from "./combine-words";

type Store = ReturnType<typeof createStore>;

/**
 * Combines the selected words of a line and selects the combined word, so in
 * Time mode the sync keys carry on from it. Returns false when there was
 * nothing to combine.
 */
export function applyCombine(
	store: Store,
	lineIndex: number,
	options: CombineOptions,
): boolean {
	const document = store.get(lyricLinesAtom);
	const selectedWordIds = store.get(selectedWordsAtom);
	const line = document.lyricLines[lineIndex];
	const selection = line
		? getCombineWordSelection(line.words, selectedWordIds)
		: null;
	const result = combineSelection(
		document.lyricLines,
		lineIndex,
		selectedWordIds,
		options,
	);
	if (!result) return false;
	if (
		store.get(segmentationEngineAtom) === "local-learning" &&
		selection?.isContiguous &&
		selection.words.every((word) => !/\s/u.test(word.word))
	) {
		const word = selection.words.map((part) => part.word).join("");
		const splitIndices: number[] = [];
		let offset = 0;
		for (const part of selection.words.slice(0, -1)) {
			offset += Array.from(part.word).length;
			splitIndices.push(offset);
		}
		const referenceEngine = store.get(segmentationLearningReferenceEngineAtom);
		const loadedHyphenator = store.get(segmentationLearningHyphenatorAtom);
		const hyphenator =
			loadedHyphenator?.engine === referenceEngine
				? loadedHyphenator.func
				: undefined;
		const pattern = getLocalSyllablePattern(
			word,
			splitIndices,
			referenceEngine,
			hyphenator,
		);
		const profile = getLocalLearningProfile(
			store.get(segmentationLocalLearningDataAtom),
			referenceEngine,
		);
		const learned = pattern ? profile.patterns[pattern.key] : undefined;
		if (pattern && learned && learned.positive > 0) {
			const timedWords = selection.words.filter(
				(part) => part.startTime !== 0 || part.endTime !== 0,
			);
			const startTime =
				timedWords.length > 0
					? Math.min(...timedWords.map((part) => part.startTime))
					: 0;
			const endTime =
				timedWords.length > 0
					? Math.max(...timedWords.map((part) => part.endTime))
					: 0;
			const updatedData = recordLocalLearningRejoin(
				store.get(segmentationLocalLearningDataAtom),
				word,
				selection.words.map((part) => part.word),
				referenceEngine,
				Math.max(0, endTime - startTime),
				hyphenator,
			);
			store.set(segmentationLocalLearningDataAtom, updatedData);
			void learner
				.persistData(updatedData, referenceEngine)
				.catch((error: unknown) =>
					logError("Failed to save local learning rejoin feedback", error),
				);
		}
	}
	store.set(lyricLinesAtom, { ...document, lyricLines: result.lines });
	if (result.combinedId) {
		store.set(selectedWordsAtom, new Set([result.combinedId]));
		store.set(selectedLinesAtom, new Set([result.lines[lineIndex].id]));
	}
	return true;
}
