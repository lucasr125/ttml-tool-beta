import {
	ErrorCircle16Regular,
	Info16Regular,
	Warning16Regular,
} from "@fluentui/react-icons";
import {
	Box,
	Button,
	Dialog,
	Flex,
	ScrollArea,
	Select,
	Switch,
	Text,
	TextField,
} from "@radix-ui/themes";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { audioEngine } from "$/modules/audio/audio-engine";
import { currentDurationAtom } from "$/modules/audio/states";
import { expandToLineAtom } from "$/modules/lyric-editor/states/sections";
import { qualityCheckerDialogAtom } from "$/states/dialogs";
import {
	lyricLinesAtom,
	selectedLinesAtom,
	selectedWordsAtom,
	showPreviewPanelAtom,
	ToolMode,
	toolModeAtom,
} from "$/states/main";
import {
	analyzeQuality,
	applyQCQuickFix,
	DEFAULT_QC_SETTINGS,
	type QCCategory,
	type QCIssue,
	type QCReport,
	type QCSettings,
	type QCSeverity,
} from "./logic";
import styles from "./QualityCheckerDialog.module.css";
import { qcSettingsAtom } from "./states";

type Filter = "all" | QCSeverity | QCCategory;
type Sort = "severity" | "line" | "time";

const severityRank: Record<QCSeverity, number> = {
	error: 0,
	warning: 1,
	suggestion: 2,
};

function SeverityIcon({ severity }: { severity: QCSeverity }) {
	if (severity === "error") return <ErrorCircle16Regular />;
	if (severity === "warning") return <Warning16Regular />;
	return <Info16Regular />;
}

