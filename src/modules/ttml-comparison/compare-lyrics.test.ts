import { describe, expect, it } from "vitest";
import type { LyricLine, TTMLLyric } from "$/types/ttml";
import { compareLyrics } from "./compare-lyrics";

function line(
	text: string,
	startTime: number,
	endTime: number,
	wordTimes?: Array<[number, number]>,
): LyricLine {
	const pieces = text.split("|");
	return {
		id: `line-${text}`,
		words: pieces.map((word, index) => ({
			id: `word-${text}-${index}`,
			word,
			startTime: wordTimes?.[index]?.[0] ?? startTime,
			endTime: wordTimes?.[index]?.[1] ?? endTime,
			obscene: false,
			romanWord: "",
		})),
		translatedLyric: "",
		romanLyric: "",
		isBG: false,
		isDuet: false,
		startTime,
		endTime,
		ignoreSync: false,
	};
}

function lyricLines(...lyricLines: LyricLine[]): TTMLLyric {
	return { lyricLines, metadata: [] };
}

describe("compareLyrics", () => {
	it("ignores inserted XML-independent lines when aligning shared lyrics", () => {
		const differences = compareLyrics(
			lyricLines(line("one", 0, 1000), line("three", 2000, 3000)),
			lyricLines(
				line("one", 0, 1000),
				line("two", 1000, 2000),
				line("three", 2000, 3000),
			),
		);

		expect(differences).toMatchObject([
			{ kind: "comparison-only", comparisonIndex: 1 },
		]);
	});

	it("reports content and line or word timing changes separately", () => {
		const differences = compareLyrics(
			lyricLines(
				line("hello| world", 100, 800, [
					[100, 300],
					[400, 800],
				]),
			),
			lyricLines(
				line("hello| there", 150, 850, [
					[150, 300],
					[450, 850],
				]),
			),
		);

		expect(differences).toMatchObject([
			{
				kind: "changed",
				textChanged: true,
				timingChanged: true,
			},
		]);
	});

	it("does not report equal parsed lines as differences", () => {
		expect(
			compareLyrics(
				lyricLines(line("same", 100, 800)),
				lyricLines(line("same", 100, 800)),
			),
		).toEqual([]);
	});

	it("reports timing changes when the lyric text is unchanged", () => {
		const differences = compareLyrics(
			lyricLines(line("same", 100, 800)),
			lyricLines(line("same", 150, 850)),
		);

		expect(differences).toMatchObject([
			{ kind: "changed", textChanged: false, timingChanged: true },
		]);
	});

	it("reports word timing changes when line timing and text are unchanged", () => {
		const differences = compareLyrics(
			lyricLines(line("same", 100, 800, [[100, 800]])),
			lyricLines(line("same", 100, 800, [[150, 800]])),
		);

		expect(differences).toMatchObject([
			{ kind: "changed", textChanged: false, timingChanged: true },
		]);
	});

	it("reports lines that exist on only one side and TTML structure changes", () => {
		const current = line("same", 100, 800);
		const changedStructure = { ...line("same", 100, 800), isBG: true };
		const differences = compareLyrics(
			lyricLines(current, line("removed", 900, 1200)),
			lyricLines(changedStructure),
		);

		expect(differences).toMatchObject([
			{ kind: "changed", structureChanged: true },
			{ kind: "current-only" },
		]);
	});
});
