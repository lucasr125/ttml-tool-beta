import { useStore } from "jotai";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { audioEngine } from "$/modules/audio/audio-engine";
import {
	activeAudioSlotAtom,
	audioSlotFilesAtom,
} from "$/modules/audio/states";
import { maybePromptCreateProject } from "$/modules/project/folder-project/project-create";
import { AUDIO_EXTENSIONS, AUDIO_FILE_FILTERS } from "$/utils/audio-formats";
import type { DialogPlace } from "$/utils/dialog-folders";
import {
	LYRICS_AND_AUDIO_FILTERS,
	openFileWithDialog,
} from "$/utils/fileDialog";
import { error as logError } from "$/utils/logging";
import { extensionOf, sortPickedFiles } from "$/utils/picked-files";
import { loadAudioFile } from "./load-audio";
import { useOpenLyricFile } from "./useOpenLyricFile";

/** Audio buttons and file drops share validation, project state and errors. */
export function useLoadAudio() {
	const store = useStore();
	const { t } = useTranslation();
	const { openLyricFile } = useOpenLyricFile();

	const commitSlot = useCallback(
		(slot: number, file: File) => {
			store.set(audioSlotFilesAtom, (previous) => {
				const next = [...previous];
				next[slot] = file;
				return next;
			});
		},
		[store],
	);

	/**
	 * Load a file into one audio slot. Slot 1 is the song the project saves and
	 * the one that plays first; slot 2 is kept decoded but stays silent until
	 * the user selects it.
	 */
	const loadIntoSlot = useCallback(
		async (
			slot: number,
			file: File,
			forceExt?: string,
			activate = true,
		): Promise<boolean> => {
			const ext = forceExt?.toLowerCase() ?? extensionOf(file);
			if (!AUDIO_EXTENSIONS.has(ext)) {
				toast.error(
					t("error.unsupportedFileFormat", "Unsupported file format: {ext}", {
						ext,
					}),
				);
				return false;
			}
			const previous = store.get(audioSlotFilesAtom)[slot];
			if (previous && previous !== file) audioEngine.forgetMusic(previous);
			try {
				if (slot === 0) {
					const loaded = await loadAudioFile(store, file, (audio) =>
						audioEngine.loadMusic(audio),
					);
					// The engine already swapped even when the project changed
					// mid-decode, so the slot must follow the sound.
					commitSlot(0, file);
					store.set(activeAudioSlotAtom, 0);
					if (loaded) maybePromptCreateProject(store);
					return true;
				}
				if (activate) {
					await audioEngine.swapMusic(file);
					commitSlot(slot, file);
					store.set(activeAudioSlotAtom, slot);
					return true;
				}
				commitSlot(slot, file);
				void audioEngine.preloadMusic(file);
				return true;
			} catch (error) {
				logError(`Failed to load audio: ${file.name}`, error);
				toast.error(t("error.openFileFailed", "Failed to open file"));
				return false;
			}
		},
		[commitSlot, store, t],
	);

	const openAudioFile = useCallback(
		async (file: File, forceExt?: string) => {
			const slot = store.get(activeAudioSlotAtom);
			await loadIntoSlot(slot, file, forceExt);
		},
		[loadIntoSlot, store],
	);

	/** Switch between the loaded audio slots without decoding or restarting. */
	const selectAudioSlot = useCallback(
		async (slot: number) => {
			const file = store.get(audioSlotFilesAtom)[slot];
			if (!file) return;
			if (
				store.get(activeAudioSlotAtom) === slot &&
				audioEngine.musicLoaded
			)
				return;
			try {
				await audioEngine.swapMusic(file);
				store.set(activeAudioSlotAtom, slot);
			} catch (error) {
				logError(`Failed to switch audio: ${file.name}`, error);
				toast.error(t("error.openFileFailed", "Failed to open file"));
			}
		},
		[store, t],
	);

	/** Open the picker for one specific slot, e.g. the optional second audio. */
	const loadAudioIntoSlot = useCallback(
		async (slot: number) => {
			try {
				const picked = await openFileWithDialog({
					multiple: false,
					filters: AUDIO_FILE_FILTERS,
					place: "loadAudio",
				});
				const file = Array.isArray(picked) ? picked[0] : picked;
				if (file) await loadIntoSlot(slot, file);
			} catch (error) {
				logError("Failed to pick files", error);
				toast.error(t("error.openFileFailed", "Failed to open file"));
			}
		},
		[loadIntoSlot, t],
	);

	const openAudios = useCallback(
		async (audios: File[]) => {
			if (audios.length === 0) return;
			if (audios.length === 1) {
				await openAudioFile(audios[0]);
				return;
			}
			const first = await loadIntoSlot(0, audios[0]);
			// The first song plays; the second is only decoded so switching is instant.
			if (first) await loadIntoSlot(1, audios[1], undefined, false);
		},
		[loadIntoSlot, openAudioFile],
	);

	/**
	 * Opens what was picked or dropped: one lyric file, up to two audio files, or
	 * a mix of both. With both, the audio loads once the lyrics are open, so
	 * keeping unsaved changes cancels the pair.
	 */
	const openPickedFiles = useCallback(
		(files: File[]) => {
			const { lyric, audios, ignored } = sortPickedFiles(files);
			if (ignored > 0)
				toast.info(
					t(
						"dialog.openFilesIgnored",
						"{count, plural, one {# file was left out} other {# files were left out}}: open one lyric file and up to two audio files at a time.",
						{ count: ignored },
					),
				);
			const open = () => void openAudios(audios);
			if (lyric)
				openLyricFile(lyric, undefined, audios.length ? open : undefined);
			else open();
		},
		[openAudios, openLyricFile, t],
	);

	/** Opens a file dialog that takes lyrics, audio or both. */
	const pickFiles = useCallback(
		async (place: DialogPlace) => {
			try {
				const picked = await openFileWithDialog({
					multiple: true,
					filters: LYRICS_AND_AUDIO_FILTERS,
					place,
				});
				if (!picked) return;
				openPickedFiles(Array.isArray(picked) ? picked : [picked]);
			} catch (error) {
				logError("Failed to pick files", error);
				toast.error(t("error.openFileFailed", "Failed to open file"));
			}
		},
		[openPickedFiles, t],
	);

	const loadAudio = useCallback(() => pickFiles("loadAudio"), [pickFiles]);
	return {
		loadAudio,
		openAudioFile,
		openPickedFiles,
		pickFiles,
		loadAudioIntoSlot,
		selectAudioSlot,
	};
}
