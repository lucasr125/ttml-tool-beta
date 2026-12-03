import type { LyricLine, TTMLLyric } from "$/types/ttml";

export type LyricDifferenceKind =
	| "current-only"
	| "comparison-only"
	| "changed";

export interface LyricDifference {
	kind: LyricDifferenceKind;
	currentIndex?: number;
	comparisonIndex?: number;
	currentLine?: LyricLine;
	comparisonLine?: LyricLine;
	textChanged: boolean;
	timingChanged: boolean;
	structureChanged: boolean;
}

function lineText(line: LyricLine) {
	return [
		line.words.map((word) => `${word.word}\u0001${word.romanWord}`).join(""),
		line.translatedLyric,
		line.romanLyric,
	]
		.map((part) => part.replace(/\s+/g, " ").trim())
		.join("\u0000");
}

function alignmentKey(line: LyricLine) {
	return lineText(line);
}

function sameNumber(a: number, b: number) {
	return a === b;
}

function timingChanged(a: LyricLine, b: LyricLine) {
	return (
		!sameNumber(a.startTime, b.startTime) ||
		!sameNumber(a.endTime, b.endTime) ||
		a.words.length !== b.words.length ||
		a.words.some(
			(word, index) =>
				!sameNumber(word.startTime, b.words[index].startTime) ||
				!sameNumber(word.endTime, b.words[index].endTime),
		)
	);
}

function structureChanged(a: LyricLine, b: LyricLine) {
	return (
		a.isBG !== b.isBG ||
		a.isDuet !== b.isDuet ||
		a.ignoreSync !== b.ignoreSync ||
		a.agent !== b.agent ||
		a.language !== b.language ||
		a.sectionId !== b.sectionId ||
		a.isLineSynced !== b.isLineSynced ||
		a.geniusHeader !== b.geniusHeader
	);
}

function lcsLengths(
	a: readonly string[],
	aStart: number,
	aEnd: number,
	b: readonly string[],
	bStart: number,
	bEnd: number,
	reverse = false,
) {
	const width = bEnd - bStart;
	let previous = new Uint32Array(width + 1);
	for (let ai = 0; ai < aEnd - aStart; ai++) {
		const current = new Uint32Array(width + 1);
		const aValue = reverse ? a[aEnd - ai - 1] : a[aStart + ai];
		for (let bi = 0; bi < width; bi++) {
			const bValue = reverse ? b[bEnd - bi - 1] : b[bStart + bi];
			current[bi + 1] =
				aValue === bValue
					? previous[bi] + 1
					: Math.max(previous[bi + 1], current[bi]);
		}
		previous = current;
	}
	return previous;
}

function findLcsMatches(
	a: readonly string[],
	aStart: number,
	aEnd: number,
	b: readonly string[],
	bStart: number,
	bEnd: number,
	matches: Array<[number, number]>,
) {
	if (aStart >= aEnd || bStart >= bEnd) return;
	if (aEnd - aStart === 1) {
		const index = b.indexOf(a[aStart], bStart);
		if (index !== -1 && index < bEnd) matches.push([aStart, index]);
		return;
	}

	const aMid = Math.floor((aStart + aEnd) / 2);
	const left = lcsLengths(a, aStart, aMid, b, bStart, bEnd);
	const right = lcsLengths(a, aMid, aEnd, b, bStart, bEnd, true);
	let split = 0;
	let longest = -1;
	for (let index = 0; index <= bEnd - bStart; index++) {
		const length = left[index] + right[bEnd - bStart - index];
		if (length > longest) {
			longest = length;
			split = index;
		}
	}
	const bMid = bStart + split;
	findLcsMatches(a, aStart, aMid, b, bStart, bMid, matches);
	findLcsMatches(a, aMid, aEnd, b, bMid, bEnd, matches);
}

function appendPair(
	differences: LyricDifference[],
	current: LyricLine,
	currentIndex: number,
	comparison: LyricLine,
	comparisonIndex: number,
) {
	const textChanged = lineText(current) !== lineText(comparison);
	const hasTimingChange = timingChanged(current, comparison);
	const hasStructureChange = structureChanged(current, comparison);
	if (!textChanged && !hasTimingChange && !hasStructureChange) return;
	differences.push({
		kind: "changed",
		currentIndex,
		comparisonIndex,
		currentLine: current,
		comparisonLine: comparison,
		textChanged,
		timingChanged: hasTimingChange,
		structureChanged: hasStructureChange,
	});
}

/**
 * Aligns parsed TTML lines by their content, then compares line and word
 * timings. This avoids treating XML formatting or metadata order as a change.
 */
export function compareLyrics(
	current: TTMLLyric,
	comparison: TTMLLyric,
): LyricDifference[] {
	const currentLines = current.lyricLines;
	const comparisonLines = comparison.lyricLines;
	const currentKeys = currentLines.map(alignmentKey);
	const comparisonKeys = comparisonLines.map(alignmentKey);
	const matches: Array<[number, number]> = [];
	findLcsMatches(
		currentKeys,
		0,
		currentKeys.length,
		comparisonKeys,
		0,
		comparisonKeys.length,
		matches,
	);

	const differences: LyricDifference[] = [];
	let currentStart = 0;
	let comparisonStart = 0;

	const appendUnmatched = (currentEnd: number, comparisonEnd: number) => {
		const pairedCount = Math.min(
			currentEnd - currentStart,
			comparisonEnd - comparisonStart,
		);
		for (let offset = 0; offset < pairedCount; offset++) {
			appendPair(
				differences,
				currentLines[currentStart + offset],
				currentStart + offset,
				comparisonLines[comparisonStart + offset],
				comparisonStart + offset,
			);
		}
		for (let index = currentStart + pairedCount; index < currentEnd; index++) {
			differences.push({
				kind: "current-only",
				currentIndex: index,
				currentLine: currentLines[index],
				textChanged: true,
				timingChanged: false,
				structureChanged: false,
			});
		}
		for (
			let index = comparisonStart + pairedCount;
			index < comparisonEnd;
			index++
		) {
			differences.push({
				kind: "comparison-only",
				comparisonIndex: index,
				comparisonLine: comparisonLines[index],
				textChanged: true,
				timingChanged: false,
				structureChanged: false,
			});
		}
	};

	for (const [currentIndex, comparisonIndex] of matches) {
		appendUnmatched(currentIndex, comparisonIndex);
		appendPair(
			differences,
			currentLines[currentIndex],
			currentIndex,
			comparisonLines[comparisonIndex],
			comparisonIndex,
		);
		currentStart = currentIndex + 1;
		comparisonStart = comparisonIndex + 1;
	}
	appendUnmatched(currentLines.length, comparisonLines.length);
	return differences;
}
