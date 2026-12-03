import { atom } from "jotai";
import type { TTMLLyric } from "$/types/ttml";

export interface ComparisonDocument {
	lyric: TTMLLyric;
	sourceText: string;
	fileName: string;
}

export const compareModeAtom = atom(false);
export const comparisonDocumentAtom = atom<ComparisonDocument | null>(null);
export const savedComparisonSourceAtom = atom<string | null>(null);
export const comparisonDirtyAtom = atom((get) => {
	const document = get(comparisonDocumentAtom);
	return !!document && document.sourceText !== get(savedComparisonSourceAtom);
});
export const comparisonSyncAtom = atom(true);
export const comparisonTimeAtom = atom(0);
export const comparisonPlayingAtom = atom(false);
