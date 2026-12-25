import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { SessionRow } from "@/components/sessions/session-row";
import { Button } from "@/components/ui/button";
import type { HomeLayout } from "@/lib/home";
import { openStopAllDialog, type GameSession } from "@/lib/instances";

/** Фокус пропал вместе с кнопкой: свою кнопку браузер молча меняет на `body`. */
const focusLost = () => document.activeElement === document.body;

/** «Сейчас в игре» на месте миров, когда игр две и больше. */
export function HomeSessions({ sessions, layout }: { sessions: GameSession[]; layout: HomeLayout }) {
	const { t } = useTranslation();
	const listRef = useRef<HTMLDivElement>(null);
	/** Номер строки, где был фокус; −1 — «Остановить все». */
	const focused = useRef<number | null>(null);
	const keys = sessions.map(({ instance, copy }) => `${instance.id}:${copy.key}`);
	const joined = keys.join("|");

	useLayoutEffect(() => {
		if (focused.current === null || !focusLost()) return;
		const rows = listRef.current?.children;
		const row = rows?.[Math.min(focused.current, rows.length - 1)];
		row?.querySelector<HTMLElement>("button:last-of-type")?.focus();
	}, [joined]);

	useLayoutEffect(
		() => () => {
			if (focused.current === null) return;
			requestAnimationFrame(() => {
				if (focusLost()) document.querySelector<HTMLElement>("[data-home-play] button")?.focus();
			});
		},
		[],
	);

	return (
		<div
			className="min-w-0 flex-1"
			onFocus={(event) => {
				const row = (event.target as HTMLElement).closest("[data-session-row]");
				focused.current = row ? [...(listRef.current?.children ?? [])].indexOf(row) : -1;
			}}
			onBlur={(event) => {
				// Без нового фокуса строка могла просто исчезнуть.
				if (event.relatedTarget) focused.current = null;
			}}
		>
			<div className="flex h-[18px] items-center justify-between gap-4">
				<h3 className="truncate text-[13px]/[18px] text-muted-foreground">
					{`${t("sessions.title")} · ${t("sessions.count", { count: sessions.length })}`}
				</h3>
				<Button
					variant="more"
					size="sm"
					className="-mr-1 h-6 shrink-0 text-[13px] font-normal text-muted-foreground hover:text-foreground"
					onClick={(e) => openStopAllDialog(e.currentTarget)}
				>
					{t("sessions.stopAll")}
				</Button>
			</div>
			<div
				ref={listRef}
				className="mt-2.5 -mr-2 overflow-y-auto pr-2"
				style={{ maxHeight: layout.sideRow * 4 }}
			>
				{sessions.map(({ instance, copy }, index) => (
					<SessionRow
						key={keys[index]}
						instance={instance}
						copy={copy}
						size="md"
						style={{ height: Math.min(56, layout.sideRow) }}
					/>
				))}
			</div>
		</div>
	);
}
