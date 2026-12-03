import { PauseFilled, PlayFilled } from "@fluentui/react-icons";
import {
	AlertDialog,
	Button,
	Checkbox,
	Dialog,
	Flex,
	IconButton,
	Text,
	TextArea,
	Tooltip,
} from "@radix-ui/themes";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import { PreviewRenderer } from "$/components/PreviewModeSwitcher";
import { audioEngine } from "$/modules/audio/audio-engine";
import { audioPlayingAtom, currentTimeAtom } from "$/modules/audio/states";
import { parseLyricFile } from "$/modules/project/logic/lyric-file-open";
import {
	type ComparisonDocument,
	comparisonDirtyAtom,
	comparisonDocumentAtom,
	comparisonPlayingAtom,
	comparisonSyncAtom,
	comparisonTimeAtom,
	savedComparisonSourceAtom,
} from "$/modules/ttml-comparison/states";
import { lyricLinesAtom as currentLyricsAtom } from "$/states/main";
import { saveFile } from "$/utils/fileSystem";
import { error } from "$/utils/logging";
import { msToTimestamp } from "$/utils/timestamp";
import { compareLyrics, type LyricDifference } from "./compare-lyrics";
import styles from "./TTMLComparison.module.css";

type PendingAction =
	| { type: "remove"; document: ComparisonDocument }
	| {
			type: "replace";
			document: ComparisonDocument;
			replacement: ComparisonDocument;
	  }
	| null;

const fileTypes = [
	{
		description: "TTML or XML files",
		accept: { "application/ttml+xml": [".ttml", ".xml"] },
	},
];

