import { GeniusApi } from "$/modules/genius/api/client";
import type { GeniusArtistDetail } from "$/modules/genius/types";
import { getBetterGeniusCoverArt } from "$/modules/genius/utils/image";
import type { SongMatch, SourceWriter } from "./types";

/**
 * Picks the longest alternate name (AKA) from a Genius artist profile.
 * Falls back to the credited name when no usable alias exists.
 */
export function pickLongestAka(
	artistName: string,
	detail: Pick<GeniusArtistDetail, "alternate_names">,
): string {
	const lowerArtist = artistName.toLowerCase();
	const candidates = (detail.alternate_names ?? []).filter((name) => {
		const trimmed = name.trim();
		if (!trimmed) return false;
		if (trimmed.toLowerCase().includes(lowerArtist)) return false;
		if (lowerArtist.includes(trimmed.toLowerCase())) return false;
		return true;
	});
	if (candidates.length === 0) return artistName;
	return candidates.reduce((longest, current) =>
		current.length > longest.length ? current : longest,
	);
}

export async function searchGenius(
	query: string,
	apiKey: string,
): Promise<SongMatch[]> {
	const data = await GeniusApi.search(query, apiKey);
	return data.response.hits
		.filter((hit) => hit.type === "song")
		.map((hit) => ({
			source: "genius",
			id: String(hit.result.id),
			title: hit.result.title,
			artist: hit.result.primary_artist.name,
			album: hit.result.album?.name,
			coverUrl: getBetterGeniusCoverArt(
				hit.result.song_art_image_url ||
					hit.result.song_art_image_thumbnail_url,
				100,
			),
		}));
}

/** Writers credited on Genius, with the longest AKA picked from each profile. */
export async function getGeniusWriters(
	songId: string,
	apiKey: string,
): Promise<{ writers: SourceWriter[]; album?: string }> {
	const { song } = (await GeniusApi.getSongById(Number(songId), apiKey))
		.response;
	const writers: SourceWriter[] = [];
	for (const artist of song.writer_artists) {
		let legal: string | undefined;
		try {
			const detail = (await GeniusApi.getArtistById(artist.id, apiKey)).response
				.artist;
			const pick = pickLongestAka(artist.name, detail);
			if (pick !== artist.name) legal = pick;
		} catch {
			// Keep the credited name when the profile can't be read.
		}
		writers.push({ credited: artist.name, legal });
	}
	return { writers, album: song.album?.name };
}
