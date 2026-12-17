import { globalStore } from "$/states/store";
import {
	segmentationLearningModeAtom,
	segmentationLearningReferenceEngineAtom,
	segmentationLocalLearningDataAtom,
} from "../states";
import type {
	HyphenatorFunc,
	LocalLearningData,
	SegmentationEngineId,
} from "../types";
import {
	getLocalLearningProfile,
	recordLocalLearningObservation,
	recordLocalLearningSplit,
} from "./local-learning";
import { RuleStore } from "./rule-store";

export interface ManualCut {
	word: string;
	splitIndices: number[];
	hyphenator?: HyphenatorFunc;
}

export interface LocalLearningStatus {
	manualWordsObserved: number;
	rules: ReturnType<typeof getLocalLearningProfile>["patterns"];
	ready: boolean;
}

export interface LocalLearningRuleStore {
	loadAll(data: LocalLearningData): Promise<LocalLearningData>;
	save(
		data: LocalLearningData,
		referenceEngine: SegmentationEngineId,
	): Promise<void>;
}

export class LocalLearningLearner {
	private initialization?: Promise<void>;
	private persistenceQueue: Promise<void> = Promise.resolve();

	constructor(
		private readonly store: typeof globalStore = globalStore,
		private readonly ruleStore: LocalLearningRuleStore = new RuleStore(),
	) {}

	initialize(): Promise<void> {
		if (!this.initialization) {
			const loading = this.load();
			this.initialization = loading.catch((error: unknown) => {
				this.initialization = undefined;
				throw error;
			});
		}
		return this.initialization;
	}

	getStatus(
		referenceEngine = this.store.get(segmentationLearningReferenceEngineAtom),
	): LocalLearningStatus {
		const profile = getLocalLearningProfile(
			this.store.get(segmentationLocalLearningDataAtom),
			referenceEngine,
		);
		return {
			manualWordsObserved: profile.manualWordsObserved,
			rules: profile.patterns,
			ready: profile.ready,
		};
	}

	async observeManualCut(cut: ManualCut): Promise<LocalLearningStatus> {
		await this.initialize();
		const referenceEngine = this.store.get(
			segmentationLearningReferenceEngineAtom,
		);
		const wasReady = this.getStatus(referenceEngine).ready;
		const currentData = this.store.get(segmentationLocalLearningDataAtom);
		const dataWithRule = recordLocalLearningSplit(
			currentData,
			cut.word,
			cut.splitIndices,
			referenceEngine,
			cut.hyphenator,
		);
		const nextData = recordLocalLearningObservation(
			dataWithRule,
			referenceEngine,
		);

		this.store.set(segmentationLocalLearningDataAtom, nextData);
		const status = this.getStatus(referenceEngine);
		if (!wasReady && status.ready) {
			this.store.set(segmentationLearningModeAtom, false);
		}

		await this.saveInOrder(nextData, referenceEngine);
		return status;
	}

	async persistData(
		data: LocalLearningData,
		referenceEngine = this.store.get(segmentationLearningReferenceEngineAtom),
	): Promise<void> {
		await this.saveInOrder(data, referenceEngine);
	}

	private saveInOrder(
		data: LocalLearningData,
		referenceEngine: SegmentationEngineId,
	): Promise<void> {
		const save = this.persistenceQueue.then(
			() => this.ruleStore.save(data, referenceEngine),
			() => this.ruleStore.save(data, referenceEngine),
		);
		this.persistenceQueue = save;
		return save;
	}

	private async load(): Promise<void> {
		const initialData = this.store.get(segmentationLocalLearningDataAtom);
		const loadedData = await this.ruleStore.loadAll(initialData);
		this.store.set(segmentationLocalLearningDataAtom, loadedData);
		if (this.getStatus().ready) {
			this.store.set(segmentationLearningModeAtom, false);
		}
	}
}

export const learner = new LocalLearningLearner();
