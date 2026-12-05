import { createContext, useContext } from "react";
import type { TTMLLyric } from "$/types/ttml";

export interface PreviewContextValue {
	lyric: TTMLLyric;
	timeMs: number;
	isPlaying: boolean;
	isComparison: boolean;
	seek: (timeMs: number) => void;
}

export const PreviewContext = createContext<PreviewContextValue | null>(null);

export function usePreviewContext() {
	const context = useContext(PreviewContext);
	if (!context) {
		throw new Error("Preview renderer requires a preview context");
	}
	return context;
}
