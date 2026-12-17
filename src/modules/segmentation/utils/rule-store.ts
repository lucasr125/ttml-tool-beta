import { isTauri } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";
import {
	exists,
	mkdir,
	readTextFile,
	rename,
	writeTextFile,
} from "@tauri-apps/plugin-fs";
import type {
	LocalLearningData,
	LocalLearningPattern,
	LocalLearningProfile,
	SegmentationEngineId,
} from "../types";
import {
	emptyLocalLearningData,
	getLocalLearningProfile,
	normalizeLocalLearningData,
} from "./local-learning";
import { LOCAL_LEARNING_REFERENCE_ENGINES } from "./syllabification-engines";

const LOCAL_USER_ID = "local";

interface SerializedProfile {
	manualWordsObserved: number;
	ready: boolean;
	seenWords: Record<string, string>;
	rules: Record<string, LocalLearningPattern>;
}

interface RuleFile {
	version: 1;
	profiles: Partial<Record<SegmentationEngineId, LocalLearningProfile>>;
}

interface SerializedRuleFile {
	version: 1;
	profiles: Partial<Record<SegmentationEngineId, SerializedProfile>>;
}

export interface RuleStoreFileSystem {
	isTauri(): boolean;
	appDataDir(): Promise<string>;
	join(...paths: string[]): Promise<string>;
	exists(path: string): Promise<boolean>;
	mkdir(path: string, options: { recursive: boolean }): Promise<void>;
	readTextFile(path: string): Promise<string>;
	writeTextFile(path: string, text: string): Promise<void>;
	rename(oldPath: string, newPath: string): Promise<void>;
}

const tauriFileSystem: RuleStoreFileSystem = {
	isTauri,
	appDataDir,
	join,
	exists,
	mkdir,
	readTextFile,
	writeTextFile,
	rename,
};

const languageByEngine: Partial<Record<SegmentationEngineId, string>> = {
	prosodic: "en",
	japanese: "ja",
	silabas: "es",
	"syllabify-fr": "fr",
	syllabify: "ru",
};

export function getLearningLanguage(engine: SegmentationEngineId): string {
	if (engine.startsWith("hyphenation-")) {
		return engine.slice("hyphenation-".length);
	}
	const language = languageByEngine[engine];
	if (!language) {
		throw new Error(`No language mapping for local learning engine: ${engine}`);
	}
	return language;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLocalLearningPattern(value: unknown): value is LocalLearningPattern {
	return (
		isRecord(value) &&
		Number.isSafeInteger(value.syllableCount) &&
		Array.isArray(value.groups) &&
		value.groups.every((size) => Number.isSafeInteger(size) && size > 0) &&
		Number.isSafeInteger(value.positive) &&
		Number.isSafeInteger(value.negative) &&
		Number.isSafeInteger(value.rejoins)
	);
}

function parseProfile(value: unknown): LocalLearningProfile {
	if (!isRecord(value) || !isRecord(value.seenWords)) {
		throw new Error("Invalid local learning profile");
	}
	const rules = isRecord(value.rules)
		? value.rules
		: isRecord(value.patterns)
			? value.patterns
			: null;
	if (!rules) throw new Error("Invalid local learning rules");

	const seenWords: Record<string, string> = {};
	for (const [word, patternKey] of Object.entries(value.seenWords)) {
		if (typeof patternKey !== "string") {
			throw new Error("Invalid observed local learning word");
		}
		seenWords[word] = patternKey;
	}

	const patterns: Record<string, LocalLearningPattern> = {};
	for (const [key, pattern] of Object.entries(rules)) {
		if (!isLocalLearningPattern(pattern)) {
			throw new Error(`Invalid local learning pattern: ${key}`);
		}
		patterns[key] = pattern;
	}

	const storedCount = value.manualWordsObserved;
	const manualWordsObserved =
		typeof storedCount === "number" &&
		Number.isSafeInteger(storedCount) &&
		storedCount >= 0
			? storedCount
			: Object.keys(seenWords).length;
	return {
		manualWordsObserved,
		ready: manualWordsObserved >= 15,
		seenWords,
		patterns,
	};
}

function parseRuleFile(text: string): RuleFile {
	const parsed: unknown = JSON.parse(text);
	if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.profiles)) {
		throw new Error("Invalid local learning rule file");
	}

	const profiles: RuleFile["profiles"] = {};
	for (const [engine, value] of Object.entries(parsed.profiles)) {
		if (
			!LOCAL_LEARNING_REFERENCE_ENGINES.some(
				(reference) => reference.id === engine,
			)
		) {
			throw new Error(`Unknown local learning reference engine: ${engine}`);
		}
		profiles[engine as SegmentationEngineId] = {
			...parseProfile(value),
		};
	}
	return { version: 1, profiles };
}