export function TTMLComparison() {
	const store = useStore();
	const { t } = useTranslation();
	const [document, setDocument] = useAtom(comparisonDocumentAtom);
	const [, setSavedSource] = useAtom(savedComparisonSourceAtom);
	const dirty = useAtomValue(comparisonDirtyAtom);
	const [syncPlayback, setSyncPlayback] = useAtom(comparisonSyncAtom);
	const [localTime, setLocalTime] = useAtom(comparisonTimeAtom);
	const [localPlaying, setLocalPlaying] = useAtom(comparisonPlayingAtom);
	const currentTime = useAtomValue(currentTimeAtom);
	const audioPlaying = useAtomValue(audioPlayingAtom);
	const setCurrentTime = useSetAtom(currentTimeAtom);
	const fileInput = useRef<HTMLInputElement>(null);
	const [loading, setLoading] = useState(false);
	const [saving, setSaving] = useState(false);
	const savingRef = useRef(false);
	const [importError, setImportError] = useState<string | null>(null);
	const [editingSource, setEditingSource] = useState(false);
	const [sourceDraft, setSourceDraft] = useState("");
	const [sourceEditError, setSourceEditError] = useState<string | null>(null);
	const [pendingAction, setPendingAction] = useState<PendingAction>(null);
	const [activeDifferenceIndex, setActiveDifferenceIndex] = useState(0);

	const currentLyrics = useAtomValue(currentLyricsAtom);
	const differences = useMemo(
		() => (document ? compareLyrics(currentLyrics, document.lyric) : []),
		[document, currentLyrics],
	);
	const comparisonDuration =
		document?.lyric.lyricLines.reduce(
			(maximum, line) => Math.max(maximum, line.endTime),
			0,
		) ?? 0;

	useEffect(() => {
		if (syncPlayback) setLocalTime(currentTime);
	}, [syncPlayback, currentTime, setLocalTime]);

	useEffect(() => () => setLocalPlaying(false), [setLocalPlaying]);

	useEffect(() => {
		if (syncPlayback || !localPlaying) return;
		let frame = 0;
		let lastTime = performance.now();
		const advance = (now: number) => {
			const delta = now - lastTime;
			lastTime = now;
			const nextTime = store.get(comparisonTimeAtom) + delta;
			if (comparisonDuration > 0 && nextTime >= comparisonDuration) {
				setLocalTime(comparisonDuration);
				setLocalPlaying(false);
				return;
			}
			setLocalTime(nextTime);
			frame = requestAnimationFrame(advance);
		};
		frame = requestAnimationFrame(advance);
		return () => cancelAnimationFrame(frame);
	}, [
		syncPlayback,
		localPlaying,
		comparisonDuration,
		setLocalPlaying,
		setLocalTime,
		store,
	]);

	useEffect(() => {
		setActiveDifferenceIndex((index) =>
			differences.length === 0 ? 0 : Math.min(index, differences.length - 1),
		);
	}, [differences.length]);

	const applyDocument = useCallback(
		(next: ComparisonDocument) => {
			setDocument(next);
			setSavedSource(next.sourceText);
			setLocalTime(currentTime);
			setLocalPlaying(false);
			setImportError(null);
		},
		[setDocument, setSavedSource, setLocalTime, setLocalPlaying, currentTime],
	);

	const requestImport = useCallback(
		async (file: File) => {
			setLoading(true);
			setImportError(null);
			try {
				const extension = file.name.split(".").pop()?.toLowerCase();
				if (extension !== "ttml" && extension !== "xml") {
					throw new Error(
						t("ttmlComparison.importError", "Could not read this TTML file."),
					);
				}
				const sourceText = await file.text();
				const parsed = parseLyricFile(sourceText, "ttml");
				if (parsed.kind !== "ok") {
					throw new Error(
						t("ttmlComparison.importError", "Could not read this TTML file."),
					);
				}
				const next: ComparisonDocument = {
					lyric: parsed.lyric,
					sourceText,
					fileName: file.name,
				};
				const existing = store.get(comparisonDocumentAtom);
				if (existing && store.get(comparisonDirtyAtom)) {
					setPendingAction({
						type: "replace",
						document: existing,
						replacement: next,
					});
				} else {
					applyDocument(next);
				}
			} catch (cause) {
				error(`Failed to import comparison file: ${file.name}`, cause);
				const message =
					cause instanceof Error
						? cause.message
						: t("ttmlComparison.importError", "Could not read this TTML file.");
				setImportError(message);
				toast.error(message);
			} finally {
				setLoading(false);
				if (fileInput.current) fileInput.current.value = "";
			}
		},
		[applyDocument, store, t],
	);

	const saveComparison = useCallback(
		async (exportOnly = false, expected?: ComparisonDocument) => {
			const target = store.get(comparisonDocumentAtom);
			if (!target || savingRef.current) return null;
			if (expected && target !== expected) {
				toast.error(
					t(
						"ttmlComparison.changedDuringAction",
						"The comparison changed. Try the action again.",
					),
				);
				return null;
			}
			savingRef.current = true;
			setSaving(true);
			try {
				const content = target.sourceText;
				const savedName = await saveFile(content, {
					suggestedName: target.fileName,
					types: fileTypes,
				});
				if (!savedName) return null;
				if (exportOnly) return target;
				if (store.get(comparisonDocumentAtom) !== target) {
					toast.error(
						t(
							"ttmlComparison.changedDuringAction",
							"The comparison changed. Try the action again.",
						),
					);
					return null;
				}
				const savedDocument = {
					...target,
					fileName: savedName,
					sourceText: content,
				};
				store.set(comparisonDocumentAtom, savedDocument);
				store.set(savedComparisonSourceAtom, content);
				toast.success(t("ttmlComparison.saved", "Comparison TTML saved."));
				return savedDocument;
			} catch (cause) {
				error("Failed to save comparison TTML", cause);
				toast.error(
					t("ttmlComparison.saveError", "Could not save the comparison TTML."),
				);
				return null;
			} finally {
				savingRef.current = false;
				setSaving(false);
			}
		},
		[store, t],
	);

	const removeDocument = useCallback(
		(expected: ComparisonDocument) => {
			if (store.get(comparisonDocumentAtom) !== expected) {
				toast.error(
					t(
						"ttmlComparison.changedDuringAction",
						"The comparison changed. Try the action again.",
					),
				);
				return false;
			}
			store.set(comparisonDocumentAtom, null);
			store.set(savedComparisonSourceAtom, null);
			setLocalPlaying(false);
			setLocalTime(0);
			setPendingAction(null);
			return true;
		},
		[store, setLocalPlaying, setLocalTime, t],
	);

	const requestRemove = useCallback(() => {
		const target = store.get(comparisonDocumentAtom);
		if (!target) return;
		if (store.get(comparisonDirtyAtom)) {
			setPendingAction({ type: "remove", document: target });
			return;
		}
		removeDocument(target);
	}, [store, removeDocument]);

	const continueWithoutSaving = useCallback(() => {
		if (!pendingAction) return;
		if (pendingAction.type === "remove") {
			removeDocument(pendingAction.document);
		} else if (store.get(comparisonDocumentAtom) === pendingAction.document) {
			applyDocument(pendingAction.replacement);
			setPendingAction(null);
		} else {
			toast.error(
				t(
					"ttmlComparison.changedDuringAction",
					"The comparison changed. Try the action again.",
				),
			);
			setPendingAction(null);
		}
	}, [pendingAction, removeDocument, store, applyDocument, t]);

	const saveAndContinue = useCallback(async () => {
		const action = pendingAction;
		if (!action) return;
		const savedDocument = await saveComparison(false, action.document);
		if (!savedDocument) return;
		if (store.get(comparisonDocumentAtom) !== savedDocument) {
			toast.error(
				t(
					"ttmlComparison.changedDuringAction",
					"The comparison changed. Try the action again.",
				),
			);
			setPendingAction(null);
			return;
		}
		if (action.type === "remove") {
			removeDocument(savedDocument);
		} else {
			applyDocument(action.replacement);
			setPendingAction(null);
		}
	}, [pendingAction, saveComparison, removeDocument, store, applyDocument, t]);

	const seekCurrent = useCallback(
		(timeMs: number) => {
			setCurrentTime(timeMs);
			audioEngine.seekMusic(timeMs / 1000);
		},
		[setCurrentTime],
	);
	const seekComparison = useCallback(
		(timeMs: number) => {
			if (syncPlayback) seekCurrent(timeMs);
			else setLocalTime(timeMs);
		},
		[syncPlayback, seekCurrent, setLocalTime],
	);
	const seekDifference = useCallback(
		(difference: LyricDifference) => {
			const currentStart = difference.currentLine?.startTime;
			const comparisonStart = difference.comparisonLine?.startTime;
			if (syncPlayback) {
				seekCurrent(currentStart ?? comparisonStart ?? 0);
				return;
			}
			if (currentStart !== undefined) seekCurrent(currentStart);
			if (comparisonStart !== undefined) setLocalTime(comparisonStart);
		},
		[seekCurrent, setLocalTime, syncPlayback],
	);

	const activeDifference = differences[activeDifferenceIndex];
	const previousDifference = () => {
		if (differences.length === 0) return;
		const nextIndex =
			(activeDifferenceIndex - 1 + differences.length) % differences.length;
		setActiveDifferenceIndex(nextIndex);
		seekDifference(differences[nextIndex]);
	};
	const nextDifference = () => {
		if (differences.length === 0) return;
		const nextIndex = (activeDifferenceIndex + 1) % differences.length;
		setActiveDifferenceIndex(nextIndex);
		seekDifference(differences[nextIndex]);
	};

	const toggleSync = (enabled: boolean) => {
		if (enabled) {
			setLocalTime(currentTime);
			setLocalPlaying(false);
		}
		setSyncPlayback(enabled);
	};
	const toggleCurrentPlayback = () => {
		if (audioEngine.musicPlaying) audioEngine.pauseMusic();
		else audioEngine.resumeOrSeekMusic();
	};
	const toggleComparisonPlayback = () => {
		if (!syncPlayback && document && comparisonDuration > 0) {
			if (localTime >= comparisonDuration) setLocalTime(0);
			setLocalPlaying((playing) => !playing);
			return;
		}
		toggleCurrentPlayback();
	};
	const openSourceEditor = () => {
		if (!document) return;
		setSourceDraft(document.sourceText);
		setSourceEditError(null);
		setEditingSource(true);
	};
	const applySourceEdit = () => {
		const target = store.get(comparisonDocumentAtom);
		if (!target || target !== document) {
			setSourceEditError(
				t(
					"ttmlComparison.changedDuringAction",
					"The comparison changed. Try the action again.",
				),
			);
			return;
		}
		try {
			const parsed = parseLyricFile(sourceDraft, "ttml");
			if (parsed.kind !== "ok") {
				setSourceEditError(
					t("ttmlComparison.importError", "Could not read this TTML file."),
				);
				return;
			}
			store.set(comparisonDocumentAtom, {
				...target,
				lyric: parsed.lyric,
				sourceText: sourceDraft,
			});
			setEditingSource(false);
			setSourceEditError(null);
		} catch (cause) {
			error("Failed to parse edited comparison TTML", cause);
			setSourceEditError(
				t("ttmlComparison.importError", "Could not read this TTML file."),
			);
		}
	};
	const openFilePicker = () => fileInput.current?.click();
	const busy = loading || saving;

	return (
		<div className={styles.root}>
			<input
				ref={fileInput}
				type="file"
				accept=".ttml,.xml,application/ttml+xml,application/xml,text/xml"
				className={styles.fileInput}
				onChange={(event) => {
					const file = event.currentTarget.files?.[0];
					if (file) void requestImport(file);
				}}
				tabIndex={-1}
				aria-hidden="true"
			/>

			<div className={styles.controls}>
				<Flex align="center" gap="2" wrap="wrap">
					<label className={styles.syncControl}>
						<Checkbox
							checked={syncPlayback}
							onCheckedChange={(checked) => toggleSync(Boolean(checked))}
						/>
						<Text size="2">
							{t("ttmlComparison.syncPlayback", "Sync playback")}
						</Text>
					</label>
					{syncPlayback && (
						<Button
							size="1"
							variant="soft"
							onClick={toggleCurrentPlayback}
							disabled={!audioEngine.musicLoaded}
						>
							{audioPlaying
								? t("ttmlComparison.pauseBoth", "Pause both")
								: t("ttmlComparison.playBoth", "Play both")}
						</Button>
					)}
				</Flex>
				<Flex align="center" gap="2" wrap="wrap">
					<Text size="2" role="status">
						{t("ttmlComparison.differences", "{count} differences", {
							count: differences.length,
						})}
					</Text>
					<Tooltip
						content={t(
							"ttmlComparison.previousDifference",
							"Previous difference",
						)}
					>
						<IconButton
							size="1"
							variant="soft"
							aria-label={t(
								"ttmlComparison.previousDifference",
								"Previous difference",
							)}
							onClick={previousDifference}
							disabled={differences.length === 0}
						>
							‹
						</IconButton>
					</Tooltip>
					<Tooltip
						content={t("ttmlComparison.nextDifference", "Next difference")}
					>
						<IconButton
							size="1"
							variant="soft"
							aria-label={t("ttmlComparison.nextDifference", "Next difference")}
							onClick={nextDifference}
							disabled={differences.length === 0}
						>
							›
						</IconButton>
					</Tooltip>
				</Flex>
			</div>
			{loading && (
				<Text size="2" role="status">
					{t("ttmlComparison.loading", "Reading TTML...")}
				</Text>
			)}
			{importError && (
				<Text size="2" color="red" role="alert">
					{importError}
				</Text>
			)}

			<div className={styles.previewGrid}>
				<section
					className={styles.previewPanel}
					aria-label={t("ttmlComparison.current", "Current")}
				>
					<header className={styles.panelHeader}>
						<div className={styles.panelTitle}>
							<Text weight="bold">
								{t("ttmlComparison.current", "Current")}
							</Text>
							<Text size="1" color="gray">
								{t("ttmlComparison.lines", "{count} lines", {
									count: currentLyrics.lyricLines.length,
								})}
							</Text>
						</div>
						{!syncPlayback && (
							<Tooltip
								content={
									audioPlaying
										? t("ttmlComparison.pauseCurrent", "Pause current preview")
										: t("ttmlComparison.playCurrent", "Play current preview")
								}
							>
								<IconButton
									size="1"
									variant="soft"
									aria-label={
										audioPlaying
											? t(
													"ttmlComparison.pauseCurrent",
													"Pause current preview",
												)
											: t("ttmlComparison.playCurrent", "Play current preview")
									}
									onClick={toggleCurrentPlayback}
									disabled={!audioEngine.musicLoaded}
								>
									{audioPlaying ? <PauseFilled /> : <PlayFilled />}
								</IconButton>
							</Tooltip>
						)}
					</header>
					<div className={styles.previewViewport}>
						<PreviewRenderer />
					</div>
				</section>

				<section
					className={styles.previewPanel}
					aria-label={t("ttmlComparison.comparison", "Comparison")}
				>
					<header className={styles.panelHeader}>
						<div className={styles.panelTitle}>
							<Text weight="bold">
								{t("ttmlComparison.comparison", "Comparison")}
							</Text>
							{document && (
								<>
									<Text
										size="1"
										color="gray"
										className={styles.fileName}
										title={document.fileName}
									>
										{document.fileName}
									</Text>
									<Text size="1" color="gray">
										{t("ttmlComparison.lines", "{count} lines", {
											count: document.lyric.lyricLines.length,
										})}
									</Text>
								</>
							)}
							{dirty && (
								<Text size="1" role="status" className={styles.dirtyState}>
									{t("ttmlComparison.unsaved", "Unsaved")}
								</Text>
							)}
						</div>
						<Flex gap="1" align="center" wrap="wrap">
							<Button
								size="1"
								variant="soft"
								onClick={openFilePicker}
								disabled={busy}
							>
								{document
									? t("ttmlComparison.replace", "Replace")
									: t("ttmlComparison.import", "Import TTML")}
							</Button>
							{document && (
								<>
									<Button
										size="1"
										variant="soft"
										onClick={openSourceEditor}
										disabled={busy}
									>
										{t("ttmlComparison.editSource", "Edit TTML source")}
									</Button>
									<Button
										size="1"
										variant="soft"
										onClick={() => void saveComparison()}
										disabled={busy}
									>
										{t("common.save", "Save")}
									</Button>
									<Button
										size="1"
										variant="soft"
										onClick={() => void saveComparison(true)}
										disabled={busy}
									>
										{t("ttmlComparison.export", "Export")}
									</Button>
									<Button
										size="1"
										color="red"
										variant="soft"
										onClick={requestRemove}
										disabled={busy}
									>
										{t("common.remove", "Remove")}
									</Button>
								</>
							)}
							{document && !syncPlayback && (
								<Tooltip
									content={
										localPlaying
											? t(
													"ttmlComparison.pauseComparison",
													"Pause comparison preview",
												)
											: t(
													"ttmlComparison.playComparison",
													"Play comparison preview",
												)
									}
								>
									<IconButton
										size="1"
										variant="soft"
										aria-label={
											localPlaying
												? t(
														"ttmlComparison.pauseComparison",
														"Pause comparison preview",
													)
												: t(
														"ttmlComparison.playComparison",
														"Play comparison preview",
													)
										}
										onClick={toggleComparisonPlayback}
										disabled={comparisonDuration <= 0}
									>
										{localPlaying ? <PauseFilled /> : <PlayFilled />}
									</IconButton>
								</Tooltip>
							)}
						</Flex>
					</header>
					<div className={styles.previewViewport}>
						{document ? (
							<PreviewRenderer
								document={document.lyric}
								timeMs={syncPlayback ? currentTime : localTime}
								isPlaying={syncPlayback ? audioPlaying : localPlaying}
								seek={seekComparison}
								isComparison
							/>
						) : (
							<div className={styles.emptyState}>
								<Text>
									{t(
										"ttmlComparison.empty",
										"Import a TTML or XML file to compare it with the current document.",
									)}
								</Text>
								<Button onClick={openFilePicker} disabled={busy}>
									{loading
										? t("ttmlComparison.loading", "Reading TTML...")
										: t("ttmlComparison.import", "Import TTML")}
								</Button>
							</div>
						)}
					</div>
				</section>
			</div>

			<div
				className={styles.differenceSummary}
				role="status"
				aria-live="polite"
			>
				{!document ? (
					<Text size="2">
						{t(
							"ttmlComparison.noDifferences",
							"Import a comparison file to find differences.",
						)}
					</Text>
				) : activeDifference ? (
					<Flex direction="column" gap="1" minWidth="0">
						<Text size="2" weight="bold">
							{t(
								"ttmlComparison.differencePosition",
								"Difference {current} of {total}",
								{
									current: activeDifferenceIndex + 1,
									total: differences.length,
								},
							)}
						</Text>
						<Text size="2" className={styles.diffText}>
							{describeDifference(activeDifference, t)}
						</Text>
					</Flex>
				) : (
					<Text size="2">
						{t(
							"ttmlComparison.noDifferencesFound",
							"No differences found in the parsed lyrics and timings.",
						)}
					</Text>
				)}
			</div>

			<AlertDialog.Root
				open={pendingAction !== null}
				onOpenChange={(open) => {
					if (!open && !savingRef.current) setPendingAction(null);
				}}
			>
				<AlertDialog.Content maxWidth="420px">
					<AlertDialog.Title>
						{t(
							pendingAction?.type === "replace"
								? "ttmlComparison.replaceTitle"
								: "ttmlComparison.removeTitle",
							pendingAction?.type === "replace"
								? "Replace comparison TTML?"
								: "Remove comparison TTML?",
						)}
					</AlertDialog.Title>
					<AlertDialog.Description size="2">
						{t(
							"ttmlComparison.confirmDescription",
							"The comparison has unsaved changes. Save them before continuing?",
						)}
					</AlertDialog.Description>
					<Flex gap="2" justify="end" mt="4" wrap="wrap">
						<AlertDialog.Cancel>
							<Button
								variant="soft"
								onClick={() => setPendingAction(null)}
								disabled={busy}
							>
								{t("common.cancel", "Cancel")}
							</Button>
						</AlertDialog.Cancel>
						<Button
							variant="soft"
							color="red"
							onClick={continueWithoutSaving}
							disabled={busy}
						>
							{pendingAction?.type === "remove"
								? t(
										"ttmlComparison.removeWithoutSaving",
										"Remove without saving",
									)
								: t(
										"ttmlComparison.replaceWithoutSaving",
										"Replace without saving",
									)}
						</Button>
						<Button onClick={() => void saveAndContinue()} disabled={busy}>
							{pendingAction?.type === "remove"
								? t("ttmlComparison.saveAndRemove", "Save and remove")
								: t("ttmlComparison.saveAndReplace", "Save and replace")}
						</Button>
					</Flex>
				</AlertDialog.Content>
			</AlertDialog.Root>

			<Dialog.Root
				open={editingSource}
				onOpenChange={(open) => {
					setEditingSource(open);
					if (!open) setSourceEditError(null);
				}}
			>
				<Dialog.Content maxWidth="800px">
					<Dialog.Title>
						{t("ttmlComparison.editSource", "Edit TTML source")}
					</Dialog.Title>
					<Dialog.Description size="2">
						{t(
							"ttmlComparison.editSourceDescription",
							"Edit the comparison's TTML source, then apply it to update the preview.",
						)}
					</Dialog.Description>
					<TextArea
						className={styles.sourceEditor}
						value={sourceDraft}
						onChange={(event) => setSourceDraft(event.currentTarget.value)}
						aria-label={t("ttmlComparison.editSource", "Edit TTML source")}
						spellCheck={false}
					/>
					{sourceEditError && (
						<Text size="2" color="red" role="alert">
							{sourceEditError}
						</Text>
					)}
					<Flex gap="2" justify="end" mt="3">
						<Dialog.Close>
							<Button variant="soft">{t("common.cancel", "Cancel")}</Button>
						</Dialog.Close>
						<Button onClick={applySourceEdit}>
							{t("ttmlComparison.applyChanges", "Apply changes")}
						</Button>
					</Flex>
				</Dialog.Content>
			</Dialog.Root>
		</div>
	);
}

