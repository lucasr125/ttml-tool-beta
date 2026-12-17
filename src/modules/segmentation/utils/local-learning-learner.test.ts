import { createStore } from "jotai";
import { describe, expect, it, vi } from "vitest";
import {
	segmentationLearningModeAtom,
	segmentationLearningReferenceEngineAtom,
	segmentationLocalLearningDataAtom,
} from "../states";
import type { LocalLearningData } from "../types";
import { emptyLocalLearningData } from "./local-learning";
import { LocalLearningLearner } from "./local-learning-learner";
import { getSyllabificationEngine } from "./syllabification-engines";

describe("LocalLearningLearner", () => {
	it("restores learned rules and readiness during initialization", async () => {
		const store = createStore();
		const data: LocalLearningData = {
			profiles: {
				prosodic: {
					manualWordsObserved: 15,
					ready: true,
					seenWords: { everything: "3:1+2" },
					patterns: {
						"3:1+2": {
							syllableCount: 3,
							groups: [1, 2],
							positive: 1,
							negative: 0,
							rejoins: 0,
						},
					},
				},
			},
		};
		store.set(segmentationLearningReferenceEngineAtom, "prosodic");
		store.set(segmentationLocalLearningDataAtom, emptyLocalLearningData());
		store.set(segmentationLearningModeAtom, true);
		const learner = new LocalLearningLearner(store, {
			loadAll: vi.fn(async () => data),
			save: vi.fn(async () => {}),
		});

		await learner.initialize();

		expect(learner.getStatus()).toMatchObject({
			manualWordsObserved: 15,
			ready: true,
			rules: { "3:1+2": expect.objectContaining({ positive: 1 }) },
		});
		expect(store.get(segmentationLearningModeAtom)).toBe(false);
	});

	it("persists each manual cut and becomes ready after 15 observations", async () => {
		const store = createStore();
		store.set(segmentationLearningReferenceEngineAtom, "prosodic");
		store.set(segmentationLocalLearningDataAtom, emptyLocalLearningData());
		store.set(segmentationLearningModeAtom, true);
		const ruleStore = {
			loadAll: vi.fn(async (data: LocalLearningData) => data),
			save: vi.fn(async () => {
				activeSaves++;
				maxConcurrentSaves = Math.max(maxConcurrentSaves, activeSaves);
				await Promise.resolve();
				activeSaves--;
			}),
		};
		const learner = new LocalLearningLearner(store, ruleStore);
		const firstSyllable =
			getSyllabificationEngine("prosodic").split("everything")[0];
		const cut = {
			word: "everything",
			splitIndices: [Array.from(firstSyllable).length],
		};
		let activeSaves = 0;
		let maxConcurrentSaves = 0;

		await learner.initialize();
		const statuses = await Promise.all(
			Array.from({ length: 15 }, () => learner.observeManualCut(cut)),
		);
		const status = statuses[statuses.length - 1];

		expect(status).toMatchObject({
			manualWordsObserved: 15,
			ready: true,
		});
		expect(Object.keys(status.rules)).toHaveLength(1);
		expect(ruleStore.save).toHaveBeenCalledTimes(15);
		expect(ruleStore.save).toHaveBeenLastCalledWith(
			expect.objectContaining({
				profiles: expect.objectContaining({
					prosodic: expect.objectContaining({
						manualWordsObserved: 15,
						ready: true,
						patterns: expect.objectContaining({
							"3:1+2": expect.objectContaining({ positive: 1 }),
						}),
					}),
				}),
			}),
			"prosodic",
		);
		expect(store.get(segmentationLearningModeAtom)).toBe(false);
		expect(maxConcurrentSaves).toBe(1);

		store.set(segmentationLearningModeAtom, true);
		const additionalObservation = await learner.observeManualCut(cut);
		expect(additionalObservation.manualWordsObserved).toBe(16);
		expect(additionalObservation.ready).toBe(true);
		expect(store.get(segmentationLearningModeAtom)).toBe(true);
		expect(ruleStore.save).toHaveBeenCalledTimes(16);
	});
});
