import { TriangleAlert } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { formatGbNumber, formatMemory } from "@/lib/format";

const STEP_MB = 512;
const MIN_MB = 1024;
/** Ядро не смогло узнать объём ОЗУ — шкала до 16 ГБ. */
const FALLBACK_TOTAL_MB = 17 * 1024;

function memoryRange(totalMb: number) {
	const total = totalMb > 0 ? totalMb : FALLBACK_TOTAL_MB;
	const max = Math.max(MIN_MB * 2, Math.floor((total - 1024) / STEP_MB) * STEP_MB);
	return { min: MIN_MB, max };
}

function clamp(mb: number, min: number, max: number) {
	return Math.min(max, Math.max(min, Math.round(mb / STEP_MB) * STEP_MB));
}

type MemoryFieldProps = {
	valueMb: number;
	/** Показываем выбранное, пока идёт запись; не удалась — снова сохранённое. */
	onCommit: (mb: number) => Promise<unknown> | void;
	/** `null` — ещё неизвестен, 0 — ядро не смогло определить. */
	totalMb: number | null;
	labelledBy: string;
	disabled?: boolean;
	/** Ползунок на всё место, а не 200 px, и предупреждение под ним. */
	fluid?: boolean;
};

export function MemoryField({
	valueMb,
	onCommit,
	totalMb,
	labelledBy,
	disabled,
	fluid = false,
}: MemoryFieldProps) {
	const { t } = useTranslation();
	const [draft, setDraft] = useState<number | null>(null);
	const [text, setText] = useState<string | null>(null);
	/** Последнее отправленное, пока ядро не ответило. */
	const pending = useRef<{ mb: number } | null>(null);

	const track = fluid ? "min-w-0 flex-1" : "w-[200px]";

	if (totalMb === null)
		return (
			<div className="flex items-center gap-3">
				<div className={track}>
					<Skeleton className="h-1.5 w-full" />
				</div>
				<Input disabled className="h-9 w-20" aria-label={t("settings.game.memory.inputLabel")} />
			</div>
		);

	const { min, max } = memoryRange(totalMb);
	const current = clamp(draft ?? valueMb, min, max);
	const tooMuch = totalMb > 0 && current > totalMb * 0.75;

	const commit = (mb: number) => {
		if (mb === (pending.current?.mb ?? valueMb)) return;
		const request = { mb };
		pending.current = request;
		setDraft(mb);
		void Promise.resolve(onCommit(mb)).finally(() => {
			if (pending.current !== request) return;
			pending.current = null;
			setDraft(null);
		});
	};

	const commitText = () => {
		if (text === null) return;
		const parsed = Number.parseFloat(text.replace(",", ".").trim());
		setText(null);
		if (!Number.isFinite(parsed)) return;
		commit(clamp(parsed * 1024, min, max));
	};

	const slider = (
		<Slider
			min={min}
			max={max}
			step={STEP_MB}
			value={[current]}
			disabled={disabled}
			thumbProps={{
				"aria-labelledby": labelledBy,
				"aria-valuetext": formatMemory(current),
			}}
			onValueChange={([mb]) => setDraft(mb === valueMb && !pending.current ? null : mb)}
			onValueCommit={([mb]) => commit(mb)}
			onKeyDown={(e) => {
				if (e.key !== "PageUp" && e.key !== "PageDown") return;
				e.preventDefault();
				commit(clamp(current + (e.key === "PageUp" ? 2048 : -2048), min, max));
			}}
		/>
	);

	const input = (
		<Input
			inputMode="decimal"
			value={text ?? formatGbNumber(current)}
			disabled={disabled}
			aria-label={t("settings.game.memory.inputLabel")}
			className="h-9 w-20"
			inputClassName="pr-1 tabular-nums"
			end={
				<span className="pointer-events-none pr-3 text-sm text-muted-foreground">
					{t("settings.game.memory.unit")}
				</span>
			}
			onChange={(e) => setText(e.target.value)}
			onBlur={commitText}
			onKeyDown={(e) => {
				if (e.key === "Enter") {
					e.preventDefault();
					commitText();
				} else if (e.key === "Escape" && text !== null) {
					e.preventDefault();
					setText(null);
				}
			}}
		/>
	);

	return (
		<div>
			<div className="flex items-center gap-3">
				<div className={track}>{slider}</div>
				{input}
			</div>
			{fluid && tooMuch && (
				<p className="mt-1.5 flex items-start gap-1.5 text-[13px]/[18px] text-warning">
					<TriangleAlert className="mt-px shrink-0" />
					{t("settings.game.memory.tooMuch")}
				</p>
			)}
		</div>
	);
}
