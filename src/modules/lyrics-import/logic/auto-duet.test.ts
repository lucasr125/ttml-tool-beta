// @vitest-environment jsdom
import { createStore } from "jotai/vanilla";
import { afterEach, describe, expect, it } from "vitest";
import exportTTMLText from "$/modules/project/logic/ttml-writer";
import { newLyricLine, newLyricWord } from "$/types/ttml";
import { autoDuetImportAtom } from "../states";
import {
	applyAutoDuetToLines,
	assignAllLinesToMainArtist,
	findSharedArtistTagRows,
	isSharedArtistTag,
} from "./auto-duet";
import { DEFAULT_IMPORT_TEXT_FORMAT, importTextToLines } from "./import-text";

afterEach(() => {
	localStorage.removeItem("importLyrics.autoDuet");
});

describe("Auto Duet artist tags", () => {
	it("starts disabled and persists a deliberate opt-in", () => {
		const store = createStore();
		expect(store.get(autoDuetImportAtom)).toBe(false);
		store.set(autoDuetImportAtom, true);
		expect(localStorage.getItem("importLyrics.autoDuet")).toBe("true");
	});

	it.each([
		",",
		"with",
		"&",
		"and",
		"feat.",
		"ft.",
		"/",
		"+",
		"x",
	])("detects the %s connector when it joins Artist 1 and Artist 2", (joiner) => {
		expect(isSharedArtistTag(`Artist 1 ${joiner} Artist 2`, "Artist 1")).toBe(
			true,
		);
	});

	it("does not split full names with commas or ampersands from Genius metadata", () => {
		expect(
			isSharedArtistTag("Tyler, The Creator", "Main Artist", [
				"Main Artist",
				"Tyler, The Creator",
			]),
		).toBe(false);
		expect(
			isSharedArtistTag("Hall & Oates", "Hall & Oates", ["Hall & Oates"]),
		).toBe(false);
		expect(isSharedArtistTag("Tyler, The Creator", "Main Artist")).toBe(false);
		expect(isSharedArtistTag("Hall & Oates", "Main Artist")).toBe(false);
	});

	it("recognizes two known names inside a shared tag without splitting their names", () => {
		expect(
			isSharedArtistTag("Artist 1, Tyler, The Creator", "Artist 1", [
				"Artist 1",
				"Tyler, The Creator",
			]),
		).toBe(true);
	});

	it("returns the source rows of shared section tags only", () => {
		expect(
			findSharedArtistTagRows(
				"[Intro]\n[Verse 1: Artist 2]\n[Verse 3: Artist 1, Artist 2]\n[Chorus]",
				"Artist 1",
			),
		).toEqual([2]);
	});

	it("sets the native duet flag by section and preserves the original tags", () => {
		const lines = importTextToLines(
			"[Verse 1: Artist 2]\nGuest line\nGuest line 2\n[Chorus]\nEveryone\n[Verse 2: Artist 1]\nMain",
			DEFAULT_IMPORT_TEXT_FORMAT,
			true,
		);
		const duetLines = applyAutoDuetToLines(lines, "Artist 1");

		expect(duetLines.map((line) => line.isDuet)).toEqual([
			true,
			true,
			false,
			false,
		]);
		expect(duetLines.map((line) => line.geniusHeader)).toEqual([
			"[Verse 1: Artist 2]",
			"[Verse 1: Artist 2]",
			"[Chorus]",
			"[Verse 2: Artist 1]",
		]);
	});

	it("can import every line as Artist 1 when a shared tag is ignored", () => {
		const lines = applyAutoDuetToLines(
			[
				{ ...newLyricLine(), geniusHeader: "[Verse: Artist 2]" },
				{ ...newLyricLine(), geniusHeader: "[Chorus]" },
			],
			"Artist 1",
		);
		expect(
			assignAllLinesToMainArtist(lines).map((line) => line.isDuet),
		).toEqual([false, false]);
	});

	it("exports Auto Duet lines through the native TTML agent field", () => {
		const lines = applyAutoDuetToLines(
			[
				{
					...newLyricLine(),
					geniusHeader: "[Verse: Artist 2]",
					words: [{ ...newLyricWord(), word: "Guest" }],
				},
			],
			"Artist 1",
		);
		const xml = exportTTMLText({
			lyricLines: lines,
			metadata: [],
			sections: [],
		});
		expect(xml).toContain('ttm:agent="v2"');
		expect(xml).toContain('<ttm:agent type="person" xml:id="v2"/>');
	});
});
