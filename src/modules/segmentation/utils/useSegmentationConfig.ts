import { useAtomValue } from "jotai";
import { useEffect, useMemo, useState } from "react";
import {
	segmentationCustomRulesAtom,
	segmentationEngineAtom,
	segmentationIgnoreListTextAtom,
	segmentationLearnedRulesAtom,
	segmentationLearningModeAtom,
	segmentationLearningReferenceEngineAtom,
	segmentationLocalLearningDataAtom,
	segmentationPunctuationModeAtom,
	segmentationPunctuationWeightAtom,
	segmentationRemoveEmptySegmentsAtom,
	segmentationSplitCJKAtom,
	segmentationSplitEnglishAtom,
} from "../states";
import type {
	HyphenatorFunc,
	SegmentationConfig,
	SegmentationEngineId,
} from "../types";
import { loadHyphenator } from "../utils/hyphen-loader";
import { getHyphenationLanguage } from "./syllabification-engines";

/**
 * @param engineOverride An engine picked but not saved yet, such as the one
 * selected in the Auto segment dialog. The hyphenator is loaded for it.
 */
export const useSegmentationConfig = (
	engineOverride?: SegmentationEngineId,
) => {
	const splitCJK = useAtomValue(segmentationSplitCJKAtom);
	const splitEnglish = useAtomValue(segmentationSplitEnglishAtom);
	const savedEngine = useAtomValue(segmentationEngineAtom);
	const engine = engineOverride ?? savedEngine;
	const punctuationMode = useAtomValue(segmentationPunctuationModeAtom);
	const punctuationWeightStr = useAtomValue(segmentationPunctuationWeightAtom);
	const removeEmptySegments = useAtomValue(segmentationRemoveEmptySegmentsAtom);
	const ignoreListText = useAtomValue(segmentationIgnoreListTextAtom);
	const customRules = useAtomValue(segmentationCustomRulesAtom);
	const learnedRules = useAtomValue(segmentationLearnedRulesAtom);
	const localLearningData = useAtomValue(segmentationLocalLearningDataAtom);
	const learningReferenceEngine = useAtomValue(
		segmentationLearningReferenceEngineAtom,
	);
	const localLearningMode = useAtomValue(segmentationLearningModeAtom);
	const hyphenationEngine =
		engine === "local-learning" ? learningReferenceEngine : engine;

	// The loaded hyphenator remembers its language, so a switch from one
	// hyphenation engine to another never runs the old patterns while the new
	// ones load.
	const [loaded, setLoaded] = useState<{
		language: string;
		func: HyphenatorFunc;
	}>();
	const [isLoading, setIsLoading] = useState(false);
	const language = getHyphenationLanguage(hyphenationEngine);
	const needsHyphenator = splitEnglish || engine === "local-learning";
	const hyphenator =
		needsHyphenator && loaded && loaded.language === language
			? loaded.func
			: undefined;

	useEffect(() => {
		let isMounted = true;
		const fetchHyphenator = async () => {
			const targetEngine =
				engine === "local-learning" ? learningReferenceEngine : engine;
			const language = getHyphenationLanguage(targetEngine);
			if (!(splitEnglish || engine === "local-learning") || !language) {
				setIsLoading(false);
				return;
			}
			setIsLoading(true);
			const func = await loadHyphenator(language);
			if (isMounted) {
				setLoaded(func ? { language, func } : undefined);
				setIsLoading(false);
			}
		};
		fetchHyphenator();
		return () => {
			isMounted = false;
		};
	}, [engine, learningReferenceEngine, splitEnglish]);

	const config = useMemo((): SegmentationConfig => {
		const weight = parseFloat(punctuationWeightStr);
		const finalPunctuationWeight = Number.isNaN(weight) ? 0.2 : weight;

		const ignoreList = new Set(
			ignoreListText.split("\n").filter((line) => line.trim() !== ""),
		);

		return {
			engine,
			splitCJK,
			splitEnglish,
			punctuationMode,
			punctuationWeight: finalPunctuationWeight,
			removeEmptySegments,
			ignoreList,
			customRules,
			learnedRules,
			localLearningData,
			learningReferenceEngine,
			localLearningMode,
			hyphenator,
		};
	}, [
		engine,
		splitCJK,
		splitEnglish,
		punctuationMode,
		punctuationWeightStr,
		removeEmptySegments,
		ignoreListText,
		customRules,
		learnedRules,
		localLearningData,
		learningReferenceEngine,
		localLearningMode,
		hyphenator,
	]);

	return {
		config,
		isLoading,
	};
};
