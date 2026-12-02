import { AUDIO_EXTENSIONS, AUDIO_SLOT_COUNT } from "./audio-formats";
import { LYRIC_FILE_EXTENSIONS } from "./lyric-formats";

export const extensionOf = (file: File) =>
	file.name.split(".").pop()?.toLowerCase() ?? "";

/**
 * Splits picked or dropped files into one lyric file and up to two audio files.
 * A file we can read as lyrics wins over other non-audio files, which only
 * stand in as the lyric file (to be refused with a message) when there is no
 * real one. Anything past the first lyric and the first two audio files is
 * counted as left out.
 */
export function sortPickedFiles(files: File[]): {
	lyric?: File;
	audios: File[];
	ignored: number;
} {
	const notAudio = files.filter(
		(file) => !AUDIO_EXTENSIONS.has(extensionOf(file)),
	);
	const lyric =
		notAudio.find((file) => LYRIC_FILE_EXTENSIONS.has(extensionOf(file))) ??
		notAudio[0];
	const audios = files
		.filter((file) => AUDIO_EXTENSIONS.has(extensionOf(file)))
		.slice(0, AUDIO_SLOT_COUNT);
	return {
		lyric,
		audios,
		ignored: files.length - (lyric ? 1 : 0) - audios.length,
	};
}