function describeDifference(
	difference: LyricDifference,
	t: (key: string, fallback: string) => string,
) {
	if (difference.kind === "current-only")
		return `${t("ttmlComparison.currentOnly", "Only in Current")} ${difference.currentIndex === undefined ? "" : difference.currentIndex + 1}: ${lineText(difference.currentLine)}`;
	if (difference.kind === "comparison-only")
		return `${t("ttmlComparison.comparisonOnly", "Only in Comparison")} ${difference.comparisonIndex === undefined ? "" : difference.comparisonIndex + 1}: ${lineText(difference.comparisonLine)}`;
	const parts: string[] = [];
	if (difference.textChanged)
		parts.push(t("ttmlComparison.textChanged", "Text differs"));
	if (difference.timingChanged)
		parts.push(t("ttmlComparison.timingChanged", "Timing differs"));
	if (difference.structureChanged)
		parts.push(t("ttmlComparison.structureChanged", "Structure differs"));
	const line = difference.currentLine;
	const otherLine = difference.comparisonLine;
	const timing =
		line && otherLine
			? `${msToTimestamp(line.startTime)}-${msToTimestamp(line.endTime)} / ${msToTimestamp(otherLine.startTime)}-${msToTimestamp(otherLine.endTime)}`
			: "";
	const lines = [
		line &&
			`${t("ttmlComparison.current", "Current")} ${difference.currentIndex === undefined ? "" : difference.currentIndex + 1}: ${lineText(line)}`,
		otherLine &&
			`${t("ttmlComparison.comparison", "Comparison")} ${difference.comparisonIndex === undefined ? "" : difference.comparisonIndex + 1}: ${lineText(otherLine)}`,
	]
		.filter(Boolean)
		.join(" / ");
	return `${parts.join(", ")}${lines ? ` · ${lines}` : ""}${timing ? ` · ${timing}` : ""}`;
}

function lineText(line: LyricDifference["currentLine"]) {
	return (
		line?.words
			.map((word) => word.word)
			.join("")
			.trim() ?? ""
	);
}

export default TTMLComparison;