export const QualityCheckerDialog = () => {
	const { t } = useTranslation();
	const [open, setOpen] = useAtom(qualityCheckerDialogAtom);
	const doc = useAtomValue(lyricLinesAtom);
	const mediaDurationMs = useAtomValue(currentDurationAtom);
	const [settings, setSettings] = useAtom(qcSettingsAtom);
	const setLyricLines = useSetAtom(lyricLinesAtom);
	const setSelectedLines = useSetAtom(selectedLinesAtom);
	const setSelectedWords = useSetAtom(selectedWordsAtom);
	const setToolMode = useSetAtom(toolModeAtom);
	const setPreviewPanel = useSetAtom(showPreviewPanelAtom);
	const setExpandToLine = useSetAtom(expandToLineAtom);

	const [report, setReport] = useState<QCReport | null>(null);
	const [analyzing, setAnalyzing] = useState(false);
	const [filter, setFilter] = useState<Filter>("all");
	const [sort, setSort] = useState<Sort>("severity");
	const [showSettings, setShowSettings] = useState(false);
	const [fixPreview, setFixPreview] = useState<QCIssue[] | null>(null);

	const runAnalysis = async () => {
		setAnalyzing(true);
		await new Promise<void>((resolve) => setTimeout(resolve, 0));
		const duration =
			Number.isFinite(mediaDurationMs) && mediaDurationMs > 0
				? mediaDurationMs
				: undefined;
		setReport(analyzeQuality(doc, settings, duration));
		setAnalyzing(false);
	};

	const filteredIssues = useMemo(() => {
		if (!report) return [];
		const filtered = report.issues.filter((item) =>
			filter === "all"
				? true
				: item.severity === filter || item.category === filter,
		);
		return [...filtered].sort((a, b) => {
			if (sort === "severity")
				return severityRank[a.severity] - severityRank[b.severity];
			if (sort === "line")
				return (
					(a.lineIndex ?? Number.MAX_SAFE_INTEGER) -
					(b.lineIndex ?? Number.MAX_SAFE_INTEGER)
				);
			return (
				(a.timeMs ?? Number.MAX_SAFE_INTEGER) -
				(b.timeMs ?? Number.MAX_SAFE_INTEGER)
			);
		});
	}, [report, filter, sort]);

	const goToIssue = (issue: QCIssue) => {
		if (issue.lineId) {
			setSelectedLines(new Set([issue.lineId]));
			const line = doc.lyricLines.find((item) => item.id === issue.lineId);
			const word = line?.words.find((item) => item.word.trim());
			setSelectedWords(new Set(word ? [word.id] : []));
			setExpandToLine(issue.lineId);
			setToolMode(ToolMode.Edit);
		}
		if (issue.timeMs !== undefined && Number.isFinite(issue.timeMs)) {
			audioEngine.seekMusic(issue.timeMs / 1000);
		}
		setPreviewPanel(true);
		setOpen(false);
	};

	const applyFix = (issue: QCIssue) => {
		if (!issue.quickFix) return;
		const next = applyQCQuickFix(doc, issue.quickFix);
		setLyricLines(next);
		setFixPreview(null);
		const duration =
			Number.isFinite(mediaDurationMs) && mediaDurationMs > 0
				? mediaDurationMs
				: undefined;
		setReport(analyzeQuality(next, settings, duration));
	};

	const fixes = report?.issues.filter((item) => item.quickFix) ?? [];
	const openFixPreview = () => setFixPreview(fixes);
	const applyFixes = () => {
		if (!fixPreview) return;
		let next = doc;
		for (const issue of fixPreview) {
			if (issue.quickFix) next = applyQCQuickFix(next, issue.quickFix);
		}
		setLyricLines(next);
		setFixPreview(null);
		const duration =
			Number.isFinite(mediaDurationMs) && mediaDurationMs > 0
				? mediaDurationMs
				: undefined;
		setReport(analyzeQuality(next, settings, duration));
	};

	const setSetting = <K extends keyof QCSettings>(
		key: K,
		value: QCSettings[K],
	) => setSettings((current) => ({ ...current, [key]: value }));

	const resetSettings = () => setSettings({ ...DEFAULT_QC_SETTINGS });

	const renderFilter = (value: Filter, label: string) => (
		<Button
			key={value}
			className={styles.filter}
			size="1"
			variant={filter === value ? "solid" : "soft"}
			color={filter === value ? undefined : "gray"}
			onClick={() => setFilter(value)}
		>
			{label}
		</Button>
	);

	return (
		<Dialog.Root open={open} onOpenChange={setOpen}>
			<Dialog.Content className={styles.dialog}>
				<Dialog.Title>
					{t("qualityChecker.title", "Quality Checker")}
				</Dialog.Title>
				<Dialog.Description size="2" color="gray">
					{t(
						"qualityChecker.description",
						"Review the open TTML document without changing it.",
					)}
				</Dialog.Description>

				<Flex direction="column" mt="4">
					<div className={styles.toolbar}>
						<Flex gap="2">
							<Button onClick={() => void runAnalysis()} disabled={analyzing}>
								{analyzing
									? t("qualityChecker.analyzing", "Analyzing...")
									: t("qualityChecker.analyze", "Analyze document")}
							</Button>
							<Button
								variant="soft"
								color="gray"
								onClick={() => setShowSettings((value) => !value)}
							>
								{t("qualityChecker.settings", "Settings")}
							</Button>
						</Flex>
						{fixes.length > 0 && (
							<Button
								variant="soft"
								onClick={openFixPreview}
								disabled={Boolean(fixPreview)}
							>
								{t("qualityChecker.previewFixes", "Preview quick fixes")}
							</Button>
						)}
					</div>

					{showSettings && (
						<Box className={styles.settings}>
							<NumberSetting
								label={t(
									"qualityChecker.maxCharacters",
									"Max characters per line",
								)}
								value={settings.maxCharactersPerLine}
								onChange={(value) => setSetting("maxCharactersPerLine", value)}
							/>
							<NumberSetting
								label={t("qualityChecker.maxLines", "Max lines per caption")}
								value={settings.maxLinesPerCaption}
								onChange={(value) => setSetting("maxLinesPerCaption", value)}
							/>
							<NumberSetting
								label={t("qualityChecker.maxCps", "Max characters per second")}
								value={settings.maxCps}
								onChange={(value) => setSetting("maxCps", value)}
							/>
							<NumberSetting
								label={t("qualityChecker.maxWpm", "Max words per minute")}
								value={settings.maxWpm}
								onChange={(value) => setSetting("maxWpm", value)}
							/>
							<NumberSetting
								label={t("qualityChecker.minDuration", "Minimum duration (ms)")}
								value={settings.minDurationMs}
								onChange={(value) => setSetting("minDurationMs", value)}
							/>
							<NumberSetting
								label={t("qualityChecker.maxDuration", "Maximum duration (ms)")}
								value={settings.maxDurationMs}
								onChange={(value) => setSetting("maxDurationMs", value)}
							/>
							<ToggleSetting
								label={t("qualityChecker.checkOverlaps", "Check overlaps")}
								checked={settings.checkOverlaps}
								onChange={(value) => setSetting("checkOverlaps", value)}
							/>
							<ToggleSetting
								label={t(
									"qualityChecker.checkReadability",
									"Check readability",
								)}
								checked={settings.checkReadability}
								onChange={(value) => setSetting("checkReadability", value)}
							/>
							<ToggleSetting
								label={t("qualityChecker.checkContent", "Check content")}
								checked={settings.checkContent}
								onChange={(value) => setSetting("checkContent", value)}
							/>
							<ToggleSetting
								label={t(
									"qualityChecker.checkStructural",
									"Check TTML structure",
								)}
								checked={settings.checkStructural}
								onChange={(value) => setSetting("checkStructural", value)}
							/>
							<Button variant="soft" color="gray" onClick={resetSettings}>
								{t("qualityChecker.reset", "Restore defaults")}
							</Button>
						</Box>
					)}

					{fixPreview && (
						<div className={styles.preview}>
							<Text weight="bold">
								{t("qualityChecker.fixPreviewTitle", "Quick fix preview")}
							</Text>
							<Text size="2" color="gray" as="div" mt="1">
								{t(
									"qualityChecker.fixPreviewDescription",
									"{count} safe fixes will be applied together.",
									{ count: fixPreview.length },
								)}
							</Text>
							<Flex justify="end" gap="2" mt="3">
								<Button
									variant="soft"
									color="gray"
									onClick={() => setFixPreview(null)}
								>
									{t("qualityChecker.cancel", "Cancel")}
								</Button>
								<Button onClick={applyFixes}>
									{t("qualityChecker.applyFixes", "Apply fixes")}
								</Button>
							</Flex>
						</div>
					)}

					{report && (
						<>
							<div className={styles.summary}>
								<Metric
									label={t("qualityChecker.lines", "Lines")}
									value={String(report.lineCount)}
								/>
								<Metric
									label={t("qualityChecker.errors", "Errors")}
									value={String(report.errorCount)}
								/>
								<Metric
									label={t("qualityChecker.warnings", "Warnings")}
									value={String(report.warningCount)}
								/>
								<Metric
									label={t("qualityChecker.suggestions", "Suggestions")}
									value={String(report.suggestionCount)}
								/>
								<Metric
									label={t("qualityChecker.approved", "Approved")}
									value={`${report.approvedPercent}%`}
								/>
							</div>

							<div className={styles.filters}>
								{renderFilter("all", t("qualityChecker.filterAll", "All"))}
								{renderFilter(
									"error",
									t("qualityChecker.filterErrors", "Errors"),
								)}
								{renderFilter(
									"warning",
									t("qualityChecker.filterWarnings", "Warnings"),
								)}
								{renderFilter(
									"suggestion",
									t("qualityChecker.filterSuggestions", "Suggestions"),
								)}
								{renderFilter("sync", t("qualityChecker.categorySync", "Sync"))}
								{renderFilter(
									"readability",
									t("qualityChecker.categoryReadability", "Readability"),
								)}
								{renderFilter(
									"content",
									t("qualityChecker.categoryContent", "Content"),
								)}
								{renderFilter(
									"structural",
									t("qualityChecker.categoryStructural", "Structural"),
								)}
								<Select.Root
									value={sort}
									onValueChange={(value) => setSort(value as Sort)}
								>
									<Select.Trigger
										aria-label={t("qualityChecker.sort", "Sort results")}
									/>
									<Select.Content>
										<Select.Item value="severity">
											{t("qualityChecker.sortSeverity", "Severity")}
										</Select.Item>
										<Select.Item value="line">
											{t("qualityChecker.sortLine", "Line number")}
										</Select.Item>
										<Select.Item value="time">
											{t("qualityChecker.sortTime", "Time")}
										</Select.Item>
									</Select.Content>
								</Select.Root>
							</div>

							<ScrollArea
								className={styles.results}
								type="auto"
								scrollbars="vertical"
							>
								{filteredIssues.length === 0 ? (
									<Box py="6" style={{ textAlign: "center" }}>
										<Text color="gray">
											{t(
												"qualityChecker.noIssues",
												report.issueCount === 0
													? "No problems found. The document passed this check."
													: "No results match this filter.",
											)}
										</Text>
									</Box>
								) : (
									filteredIssues.map((issue) => (
										<IssueCard
											key={issue.id}
											issue={issue}
											onGo={() => goToIssue(issue)}
											onFix={() => applyFix(issue)}
										/>
									))
								)}
							</ScrollArea>
						</>
					)}
				</Flex>
			</Dialog.Content>
		</Dialog.Root>
	);
};

