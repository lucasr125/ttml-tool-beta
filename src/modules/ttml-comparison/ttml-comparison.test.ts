import { createStore } from "jotai";
import { describe, expect, it } from "vitest";
import {
	comparisonDirtyAtom,
	comparisonDocumentAtom,
	savedComparisonSourceAtom,
} from "./states";

const lyric = { lyricLines: [], metadata: [] };

describe("comparison document state", () => {
	it("tracks the comparison snapshot independently of the editor document", () => {
		const store = createStore();
		const comparison = {
			lyric,
			sourceText: "<tt/>",
			fileName: "second.ttml",
		};
		store.set(comparisonDocumentAtom, comparison);
		store.set(savedComparisonSourceAtom, comparison.sourceText);

		expect(store.get(comparisonDirtyAtom)).toBe(false);
		store.set(comparisonDocumentAtom, {
			...comparison,
			sourceText: "<tt><body /></tt>",
		});
		expect(store.get(comparisonDirtyAtom)).toBe(true);
	});
});
