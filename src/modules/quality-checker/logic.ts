import { produceTTMLText } from "$/modules/project/logic/ttml-export";
import type { LyricLine, TTMLLyric } from "$/types/ttml";

export type QCSeverity = "error" | "warning" | "suggestion";
export type QCCategory = "sync" | "readability" | "content" | "structural";

export interface QCSettings {
	maxCharactersPerLine: number;
	maxLinesPerCaption: number;
	maxCps: number;
	maxWpm: number;
	minDurationMs: number;
	maxDurationMs: number;
	minGapMs: number;
	checkOverlaps: boolean;
	checkReadability: boolean;
	checkContent: boolean;
	checkStructural: boolean;
}

export const DEFAULT_QC_SETTINGS: QCSettings = {
	maxCharactersPerLine: 42,
	maxLinesPerCaption: 2,
	maxCps: 21,
	maxWpm: 300,
	minDurationMs: 1000,
	maxDurationMs: 20000,
	minGapMs: 500,
	checkOverlaps: true,
	checkReadability: true,
	checkContent: true,
	checkStructural: true,
};

export type QCQuickFix =
	| { type: "normalize-whitespace"; lineId: string }
	| { type: "trim-whitespace"; lineId: string }
	| { type: "fix-negative-duration"; lineId: string };

export interface QCIssue {
	id: string;
	checkId: string;
	category: QCCategory;
	severity: QCSeverity;
	title: string;
	description: string;
	lineIndex?: number;
	lineId?: string;
	timeMs?: number;
	text?: string;
	reason: string;
	correction?: string;
	quickFix?: QCQuickFix;
}

export interface QCReport {
	lineCount: number;
	issueCount: number;
	errorCount: number;
	warningCount: number;
	suggestionCount: number;
	passedChecks: number;
	approvedPercent: number;
	issues: QCIssue[];
}

function normalizeSettings(value: unknown): QCSettings {
	if (!value || typeof value !== "object") return { ...DEFAULT_QC_SETTINGS };
	const input = value as Partial<QCSettings>;
	const numberOrDefault = (key: keyof QCSettings, fallback: number) =>
		typeof input[key] === "number" && Number.isFinite(input[key])
			? Math.max(0, input[key] as number)
			: fallback;
	return {
		maxCharactersPerLine: numberOrDefault(
			"maxCharactersPerLine",
			DEFAULT_QC_SETTINGS.maxCharactersPerLine,
		),
		maxLinesPerCaption: numberOrDefault(
			"maxLinesPerCaption",
			DEFAULT_QC_SETTINGS.maxLinesPerCaption,
		),
		maxCps: numberOrDefault("maxCps", DEFAULT_QC_SETTINGS.maxCps),
		maxWpm: numberOrDefault("maxWpm", DEFAULT_QC_SETTINGS.maxWpm),
		minDurationMs: numberOrDefault(
			"minDurationMs",
			DEFAULT_QC_SETTINGS.minDurationMs,
		),
		maxDurationMs: numberOrDefault(
			"maxDurationMs",
			DEFAULT_QC_SETTINGS.maxDurationMs,
		),
		minGapMs: numberOrDefault("minGapMs", DEFAULT_QC_SETTINGS.minGapMs),
		checkOverlaps:
			typeof input.checkOverlaps === "boolean"
				? input.checkOverlaps
				: DEFAULT_QC_SETTINGS.checkOverlaps,
		checkReadability:
			typeof input.checkReadability === "boolean"
				? input.checkReadability
				: DEFAULT_QC_SETTINGS.checkReadability,
		checkContent:
			typeof input.checkContent === "boolean"
				? input.checkContent
				: DEFAULT_QC_SETTINGS.checkContent,
		checkStructural:
			typeof input.checkStructural === "boolean"
				? input.checkStructural
				: DEFAULT_QC_SETTINGS.checkStructural,
	};
}

export function normalizeQCSettings(value: unknown): QCSettings {
	return normalizeSettings(value);
}

export function lineText(line: LyricLine): string {
	return [
		...line.words.map((word) => word.word),
		line.translatedLyric ? ` ${line.translatedLyric}` : "",
	]
		.join("")
		.trim();
}

