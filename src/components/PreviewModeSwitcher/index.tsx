import { Button, Flex, Text } from "@radix-ui/themes";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { Suspense, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import SuspensePlaceHolder from "$/components/SuspensePlaceHolder";
import { audioEngine } from "$/modules/audio/audio-engine";
import { audioPlayingAtom, currentTimeAtom } from "$/modules/audio/states";
import { hasNoTiming } from "$/modules/lyric-editor/utils/timing-status";
import { PreviewProblemsBanner } from "$/modules/preview-problems/PreviewProblemsBanner";
import {
	PreviewModeType,
	previewModeTypeAtom,
} from "$/modules/settings/states/preview";
import { compareModeAtom } from "$/modules/ttml-comparison/states";
import { lyricLinesAtom } from "$/states/main";
import type { TTMLLyric } from "$/types/ttml";
import { lazy } from "$/utils/lazy.ts";
import { PreviewContext } from "./preview-context";
import { jumpToFirstUntimedLineAtom } from "./states";

const AMLLWrapper = lazy(() => import("$/components/AMLLWrapper"));
const TimingOverview = lazy(() => import("$/components/TimingOverview"));
const SpicyLyrics = lazy(() => import("$/components/SpicyLyrics"));
const TTMLComparison = lazy(
	() => import("$/modules/ttml-comparison/TTMLComparison"),
);

export const PreviewModeSwitcher = () => {
	const [compareMode, setCompareMode] = useAtom(compareModeAtom);
	const { t } = useTranslation();

	return (
		<Flex
			direction="column"
			height="100%"
			width="100%"
			style={{ minHeight: 0 }}
		>
			<Flex justify="end" p="2" pb="0" flexShrink="0">
				<Button
					size="1"
					variant={compareMode ? "solid" : "soft"}
					onClick={() => setCompareMode((value) => !value)}
				>
					{t(
						compareMode ? "ttmlComparison.close" : "ttmlComparison.open",
						compareMode ? "Close comparison" : "Compare TTML",
					)}
				</Button>
			</Flex>
			{compareMode ? <TTMLComparison /> : <PreviewRenderer />}
		</Flex>
	);
};

export function PreviewRenderer({
	document,
	timeMs,
	isPlaying,
	seek,
	isComparison = false,
}: {
	document?: TTMLLyric;
	timeMs?: number;
	isPlaying?: boolean;
	seek?: (timeMs: number) => void;
	isComparison?: boolean;
}) {
	const previewModeType = useAtomValue(previewModeTypeAtom);
	const editorLyrics = useAtomValue(lyricLinesAtom);
	const editorTime = useAtomValue(currentTimeAtom);
	const editorIsPlaying = useAtomValue(audioPlayingAtom);
	const setCurrentTime = useSetAtom(currentTimeAtom);
	const lyrics = document ?? editorLyrics;
	const untimedLines = useMemo(
		() => lyrics.lyricLines.filter(hasNoTiming),
		[lyrics.lyricLines],
	);
	const jumpToUntimed = useSetAtom(jumpToFirstUntimedLineAtom);
	const { t } = useTranslation();
	const defaultSeek = useCallback(
		(nextTime: number) => {
			setCurrentTime(nextTime);
			audioEngine.seekMusic(nextTime / 1000);
		},
		[setCurrentTime],
	);
	const context = useMemo(
		() => ({
			lyric: lyrics,
			timeMs: timeMs ?? editorTime,
			isPlaying: isPlaying ?? editorIsPlaying,
			isComparison,
			seek: seek ?? defaultSeek,
		}),
		[
			lyrics,
			timeMs,
			editorTime,
			isPlaying,
			editorIsPlaying,
			isComparison,
			seek,
			defaultSeek,
		],
	);

	return (
		<PreviewContext.Provider value={context}>
			<Flex
				direction="column"
				height="100%"
				width="100%"
				style={{ minHeight: 0 }}
			>
				<Flex
					flexGrow="1"
					direction="column"
					style={{ minHeight: 0, position: "relative" }}
				>
					{/* The Spicy preview reserves an empty top region for banners. */}
					<Flex
						direction="column"
						flexShrink="0"
						style={
							previewModeType === PreviewModeType.Spicy
								? {
										position: "absolute",
										top: 0,
										left: 0,
										right: 0,
										zIndex: 1,
									}
								: undefined
						}
					>
						{!isComparison && untimedLines.length > 0 && (
							<Flex
								align="center"
								justify="between"
								gap="2"
								p="2"
								wrap="wrap"
								flexShrink="0"
								style={{
									background:
										"linear-gradient(var(--gray-a3), var(--gray-a3)), var(--color-panel-solid)",
								}}
							>
								<Text size="2" role="status">
									{t(
										"preview.untimedLines",
										"{count} lines have no timing yet",
										{
											count: untimedLines.length,
										},
									)}
								</Text>
								<Button size="1" variant="soft" onClick={jumpToUntimed}>
									{t("preview.jumpToUntimed", "Time the first untimed line")}
								</Button>
							</Flex>
						)}
						{!isComparison && <PreviewProblemsBanner />}
					</Flex>
					<Suspense fallback={<SuspensePlaceHolder />}>
						{previewModeType === PreviewModeType.Standard && (
							<AMLLWrapper variant="standard" />
						)}
						{previewModeType === PreviewModeType.Toxi && (
							<AMLLWrapper variant="toxi" />
						)}
						{previewModeType === PreviewModeType.Spicy && <SpicyLyrics />}
						{previewModeType === PreviewModeType.Timing && <TimingOverview />}
					</Suspense>
				</Flex>
			</Flex>
		</PreviewContext.Provider>
	);
}

export default PreviewModeSwitcher;