function Metric({ label, value }: { label: string; value: string }) {
	return (
		<div className={styles.metric}>
			<Text size="1" color="gray" as="div">
				{label}
			</Text>
			<Text size="5" weight="bold" as="div">
				{value}
			</Text>
		</div>
	);
}

function NumberSetting({
	label,
	value,
	onChange,
}: {
	label: string;
	value: number;
	onChange: (value: number) => void;
}) {
	return (
		<div className={styles.settingRow}>
			<Text size="2">{label}</Text>
			<TextField.Root
				className={styles.numberField}
				type="number"
				value={String(value)}
				onChange={(event) => {
					const next = Number(event.currentTarget.value);
					if (Number.isFinite(next)) onChange(next);
				}}
			/>
		</div>
	);
}

function ToggleSetting({
	label,
	checked,
	onChange,
}: {
	label: string;
	checked: boolean;
	onChange: (value: boolean) => void;
}) {
	return (
		<div className={styles.settingRow}>
			<Text size="2">{label}</Text>
			<Switch checked={checked} onCheckedChange={onChange} />
		</div>
	);
}

function IssueCard({
	issue,
	onGo,
	onFix,
}: {
	issue: QCIssue;
	onGo: () => void;
	onFix: () => void;
}) {
	const { t } = useTranslation();
	const severityColor =
		issue.severity === "error"
			? "red"
			: issue.severity === "warning"
				? "amber"
				: "gray";
	const time =
		issue.timeMs === undefined
			? ""
			: new Date(issue.timeMs).toISOString().slice(11, 23);
	return (
		<div className={styles.issue}>
			<div className={styles.issueHeader}>
				<Flex gap="2" align="start" style={{ minWidth: 0 }}>
					<Box mt="1" style={{ color: `var(--${severityColor}-9)` }}>
						<SeverityIcon severity={issue.severity} />
					</Box>
					<Flex direction="column" gap="1" style={{ minWidth: 0 }}>
						<Text weight="bold">{issue.title}</Text>
						<Text size="2" as="div">
							{issue.description}
						</Text>
						<Text size="1" color="gray" as="div">
							{issue.lineIndex !== undefined
								? t("qualityChecker.captionNumber", "Caption {number}", {
										number: issue.lineIndex + 1,
									})
								: t("qualityChecker.documentIssue", "Document")}
							{time ? ` · ${time}` : ""}
						</Text>
					</Flex>
				</Flex>
				<div className={styles.issueActions}>
					{issue.quickFix && (
						<Button size="1" variant="soft" onClick={onFix}>
							{t("qualityChecker.fix", "Fix")}
						</Button>
					)}
					{issue.lineId && (
						<Button size="1" variant="soft" color="gray" onClick={onGo}>
							{t("qualityChecker.goToCaption", "Go to caption")}
						</Button>
					)}
				</div>
			</div>
			{issue.text && (
				<Text size="2" as="div" mt="2" style={{ whiteSpace: "pre-wrap" }}>
					“{issue.text}”
				</Text>
			)}
			<Text size="2" color="gray" as="div" mt="2">
				{issue.reason}
			</Text>
			{issue.correction && (
				<Text size="2" as="div" mt="1">
					{issue.correction}
				</Text>
			)}
		</div>
	);
}
