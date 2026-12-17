import { describe, expect, test } from "vitest";
import type { LyricLine, LyricWord, TTMLLyric } from "$/types/ttml";
import { analyzeQuality, applyQCQuickFix, DEFAULT_QC_SETTINGS } from "./logic";

function word(
	id: string,
	text: string,
	startTime: number,
	endTime: number,
): LyricWord {
	return {
		id,
		word: text,
		startTime,
		endTime,
		obscene: false,
		romanWord: "",
	};
}

function line(
	id: string,
	text: string,
	startTime: number,
	endTime: number,
	overrides: Partial<LyricLine> = {},
): LyricLine {
	return {
		id,
		words: [word(`${id}-word`, text, startTime, endTime)],
		translatedLyric: "",
		romanLyric: "",
		isBG: false,
		isDuet: false,
		startTime,
		endTime,
		ignoreSync: false,
		isLineSynced: false,
		language: "auto",
		...overrides,
	};
}

function doc(lines: LyricLine[]): TTMLLyric {
	return { lyricLines: lines, metadata: [], marks: [], sections: [] };
}

describe("quality checker logic", () => {
	test("accepts a valid caption", () => {
		const report = analyzeQuality(
			doc([line("one", "A valid caption", 1000, 3000)]),
		);
		expect(report.issueCount).toBe(0);
		expect(report.lineCount).toBe(1);
		expect(report.approvedPercent).toBeGreaterThanOrEqual(90);
	});

	test("detects empty and duplicate consecutive content", () => {
		const report = analyzeQuality(
			doc([
				line("one", "Hello", 1000, 3000),
				line("two", "Hello", 4000, 6000),
				line("three", "   ", 7000, 9000),
			]),
		);
		expect(report.issues.map((item) => item.checkId)).toContain(
			"consecutive-duplicate",
		);
		expect(report.issues.map((item) => item.checkId)).toContain(
			"empty-caption",
		);
	});

	test("detects overlaps only in matching contexts", () => {
		const report = analyzeQuality(
			doc([
				line("one", "Main", 1000, 4000),
				line("two", "Main", 3000, 5000),
				line("three", "Background", 3000, 5000, { isBG: true }),
			]),
		);
		expect(
			report.issues.filter((item) => item.checkId === "overlapping-captions"),
		).toHaveLength(1);
	});

	test("detects negative, zero, short, and long durations", () => {
		const report = analyzeQuality(
			doc([
				line("negative", "Negative", 3000, 1000),
				line("zero", "Zero", 4000, 4000),
				line("short", "Short", 5000, 5500),
				line("long", "Long", 10000, 40000),
			]),
		);
		expect(report.issues.map((item) => item.checkId)).toEqual(
			expect.arrayContaining([
				"negative-duration",
				"zero-duration",
				"short-duration",
				"long-duration",
			]),
		);
	});

	test("detects high CPS and excessive characters", () => {
		const report = analyzeQuality(
			doc([
				line(
					"fast",
					"This caption is deliberately far too long for a half second",
					1000,
					1500,
				),
			]),
			{ ...DEFAULT_QC_SETTINGS, maxCharactersPerLine: 20 },
		);
		expect(report.issues.map((item) => item.checkId)).toEqual(
			expect.arrayContaining(["characters-per-line", "high-cps"]),
		);
	});

	test("detects duplicate spaces and applies whitespace fixes", () => {
		const original = doc([line("space", "Two  spaces", 1000, 3000)]);
		const report = analyzeQuality(original);
		const fix = report.issues.find(
			(item) => item.checkId === "duplicate-spaces",
		)?.quickFix;
		expect(fix).toEqual({ type: "normalize-whitespace", lineId: "space" });
		const fixed = applyQCQuickFix(original, fix as NonNullable<typeof fix>);
		expect(fixed.lyricLines[0].words[0].word).toBe("Two spaces");
	});

	test("detects outside-media timing", () => {
		const report = analyzeQuality(
			doc([line("late", "Late", 5000, 7000)]),
			DEFAULT_QC_SETTINGS,
			6000,
		);
		expect(report.issues.map((item) => item.checkId)).toContain(
			"outside-media",
		);
	});

	test("detects duplicate internal and generated XML IDs", () => {
		const duplicate = line("same", "One", 1000, 3000);
		const report = analyzeQuality(
			doc([duplicate, { ...duplicate, id: "same" }]),
		);
		expect(report.issues.map((item) => item.checkId)).toContain(
			"duplicate-line-id",
		);
	});

	test("handles large documents without changing the source", () => {
		const lines = Array.from({ length: 5000 }, (_, index) =>
			line(`line-${index}`, `Line ${index}`, index * 3000, index * 3000 + 2000),
		);
		const original = doc(lines);
		const snapshot = structuredClone(original);
		const report = analyzeQuality(original);
		expect(report.lineCount).toBe(5000);
		expect(original).toEqual(snapshot);
	});
});