function issue(
	checkId: string,
	category: QCCategory,
	severity: QCSeverity,
	title: string,
	description: string,
	reason: string,
	options: Partial<QCIssue> = {},
): QCIssue {
	return {
		id: `${checkId}-${options.lineId ?? options.lineIndex ?? "document"}-${options.timeMs ?? 0}`,
		checkId,
		category,
		severity,
		title,
		description,
		reason,
		...options,
	};
}

function isMeaningfulText(text: string): boolean {
	return text.replace(/[\p{L}\p{N}]/gu, "").trim().length < text.trim().length;
}

function hasUnexpectedControlCharacter(text: string): boolean {
	return Array.from(text).some((character) => {
		const code = character.charCodeAt(0);
		return (
			code === 0 ||
			(code >= 1 && code <= 8) ||
			code === 11 ||
			code === 12 ||
			(code >= 14 && code <= 31) ||
			(code >= 127 && code <= 159)
		);
	});
}

function removeControlCharacters(text: string): string {
	return Array.from(text)
		.filter((character) => !hasUnexpectedControlCharacter(character))
		.join("");
}

function contextKey(line: LyricLine): string {
	return [
		line.isBG ? "bg" : "main",
		line.isDuet ? "duet" : "single",
		line.language ?? "auto",
		line.sectionId ?? "",
	].join("|");
}

