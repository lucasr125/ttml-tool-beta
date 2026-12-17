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
	detail: Pick<GeniusArtistDetail, "alternate_names" | "description">,
): string {
	const lowerArtist = artistName.trim().toLowerCase();

	const candidates = (detail.alternate_names ?? [])
		.map((name) => name.trim())
		.filter((name) => {
			if (!name) return false;
			const lowerName = name.toLowerCase();
			if (lowerName === lowerArtist) return false;
			if (lowerName.includes(lowerArtist) || lowerArtist.includes(lowerName)) {
				return false;
			}
			return true;
		});

	const longestCandidate = [...candidates].sort(
		(a, b) => b.length - a.length,
	)[0];

	if (longestCandidate) {
		return longestCandidate;
	}

	const description = detail.description?.plain || "";
	const bornMatch = description.match(
		/born\s+([A-Z][a-zA-Z.]+(?:\s[A-Z][a-zA-Z.]+){1,4})/,
	);
	const realNameMatch = description.match(
		/real\s+name\s+(?:is\s+)?([A-Z][a-zA-Z.]+(?:\s[A-Z][a-zA-Z.]+){1,4})/i,
	);

	return bornMatch?.[1]?.trim() || realNameMatch?.[1]?.trim() || artistName;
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

	const writers = await Promise.all(
		song.writer_artists.map(async (artist): Promise<SourceWriter> => {
			try {
				const detail = (
					await GeniusApi.getArtistById(artist.id, apiKey)
				).response.artist;
				const pick = pickLongestAka(artist.name, detail);
				const legal = pick !== artist.name ? pick : undefined;

				return { credited: artist.name, legal };
			} catch {
				// Keep the credited name when the profile can't be read.
				return { credited: artist.name, legal: undefined };
			}
		}),
	);

	return { writers, album: song.album?.name };
}