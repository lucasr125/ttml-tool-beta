import { normalizeSectionHeader } from "$/modules/lyric-editor/utils/section-system";
import type { LyricLine } from "$/types/ttml";

const normalizeArtist = (name: string) =>
	name.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase();

const artistConnectors =
	/\s*(?:,|&|with\b|and\b|feat\.?\b|ft\.?\b|\/|\+|\bx\b)\s*/giu;

const containsConnector = (value: string) =>
	/(?:,|&|\bwith\b|\band\b|\bfeat\.?\b|\bft\.?\b|\/|\+|\s+x\s+)/iu.test(value);

const connectorOnly = (value: string) =>
	containsConnector(value) &&
	value
		.replace(/\b(?:with|and|feat\.?|ft\.?)\b/giu, "")
		.replace(/[,&/+]|(?:\s+x\s+)/giu, "")
		.trim() === "";

function knownArtistsJoinInTag(value: string, knownArtists: string[]): boolean {
	const source = normalizeArtist(value);
	const candidates = [...new Set(knownArtists.map(normalizeArtist))]
		.filter(Boolean)
		.sort((left, right) => right.length - left.length);
	const matches: Array<{ from: number; to: number }> = [];
	for (const candidate of candidates) {
		let from = source.indexOf(candidate);
		while (from !== -1) {
			const to = from + candidate.length;
			const left = source[from - 1];
			const right = source[to];
			const isBoundary = (character: string | undefined) =>
				character === undefined || /[\s,&/+]/u.test(character);
			if (
				isBoundary(left) &&
				isBoundary(right) &&
				!matches.some((match) => from < match.to && to > match.from)
			) {
				matches.push({ from, to });
			}
			from = source.indexOf(candidate, from + candidate.length);
		}
	}
	matches.sort((left, right) => left.from - right.from);
	for (let index = 1; index < matches.length; index++) {
		const gap = source.slice(matches[index - 1].to, matches[index].from);
		if (connectorOnly(gap)) return true;
	}
	return false;
}

/**
 * Commas and ampersands are common inside artist names. Treat them as a
 * collaboration only when they join the selected artist or known metadata
 * names; explicit word and symbol connectors remain unambiguous otherwise.
 */
export function isSharedArtistTag(
	vocalist: string,
	mainArtist: string,
	knownArtists: string[] = [],
): boolean {
	const normalized = normalizeArtist(vocalist);
	if (!normalized) return false;
	const candidates = [mainArtist, ...knownArtists].filter((name) =>
		name.trim(),
	);
	if (candidates.some((name) => normalizeArtist(name) === normalized))
		return false;
	if (knownArtistsJoinInTag(vocalist, candidates)) return true;
	if (!containsConnector(vocalist)) return false;

	const names = vocalist
		.split(artistConnectors)
		.map(normalizeArtist)
		.filter(Boolean);
	if (names.length < 2) return false;
	const hasCommaOrAmpersand = /[,&]/u.test(vocalist);
	if (!hasCommaOrAmpersand) return true;
	return names.some((name) => name === normalizeArtist(mainArtist));
}

/** Source row indexes for section tags that name multiple artists. */
export function findSharedArtistTagRows(
	text: string,
	mainArtist: string,
	knownArtists: string[] = [],
): number[] {
	return text.split(/\r\n|\r|\n/).flatMap((row, index) => {
		const vocalist = normalizeSectionHeader(row)?.vocalist;
		return vocalist && isSharedArtistTag(vocalist, mainArtist, knownArtists)
			? [index]
			: [];
	});
}

/** Apply Genius vocalist tags through the editor's native duet flag. */
export function applyAutoDuetToLines(
	lines: LyricLine[],
	mainArtist: string,
): LyricLine[] {
	const main = normalizeArtist(mainArtist);
	return lines.map((line) => {
		const vocalist = normalizeSectionHeader(line.geniusHeader ?? "")?.vocalist;
		return {
			...line,
			isDuet: !!main && !!vocalist && normalizeArtist(vocalist) !== main,
		};
	});
}

export function assignAllLinesToMainArtist(lines: LyricLine[]): LyricLine[] {
	return lines.map((line) => ({ ...line, isDuet: false }));
}