export function analyzeQuality(
	doc: TTMLLyric,
	settingsInput: unknown = DEFAULT_QC_SETTINGS,
	mediaDurationMs?: number,
): QCReport {
	const settings = normalizeQCSettings(settingsInput);
	const issues: QCIssue[] = [];
	const lines = doc.lyricLines;

	const ordered = lines
		.map((line, index) => ({ line, index }))
		.filter(({ line }) => line.endTime > 0 || line.startTime > 0)
		.sort((a, b) => a.line.startTime - b.line.startTime);

	if (settings.checkOverlaps) {
		const latestByContext = new Map<
			string,
			{ line: LyricLine; index: number }
		>();
		for (const current of ordered) {
			const key = contextKey(current.line);
			const previous = latestByContext.get(key);
			if (
				previous &&
				current.line.startTime < previous.line.endTime &&
				current.line.endTime > previous.line.startTime
			) {
				issues.push(
					issue(
						"overlapping-captions",
						"sync",
						"warning",
						"Overlapping captions",
						`Captions ${previous.index + 1} and ${current.index + 1} overlap.`,
						"Overlapping captions can be hard to read and may hide timing errors.",
						{
							lineIndex: current.index,
							lineId: current.line.id,
							timeMs: current.line.startTime,
							text: lineText(current.line),
							correction:
								"Review the end time of the first caption or the start time of the second.",
						},
					),
				);
			}
			if (!previous || current.line.endTime >= previous.line.endTime) {
				latestByContext.set(key, current);
			}
		}
	}

	let previousTimed: { line: LyricLine; index: number } | null = null;
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index];
		const duration = line.endTime - line.startTime;
		const text = lineText(line);
		const textLength = [...text].length;
		const nonControlText = removeControlCharacters(text);

		if (duration < 0) {
			issues.push(
				issue(
					"negative-duration",
					"sync",
					"error",
					"Negative duration",
					`Caption ${index + 1} ends before it starts.`,
					"A negative duration cannot be rendered reliably.",
					{
						lineIndex: index,
						lineId: line.id,
						timeMs: line.startTime,
						text,
						correction:
							"Set the end time to the start time or to a valid duration.",
						quickFix: { type: "fix-negative-duration", lineId: line.id },
					},
				),
			);
		} else if (duration === 0 && (line.startTime !== 0 || text.length > 0)) {
			issues.push(
				issue(
					"zero-duration",
					"sync",
					"error",
					"Zero duration",
					`Caption ${index + 1} has no display duration.`,
					"The caption may disappear from the preview.",
					{
						lineIndex: index,
						lineId: line.id,
						timeMs: line.startTime,
						text,
						correction: "Add a start and end time or remove the empty timing.",
					},
				),
			);
		} else if (duration > 0 && duration < settings.minDurationMs) {
			issues.push(
				issue(
					"short-duration",
					"sync",
					"warning",
					"Duration is too short",
					`Caption ${index + 1} lasts ${duration} ms.`,
					"Very short captions are difficult to read.",
					{
						lineIndex: index,
						lineId: line.id,
						timeMs: line.startTime,
						text,
						correction: "Increase the end time or split the text.",
					},
				),
			);
		} else if (duration > settings.maxDurationMs) {
			issues.push(
				issue(
					"long-duration",
					"sync",
					"warning",
					"Duration is too long",
					`Caption ${index + 1} lasts ${duration} ms.`,
					"Long captions can stay visible after the corresponding lyrics finish.",
					{
						lineIndex: index,
						lineId: line.id,
						timeMs: line.startTime,
						text,
						correction: "Shorten the timing or split the caption.",
					},
				),
			);
		}

		if (
			Number.isFinite(mediaDurationMs) &&
			mediaDurationMs !== undefined &&
			mediaDurationMs >= 0 &&
			(line.startTime < 0 || line.endTime > mediaDurationMs)
		) {
			issues.push(
				issue(
					"outside-media",
					"sync",
					"error",
					"Outside media duration",
					`Caption ${index + 1} falls outside the loaded media duration.`,
					"The displayed timing cannot correspond to audio outside the media.",
					{
						lineIndex: index,
						lineId: line.id,
						timeMs: line.startTime,
						text,
						correction: "Adjust the caption timing to the media length.",
					},
				),
			);
		}

		if (previousTimed && contextKey(previousTimed.line) === contextKey(line)) {
			const gap = line.startTime - previousTimed.line.endTime;
			if (gap > settings.minGapMs * 5) {
				issues.push(
					issue(
						"large-gap",
						"sync",
						"suggestion",
						"Large interval",
						`There is a ${gap} ms gap after caption ${previousTimed.index + 1}.`,
						"A large gap may be a missed lyric or a missing line.",
						{
							lineIndex: index,
							lineId: line.id,
							timeMs: line.startTime,
							text,
							correction: "Review the gap and add or shift captions if needed.",
						},
					),
				);
			}
		}
		if (line.endTime > line.startTime) previousTimed = { line, index };

		if (settings.checkReadability) {
			const longestLine = Math.max(
				0,
				...nonControlText.split(/\r?\n/).map((part) => [...part].length),
			);
			const lineCount = nonControlText
				.split(/\r?\n/)
				.filter((part) => part.length > 0).length;
			if (textLength > 0 && longestLine > settings.maxCharactersPerLine) {
				issues.push(
					issue(
						"characters-per-line",
						"readability",
						"warning",
						"Too many characters per line",
						`The longest line in caption ${index + 1} has ${longestLine} characters.`,
						"Long lines can exceed the reading area or require more time.",
						{ lineIndex: index, lineId: line.id, timeMs: line.startTime, text },
					),
				);
			}
			if (lineCount > settings.maxLinesPerCaption) {
				issues.push(
					issue(
						"lines-per-caption",
						"readability",
						"suggestion",
						"Too many lines",
						`Caption ${index + 1} contains ${lineCount} lines.`,
						"More lines can reduce readability and preview density.",
						{ lineIndex: index, lineId: line.id, timeMs: line.startTime, text },
					),
				);
			}
			if (duration > 0 && textLength > 0) {
				const seconds = duration / 1000;
				const cps = textLength / seconds;
				if (cps > settings.maxCps) {
					issues.push(
						issue(
							"high-cps",
							"readability",
							"warning",
							"High character rate",
							`Caption ${index + 1} averages ${cps.toFixed(1)} characters per second.`,
							"The text may be difficult to read before it changes.",
							{
								lineIndex: index,
								lineId: line.id,
								timeMs: line.startTime,
								text,
								correction: "Increase the duration or shorten the text.",
							},
						),
					);
				}
				const words = text.trim().split(/\s+/).filter(Boolean).length;
				const wpm = (words / seconds) * 60;
				if (words > 0 && wpm > settings.maxWpm) {
					issues.push(
						issue(
							"high-wpm",
							"readability",
							"warning",
							"High word rate",
							`Caption ${index + 1} averages ${Math.round(wpm)} words per minute.`,
							"High word speed can make the caption difficult to follow.",
							{
								lineIndex: index,
								lineId: line.id,
								timeMs: line.startTime,
								text,
							},
						),
					);
				}
			}
			if (
				textLength > 0 &&
				textLength < 3 &&
				duration > settings.minDurationMs * 3
			) {
				issues.push(
					issue(
						"text-short-for-duration",
						"readability",
						"suggestion",
						"Short text for a long duration",
						`Caption ${index + 1} has very little text for a ${duration} ms duration.`,
						"The timing may be longer than needed for the words.",
						{ lineIndex: index, lineId: line.id, timeMs: line.startTime, text },
					),
				);
			}
			if (/\r?\n/.test(text) && !/[.!?。！？]\s*$/.test(text)) {
				issues.push(
					issue(
						"inadequate-line-break",
						"readability",
						"suggestion",
						"Line break review",
						`Caption ${index + 1} may split in an awkward location.`,
						"Line breaks should follow phrases or natural pauses.",
						{ lineIndex: index, lineId: line.id, timeMs: line.startTime, text },
					),
				);
			}
			if (/[ \t]{2,}/.test(text)) {
				issues.push(
					issue(
						"duplicate-spaces",
						"readability",
						"warning",
						"Duplicate spaces",
						`Caption ${index + 1} contains repeated spaces.`,
						"Repeated spaces can create inconsistent spacing.",
						{
							lineIndex: index,
							lineId: line.id,
							timeMs: line.startTime,
							text,
							correction: "Collapse repeated spaces to one space.",
							quickFix: { type: "normalize-whitespace", lineId: line.id },
						},
					),
				);
			}
			if (text !== text.trim()) {
				issues.push(
					issue(
						"edge-whitespace",
						"readability",
						"warning",
						"Whitespace at the edge",
						`Caption ${index + 1} starts or ends with whitespace.`,
						"Edge whitespace can affect alignment and export formatting.",
						{
							lineIndex: index,
							lineId: line.id,
							timeMs: line.startTime,
							text,
							correction: "Remove whitespace at the beginning and end.",
							quickFix: { type: "trim-whitespace", lineId: line.id },
						},
					),
				);
			}
			if (/([.!?,;:。！？、])\1{3,}/u.test(text)) {
				issues.push(
					issue(
						"excessive-punctuation",
						"readability",
						"suggestion",
						"Excessive punctuation",
						`Caption ${index + 1} contains a repeated punctuation sequence.`,
						"Repeated punctuation can distract or imply a nonstandard form.",
						{ lineIndex: index, lineId: line.id, timeMs: line.startTime, text },
					),
				);
			}
			if (hasUnexpectedControlCharacter(text)) {
				issues.push(
					issue(
						"control-characters",
						"readability",
						"error",
						"Invisible control characters",
						`Caption ${index + 1} contains an unexpected control character.`,
						"Control characters may break preview or export behavior.",
						{ lineIndex: index, lineId: line.id, timeMs: line.startTime, text },
					),
				);
			}
		}

		if (settings.checkContent) {
			if (!text.trim() || !isMeaningfulText(text)) {
				issues.push(
					issue(
						"empty-caption",
						"content",
						"error",
						"Empty caption",
						`Caption ${index + 1} has no useful text.`,
						"An empty caption adds no information and can break the preview.",
						{
							lineIndex: index,
							lineId: line.id,
							timeMs: line.startTime,
							text,
							correction: "Add text or remove the caption.",
						},
					),
				);
			}
			if (index > 0) {
				const previousText = lineText(lines[index - 1])
					.replace(/\s+/g, " ")
					.trim();
				const currentText = text.replace(/\s+/g, " ").trim();
				if (
					currentText &&
					previousText &&
					previousText.localeCompare(currentText, undefined, {
						sensitivity: "base",
					}) === 0
				) {
					issues.push(
						issue(
							"consecutive-duplicate",
							"content",
							"warning",
							"Repeated consecutive text",
							`Captions ${index} and ${index + 1} contain the same text.`,
							"It may be intentional, but repeated lines can also indicate duplicated data.",
							{
								lineIndex: index,
								lineId: line.id,
								timeMs: line.startTime,
								text,
							},
						),
					);
				}
			}
		}
	}

	if (settings.checkStructural) {
		const ids = new Set<string>();
		for (let index = 0; index < lines.length; index++) {
			const line = lines[index];
			if (ids.has(line.id)) {
				issues.push(
					issue(
						"duplicate-line-id",
						"structural",
						"error",
						"Duplicate internal line ID",
						`Caption ${index + 1} reuses a line ID.`,
						"Duplicate IDs make selection and undo state ambiguous.",
						{
							lineIndex: index,
							lineId: line.id,
							timeMs: line.startTime,
							text: lineText(line),
						},
					),
				);
			} else {
				ids.add(line.id);
			}
		}

		if (typeof Document !== "undefined" && typeof DOMParser !== "undefined") {
			const generated = produceTTMLText(doc);
			const xml = new DOMParser().parseFromString(generated, "application/xml");
			if (xml.getElementsByTagName("parsererror").length > 0) {
				issues.push(
					issue(
						"invalid-xml",
						"structural",
						"error",
						"Invalid TTML XML",
						"The generated TTML document could not be parsed as XML.",
						"The exported file may contain malformed structure or text.",
						{},
					),
				);
			}
			const root = xml.documentElement;
			if (!root || root.localName !== "tt") {
				issues.push(
					issue(
						"missing-root",
						"structural",
						"error",
						"Missing TTML root",
						"The generated TTML document has no tt root element.",
						"The TTML root is required by the profile used by the app.",
						{},
					),
				);
			}

			const xmlIds = new Set<string>();
			for (const element of Array.from(xml.getElementsByTagName("*"))) {
				const xmlId =
					element.getAttribute("xml:id") ?? element.getAttribute("id");
				if (xmlId) {
					if (xmlIds.has(xmlId)) {
						issues.push(
							issue(
								"duplicate-xml-id",
								"structural",
								"error",
								"Duplicate XML ID",
								`The generated TTML document reuses the ID ${xmlId}.`,
								"Duplicate IDs violate XML reference and lookup assumptions.",
								{},
							),
						);
					}
					xmlIds.add(xmlId);
				}
			}
		}
	}

	const uniqueIssues = issues.filter(
		(item, index, all) =>
			all.findIndex(
				(candidate) =>
					candidate.checkId === item.checkId &&
					candidate.lineId === item.lineId &&
					candidate.timeMs === item.timeMs &&
					candidate.description === item.description,
			) === index,
	);
	const issueCount = uniqueIssues.length;
	const errorCount = uniqueIssues.filter(
		(item) => item.severity === "error",
	).length;
	const warningCount = uniqueIssues.filter(
		(item) => item.severity === "warning",
	).length;
	const suggestionCount = uniqueIssues.filter(
		(item) => item.severity === "suggestion",
	).length;
	const passedChecks = Math.max(
		0,
		lines.length + (settings.checkStructural ? 3 : 0) - issueCount,
	);
	const totalChecks = lines.length + (settings.checkStructural ? 3 : 0);
	const approvedPercent =
		totalChecks === 0 ? 100 : Math.round((passedChecks / totalChecks) * 100);

	return {
		lineCount: lines.length,
		issueCount,
		errorCount,
		warningCount,
		suggestionCount,
		passedChecks,
		approvedPercent,
		issues: uniqueIssues,
	};
}

function normalizeWordsWhitespace(line: LyricLine, trim: boolean): LyricLine {
	const next = {
		...line,
		words: line.words.map((word) => ({
			...word,
			word: trim
				? word.word.replace(/[ \t]{2,}/g, " ").trim()
				: word.word.replace(/[ \t]{2,}/g, " "),
		})),
	};
	if (trim) next.translatedLyric = line.translatedLyric.trim();
	return next;
}

export function applyQCQuickFix(doc: TTMLLyric, fix: QCQuickFix): TTMLLyric {
	const lyricLines = doc.lyricLines.map((line) => {
		if (line.id !== fix.lineId) return line;
		if (fix.type === "fix-negative-duration") {
			return {
				...line,
				endTime: Math.max(line.startTime, line.endTime),
				words: line.words.map((word) => ({
					...word,
					endTime: Math.max(word.startTime, word.endTime),
				})),
			};
		}
		return normalizeWordsWhitespace(line, fix.type === "trim-whitespace");
	});
	return { ...doc, lyricLines };
}
