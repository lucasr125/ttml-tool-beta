import { type RefObject, useEffect, useRef } from "react";
import { playbackClock } from ".";
import {
	createPreviewScroll,
	type PreviewScrollTarget,
} from "./preview-scroll";

export function usePreviewScroll(
	viewport: RefObject<HTMLElement | null>,
	getTarget: (timeMs: number) => PreviewScrollTarget | undefined,
	{
		enabled = true,
		anchor = 0.5,
		offset = 0,
		pauseMs = 750,
		timeMs,
	}: {
		enabled?: boolean;
		anchor?: number;
		offset?: number;
		pauseMs?: number;
		timeMs?: number;
	} = {},
) {
	const scrollRef = useRef<ReturnType<typeof createPreviewScroll> | null>(null);
	const timeRef = useRef(timeMs);
	timeRef.current = timeMs;
	const hasManualTime = timeMs !== undefined;

	useEffect(() => {
		if (!enabled || !viewport.current) return;
		const scroll = createPreviewScroll(viewport.current, {
			getTarget: () =>
				getTarget(timeRef.current ?? playbackClock.getSnapshot() * 1000),
			anchor,
			offset,
			pauseMs,
		});
		scrollRef.current = scroll;
		const unsubscribe = !hasManualTime
			? playbackClock.subscribe((_seconds, _now, seeked) => {
					scroll.follow(seeked);
				})
			: undefined;
		scroll.follow(true);
		return () => {
			unsubscribe?.();
			scrollRef.current = null;
			scroll.dispose();
		};
	}, [viewport, getTarget, enabled, anchor, offset, pauseMs, hasManualTime]);

	useEffect(() => {
		if (timeMs !== undefined) scrollRef.current?.follow(false);
	}, [timeMs]);
}