function serializeProfile(profile: LocalLearningProfile): SerializedProfile {
	return {
		manualWordsObserved: profile.manualWordsObserved,
		ready: profile.ready,
		seenWords: profile.seenWords,
		rules: profile.patterns,
	};
}

export class RuleStore {
	constructor(private readonly fs: RuleStoreFileSystem = tauriFileSystem) {}

	async loadAll(initialData: LocalLearningData): Promise<LocalLearningData> {
		const normalizedInitialData = normalizeLocalLearningData(initialData);
		if (!this.fs.isTauri()) return normalizedInitialData;

		const root = await this.getRoot();
		await this.fs.mkdir(root, { recursive: true });
		const loaded = emptyLocalLearningData();
		const languages = new Set(
			LOCAL_LEARNING_REFERENCE_ENGINES.map(({ id }) => getLearningLanguage(id)),
		);

		for (const language of languages) {
			const path = await this.fs.join(root, `${language}.json`);
			const engines = LOCAL_LEARNING_REFERENCE_ENGINES.filter(
				({ id }) => getLearningLanguage(id) === language,
			).map(({ id }) => id);
			let file: RuleFile;
			if (await this.fs.exists(path)) {
				file = parseRuleFile(await this.fs.readTextFile(path));
			} else {
				const serialized = this.createRuleFile(normalizedInitialData, engines);
				await this.writeAtomically(path, serialized);
				file = parseRuleFile(JSON.stringify(serialized));
			}

			let hasMissingProfile = false;
			for (const engine of engines) {
				const profile =
					file.profiles[engine] ??
					getLocalLearningProfile(normalizedInitialData, engine);
				loaded.profiles[engine] = profile;
				if (!file.profiles[engine]) hasMissingProfile = true;
			}
			if (hasMissingProfile) {
				await this.writeAtomically(path, this.createRuleFile(loaded, engines));
			}
		}

		return normalizeLocalLearningData(loaded);
	}

	async save(
		data: LocalLearningData,
		referenceEngine: SegmentationEngineId,
	): Promise<void> {
		if (!this.fs.isTauri()) return;

		const language = getLearningLanguage(referenceEngine);
		const engines = LOCAL_LEARNING_REFERENCE_ENGINES.filter(
			({ id }) => getLearningLanguage(id) === language,
		).map(({ id }) => id);
		const root = await this.getRoot();
		await this.fs.mkdir(root, { recursive: true });
		const path = await this.fs.join(root, `${language}.json`);
		await this.writeAtomically(path, this.createRuleFile(data, engines));
	}

	private async getRoot(): Promise<string> {
		return this.fs.join(
			await this.fs.appDataDir(),
			"data",
			"rules",
			LOCAL_USER_ID,
		);
	}

	private createRuleFile(
		data: LocalLearningData,
		engines: SegmentationEngineId[],
	): SerializedRuleFile {
		const profiles: SerializedRuleFile["profiles"] = {};
		for (const engine of engines) {
			profiles[engine] = serializeProfile(
				getLocalLearningProfile(data, engine),
			);
		}
		return { version: 1, profiles };
	}

	private async writeAtomically(
		path: string,
		file: SerializedRuleFile,
	): Promise<void> {
		const temporaryPath = `${path}.tmp`;
		await this.fs.writeTextFile(temporaryPath, JSON.stringify(file, null, 2));
		await this.fs.rename(temporaryPath, path);
	}
}
