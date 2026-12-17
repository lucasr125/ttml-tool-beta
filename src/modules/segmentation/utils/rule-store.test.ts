import { describe, expect, it } from "vitest";
import type { LocalLearningData } from "../types";
import { emptyLocalLearningData } from "./local-learning";
import { RuleStore, type RuleStoreFileSystem } from "./rule-store";

class MemoryRuleStoreFileSystem implements RuleStoreFileSystem {
	files = new Map<string, string>();
	operations: string[] = [];

	isTauri() {
		return true;
	}

	async appDataDir() {
		return "C:\\appdata";
	}

	async join(...paths: string[]) {
		return paths.join("\\");
	}

	async exists(path: string) {
		return this.files.has(path);
	}

	async mkdir(path: string) {
		this.operations.push(`mkdir:${path}`);
	}

	async readTextFile(path: string) {
		const content = this.files.get(path);
		if (content === undefined) throw new Error(`Missing file: ${path}`);
		return content;
	}

	async writeTextFile(path: string, text: string) {
		this.operations.push(`write:${path}`);
		this.files.set(path, text);
	}

	async rename(oldPath: string, newPath: string) {
		this.operations.push(`rename:${oldPath}->${newPath}`);
		const content = this.files.get(oldPath);
		if (content === undefined) throw new Error(`Missing file: ${oldPath}`);
		this.files.set(newPath, content);
		this.files.delete(oldPath);
	}
}

const englishRuleFile = "C:\\appdata\\data\\rules\\local\\en.json";

describe("RuleStore", () => {
	it("creates an initial language file when none exists", async () => {
		const fs = new MemoryRuleStoreFileSystem();
		const store = new RuleStore(fs);

		const data = await store.loadAll(emptyLocalLearningData());

		expect(data.profiles.prosodic).toMatchObject({
			manualWordsObserved: 0,
			ready: false,
			seenWords: {},
			patterns: {},
		});
		expect(JSON.parse(fs.files.get(englishRuleFile) ?? "{}")).toMatchObject({
			version: 1,
			profiles: {
				prosodic: {
					manualWordsObserved: 0,
					ready: false,
					rules: {},
				},
			},
		});
	});

	it("restores learned rules and observation status from the language file", async () => {
		const fs = new MemoryRuleStoreFileSystem();
		fs.files.set(
			englishRuleFile,
			JSON.stringify({
				version: 1,
				profiles: {
					prosodic: {
						manualWordsObserved: 15,
						ready: true,
						seenWords: { everything: "4:1+3" },
						rules: {
							"4:1+3": {
								syllableCount: 4,
								groups: [1, 3],
								positive: 1,
								negative: 0,
								rejoins: 0,
							},
						},
					},
				},
			}),
		);

		const data = await new RuleStore(fs).loadAll(emptyLocalLearningData());

		expect(data.profiles.prosodic).toMatchObject({
			manualWordsObserved: 15,
			ready: true,
			seenWords: { everything: "4:1+3" },
			patterns: {
				"4:1+3": { positive: 1, groups: [1, 3] },
			},
		});
	});

	it("writes a temporary file before atomically renaming it", async () => {
		const fs = new MemoryRuleStoreFileSystem();
		const data: LocalLearningData = {
			profiles: {
				prosodic: {
					manualWordsObserved: 1,
					ready: false,
					seenWords: { everything: "4:1+3" },
					patterns: {
						"4:1+3": {
							syllableCount: 4,
							groups: [1, 3],
							positive: 1,
							negative: 0,
							rejoins: 0,
						},
					},
				},
			},
		};

		await new RuleStore(fs).save(data, "prosodic");

		const writeIndex = fs.operations.indexOf(`write:${englishRuleFile}.tmp`);
		const renameIndex = fs.operations.indexOf(
			`rename:${englishRuleFile}.tmp->${englishRuleFile}`,
		);
		expect(writeIndex).toBeGreaterThan(-1);
		expect(renameIndex).toBeGreaterThan(writeIndex);
		expect(fs.files.has(`${englishRuleFile}.tmp`)).toBe(false);
		expect(
			JSON.parse(fs.files.get(englishRuleFile) ?? "{}").profiles.prosodic,
		).toMatchObject({
			manualWordsObserved: 1,
			rules: { "4:1+3": { positive: 1 } },
		});
	});
});
