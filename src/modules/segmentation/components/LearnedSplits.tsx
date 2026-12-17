import { DeleteRegular, EditRegular } from "@fluentui/react-icons";
import {
	AlertDialog,
	Box,
	Button,
	Dialog,
	Flex,
	IconButton,
	Select,
	Text,
	TextField,
} from "@radix-ui/themes";
import { useAtom, useSetAtom } from "jotai";
import { memo, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-toastify";
import {
	segmentationEngineAtom,
	segmentationLearnedRulesAtom,
	segmentationLearningModeAtom,
	segmentationLearningReferenceEngineAtom,
	segmentationLocalLearningDataAtom,
} from "$/modules/segmentation/states";
import { createLearnedRule } from "$/modules/segmentation/utils/learned-rules";
import {
	deleteLocalLearningPattern,
	getLocalLearningProfile,
	LOCAL_LEARNING_MIN_WORDS,
	updateLocalLearningPattern,
} from "$/modules/segmentation/utils/local-learning";
import { learner } from "$/modules/segmentation/utils/local-learning-learner";
import { LOCAL_LEARNING_REFERENCE_ENGINES } from "$/modules/segmentation/utils/syllabification-engines";
import { learnedSplitsDialogAtom } from "$/states/dialogs";
import { error as logError } from "$/utils/logging";
import styles from "./AdvancedSegmentation.module.css";
import { ManualWordSplitter } from "./ManualWordSplitter";

function getSegments(word: string, boundaries: number[]): string[] {
	const chars = Array.from(word);
	const segments: string[] = [];
	let start = 0;
	for (const end of boundaries) {
		segments.push(chars.slice(start, end).join(""));
		start = end;
	}
	segments.push(chars.slice(start).join(""));
	return segments;
}

export const LearnedSplitsDialog = memo(() => {
	const [open, setOpen] = useAtom(learnedSplitsDialogAtom);
	const [learnedRules, setLearnedRules] = useAtom(segmentationLearnedRulesAtom);
	const [localLearningData, setLocalLearningData] = useAtom(
		segmentationLocalLearningDataAtom,
	);
	const setSegmentationEngine = useSetAtom(segmentationEngineAtom);
	const [learningMode, setLearningMode] = useAtom(segmentationLearningModeAtom);
	const [learningReferenceEngine, setLearningReferenceEngine] = useAtom(
		segmentationLearningReferenceEngineAtom,
	);
	const [word, setWord] = useState("");
	const [splitIndices, setSplitIndices] = useState(new Set<number>());
	const [search, setSearch] = useState("");
	const [clearTarget, setClearTarget] = useState<"rules" | "patterns" | null>(
		null,
	);
	const [editingPatternKey, setEditingPatternKey] = useState<string | null>(
		null,
	);
	const [editingGroups, setEditingGroups] = useState("");
	const [invalidGroups, setInvalidGroups] = useState(false);
	const { t } = useTranslation();
	const localProfile = getLocalLearningProfile(
		localLearningData,
		learningReferenceEngine,
	);
	const learningStatus = learner.getStatus(learningReferenceEngine);
	const localPatterns = useMemo(
		() =>
			Object.entries(localProfile.patterns).sort(([left], [right]) =>
				left.localeCompare(right),
			),
		[localProfile.patterns],
	);

	const toggleSplitPoint = useCallback((index: number) => {
		setSplitIndices((previous) => {
			const next = new Set(previous);
			if (next.has(index)) next.delete(index);
			else next.add(index);
			return next;
		});
	}, []);

	const persistLocalLearningData = useCallback(
		(data: typeof localLearningData) => {
			setLocalLearningData(data);
			void learner
				.persistData(data, learningReferenceEngine)
				.catch((error: unknown) => {
					logError("Failed to save local learning rules", error);
					toast.error(
						t(
							"advancedSegmentDialog.learned.local.storageError",
							"Could not save local learning rules. Check app logs.",
						),
					);
				});
		},
		[learningReferenceEngine, setLocalLearningData, t],
	);

	const saveRule = useCallback(() => {
		const rule = createLearnedRule(word, splitIndices);
		if (!rule) return;
		const next = new Map(learnedRules);
		next.set(rule.key, rule.boundaries);
		setLearnedRules(next);
		setWord("");
		setSplitIndices(new Set());
	}, [learnedRules, setLearnedRules, splitIndices, word]);

	const allRules = useMemo(
		() =>
			Array.from(learnedRules.entries()).sort(([a], [b]) => a.localeCompare(b)),
		[learnedRules],
	);
	const savePattern = useCallback(
		(key: string, syllableCount: number) => {
			const groups = editingGroups.split("+").map((part) => Number(part));
			if (
				groups.length < 2 ||
				groups.some((size) => !Number.isInteger(size) || size <= 0) ||
				groups.reduce((sum, size) => sum + size, 0) !== syllableCount
			) {
				setInvalidGroups(true);
				return;
			}
			persistLocalLearningData(
				updateLocalLearningPattern(
					localLearningData,
					learningReferenceEngine,
					key,
					groups,
				),
			);
			setEditingPatternKey(null);
			setInvalidGroups(false);
		},
		[
			editingGroups,
			learningReferenceEngine,
			localLearningData,
			persistLocalLearningData,
		],
	);
	const rules = useMemo(() => {
		const query = Array.from(search.normalize("NFC").toLowerCase());
		if (!query) return allRules;

		return allRules.filter(([ruleWord]) => {
			let queryIndex = 0;
			for (const char of ruleWord.normalize("NFC").toLowerCase()) {
				if (char === query[queryIndex]) queryIndex++;
				if (queryIndex === query.length) return true;
			}
			return false;
		});
	}, [allRules, search]);

	return (
		<Dialog.Root open={open} onOpenChange={setOpen}>
			<Dialog.Content maxWidth="700px">
				<Dialog.Title>
					{t("advancedSegmentDialog.learned.title", "Learned split rules")}
				</Dialog.Title>
				<Dialog.Description size="2" color="gray">
					{t(
						"advancedSegmentDialog.learned.description",
						"These rules match any casing and ignore surrounding punctuation.",
					)}
				</Dialog.Description>

				<Flex direction="column" gap="3" mt="4">
					<Box>
						<Flex justify="between" align="center" gap="2" wrap="wrap">
							<Text weight="medium">
								{t(
									"advancedSegmentDialog.learned.local.title",
									"Local learning patterns",
								)}
							</Text>
							<Text size="2" color="gray">
								{t(
									"advancedSegmentDialog.learned.local.progress",
									"{observed}/{required} words observed",
									{
										observed: Math.min(
											learningStatus.manualWordsObserved,
											LOCAL_LEARNING_MIN_WORDS,
										),
										required: LOCAL_LEARNING_MIN_WORDS,
									},
								)}
							</Text>
							<Flex align="center" gap="2" wrap="wrap">
								<Text size="2" color="gray" role="status" aria-live="polite">
									{learningStatus.ready
										? t("advancedSegmentDialog.learned.local.ready", "Ready")
										: t(
												"advancedSegmentDialog.learned.local.learning",
												"Learning ({observed}/{required})",
												{
													observed: Math.min(
														learningStatus.manualWordsObserved,
														LOCAL_LEARNING_MIN_WORDS,
													),
													required: LOCAL_LEARNING_MIN_WORDS,
												},
											)}
								</Text>
								<Button
									size="1"
									variant={learningMode ? "solid" : "soft"}
									aria-pressed={learningMode}
									disabled={learningStatus.ready}
									onClick={() => {
										setSegmentationEngine("local-learning");
										setLearningMode(!learningMode);
									}}
								>
									{t(
										"advancedSegmentDialog.learned.local.learn",
										"Learn splitting",
									)}
								</Button>
							</Flex>
						</Flex>
						<Select.Root
							value={learningReferenceEngine}
							onValueChange={(value) =>
								setLearningReferenceEngine(
									value as typeof learningReferenceEngine,
								)
							}
						>
							<Select.Trigger
								style={{ width: "100%", marginTop: "var(--space-2)" }}
							/>
							<Select.Content>
								{LOCAL_LEARNING_REFERENCE_ENGINES.map(({ id, name }) => (
									<Select.Item key={id} value={id}>
										{name}
									</Select.Item>
								))}
							</Select.Content>
						</Select.Root>
						<Text size="2" color="gray" mt="2" as="p">
							{t(
								"advancedSegmentDialog.learned.local.description",
								"Patterns are saved on this device and shared across lyric files using the same reference.",
							)}
						</Text>
						{localPatterns.length === 0 ? (
							<Text size="2" color="gray" mt="2" as="p">
								{t(
									"advancedSegmentDialog.learned.local.empty",
									"No patterns yet. Start learning and split words by hand to teach a pattern.",
								)}
							</Text>
						) : (
							<Box className={styles.ruleList} mt="2">
								{localPatterns.map(([key, pattern]) => (
									<Flex
										key={key}
										direction="column"
										gap="2"
										mb="2"
										pb="2"
										style={{ borderBottom: "1px solid var(--gray-5)" }}
									>
										<Flex justify="between" align="center" gap="2">
											<Text size="2">
												{t(
													"advancedSegmentDialog.learned.local.pattern",
													"{syllables} syllables: {groups} (score {score}, rejoined {rejoins})",
													{
														syllables: pattern.syllableCount,
														groups: pattern.groups.join("+"),
														score: pattern.positive - pattern.negative,
														rejoins: pattern.rejoins,
													},
												)}
											</Text>
											<Flex gap="1">
												<IconButton
													size="1"
													variant="ghost"
													color="gray"
													aria-label={t(
														"advancedSegmentDialog.learned.local.edit",
														"Edit learned pattern",
													)}
													onClick={() => {
														setEditingPatternKey(key);
														setEditingGroups(pattern.groups.join("+"));
														setInvalidGroups(false);
													}}
												>
													<EditRegular />
												</IconButton>
												<IconButton
													size="1"
													variant="ghost"
													color="gray"
													aria-label={t(
														"advancedSegmentDialog.learned.local.delete",
														"Delete learned pattern",
													)}
													onClick={() =>
														persistLocalLearningData(
															deleteLocalLearningPattern(
																localLearningData,
																learningReferenceEngine,
																key,
															),
														)
													}
												>
													<DeleteRegular />
												</IconButton>
											</Flex>
										</Flex>
										{editingPatternKey === key && (
											<Flex gap="2" align="center" wrap="wrap">
												<TextField.Root
													aria-label={t(
														"advancedSegmentDialog.learned.local.groups",
														"Syllable groups",
													)}
													value={editingGroups}
													onChange={(event) => {
														setEditingGroups(event.target.value);
														setInvalidGroups(false);
													}}
													placeholder={t(
														"advancedSegmentDialog.learned.local.groupsPlaceholder",
														"1+1+2",
													)}
												/>
												<Button
													size="1"
													onClick={() =>
														savePattern(key, pattern.syllableCount)
													}
												>
													{t(
														"advancedSegmentDialog.learned.local.save",
														"Save",
													)}
												</Button>
												<Button
													size="1"
													variant="soft"
													color="gray"
													onClick={() => {
														setEditingPatternKey(null);
														setInvalidGroups(false);
													}}
												>
													{t("common.cancel", "Cancel")}
												</Button>
												{invalidGroups && (
													<Text size="1" color="red" role="alert">
														{t(
															"advancedSegmentDialog.learned.local.invalidGroups",
															"Use positive group sizes that add up to {count}.",
															{ count: pattern.syllableCount },
														)}
													</Text>
												)}
											</Flex>
										)}
									</Flex>
								))}
							</Box>
						)}
						{localPatterns.length > 0 && (
							<Button
								size="1"
								variant="soft"
								color="red"
								mt="2"
								onClick={() => setClearTarget("patterns")}
							>
								{t(
									"advancedSegmentDialog.learned.local.clear",
									"Clear local learning",
								)}
							</Button>
						)}
					</Box>

					<TextField.Root
						placeholder={t(
							"advancedSegmentDialog.learned.input",
							"Type a word to teach the splitter…",
						)}
						value={word}
						onChange={(event) => {
							setWord(event.target.value);
							setSplitIndices(new Set());
						}}
					/>
					<ManualWordSplitter
						word={word}
						splitIndices={splitIndices}
						onSplitIndexToggle={toggleSplitPoint}
					/>
					<Flex justify="between" align="center">
						<Text size="2" color="gray">
							{t(
								"advancedSegmentDialog.learned.saveHint",
								"Saving replaces the existing rule for this word.",
							)}
						</Text>
						<Button onClick={saveRule} disabled={!word}>
							{t("advancedSegmentDialog.learned.save", "Save learned split")}
						</Button>
					</Flex>

					<Flex justify="between" align="center" mt="2">
						<Text weight="medium">
							{t(
								"advancedSegmentDialog.learned.saved",
								"Saved rules ({count})",
								{
									count: allRules.length,
								},
							)}
						</Text>
						{allRules.length > 0 && (
							<Button
								size="1"
								variant="soft"
								color="red"
								onClick={() => setClearTarget("rules")}
							>
								{t("advancedSegmentDialog.learned.clear", "Clear all")}
							</Button>
						)}
					</Flex>
					{allRules.length > 0 && (
						<TextField.Root
							placeholder={t(
								"advancedSegmentDialog.learned.search",
								"Search saved rules…",
							)}
							value={search}
							onChange={(event) => setSearch(event.target.value)}
						/>
					)}

					{rules.length > 0 && (
						<Box className={styles.ruleList}>
							{rules.map(([ruleWord, boundaries]) => (
								<Flex key={ruleWord} justify="between" align="center" mb="2">
									<Flex align="center" gap="2" wrap="wrap">
										<span className={styles.previewWord}>{ruleWord}</span>
										<Text color="gray" as="span">
											→
										</Text>
										{getSegments(ruleWord, boundaries).map((part, index) => (
											<span
												className={styles.previewWord}
												// biome-ignore lint/suspicious/noArrayIndexKey: split boundary order is stable
												key={`${ruleWord}-${index}`}
											>
												{part}
											</span>
										))}
									</Flex>
									<Flex gap="1">
										<IconButton
											size="1"
											variant="ghost"
											color="gray"
											aria-label={t(
												"advancedSegmentDialog.learned.local.editRule",
												"Edit learned split",
											)}
											onClick={() => {
												setWord(ruleWord);
												setSplitIndices(new Set(boundaries));
											}}
										>
											<EditRegular />
										</IconButton>
										<IconButton
											size="1"
											variant="ghost"
											color="gray"
											aria-label={t(
												"advancedSegmentDialog.learned.local.deleteRule",
												"Delete learned split",
											)}
											onClick={() => {
												const next = new Map(learnedRules);
												next.delete(ruleWord);
												setLearnedRules(next);
											}}
										>
											<DeleteRegular />
										</IconButton>
									</Flex>
								</Flex>
							))}
						</Box>
					)}
					{allRules.length > 0 && rules.length === 0 && (
						<Text size="2" color="gray" align="center">
							{t(
								"advancedSegmentDialog.learned.noResults",
								"No matching learned splits.",
							)}
						</Text>
					)}
				</Flex>

				<AlertDialog.Root
					open={clearTarget !== null}
					onOpenChange={(isOpen) => {
						if (!isOpen) setClearTarget(null);
					}}
				>
					<AlertDialog.Content maxWidth="420px">
						<AlertDialog.Title>
							{t(
								clearTarget === "patterns"
									? "advancedSegmentDialog.learned.local.clearTitle"
									: "advancedSegmentDialog.learned.clearTitle",
								clearTarget === "patterns"
									? "Clear all local learning patterns?"
									: "Clear all learned splits?",
							)}
						</AlertDialog.Title>
						<AlertDialog.Description size="2">
							{t(
								clearTarget === "patterns"
									? "advancedSegmentDialog.learned.local.clearDescription"
									: "advancedSegmentDialog.learned.clearDescription",
								clearTarget === "patterns"
									? "This removes the observed words and patterns for the selected reference."
									: "This permanently removes every learned split rule from this device.",
							)}
						</AlertDialog.Description>
						<Flex gap="3" mt="4" justify="end">
							<AlertDialog.Cancel>
								<Button variant="soft" color="gray">
									{t("common.cancel", "Cancel")}
								</Button>
							</AlertDialog.Cancel>
							<AlertDialog.Action>
								<Button
									color="red"
									onClick={() => {
										if (clearTarget === "patterns") {
											persistLocalLearningData({
												...localLearningData,
												profiles: {
													...localLearningData.profiles,
													[learningReferenceEngine]: {
														manualWordsObserved: 0,
														ready: false,
														seenWords: {},
														patterns: {},
													},
												},
											});
										} else {
											setLearnedRules(new Map());
										}
										setClearTarget(null);
									}}
								>
									{t(
										clearTarget === "patterns"
											? "advancedSegmentDialog.learned.local.clear"
											: "advancedSegmentDialog.learned.clear",
										"Clear all",
									)}
								</Button>
							</AlertDialog.Action>
						</Flex>
					</AlertDialog.Content>
				</AlertDialog.Root>
			</Dialog.Content>
		</Dialog.Root>
	);
});
