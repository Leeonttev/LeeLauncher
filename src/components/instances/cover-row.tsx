import { CircleAlert, Crosshair, FolderOpen, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { CoverRadioGroup } from "@/components/instances/cover-picker";
import { CoverStatus } from "@/components/instances/cover-studio";
import { Button } from "@/components/ui/button";
import { instancesApi, type Instance, type InstancePatch } from "@/lib/api";
import {
	frameOfCustom,
	newFrame,
	openCoverEditor,
	prepareCover,
	saveCustomCover,
	type CoverFrame,
	type CoverValue,
	type FocusTarget,
} from "@/lib/cover-editor";
import { coverOf, customArt, isCover } from "@/lib/covers";
import { errorText, toAppError, type AppError } from "@/lib/errors";
import { getInstances, updateInstance, upsertInstance } from "@/lib/instances";

/** Стрелками можно пройти несколько вариантов, сохранится последний. */
const COVER_SAVE_DELAY = 300;

function savedValue(instance: Instance): CoverValue {
	if (instance.coverMode === "custom" && instance.customCover && !instance.customCover.missing)
		return "custom";
	if (instance.coverMode === "modpack" && instance.modpackCover) return "modpack";
	return coverOf(instance);
}

function patchOf(instance: Instance, value: CoverValue): InstancePatch | null {
	if (isCover(value)) return { cover: value };
	if (value === "modpack") return { coverChoice: { mode: "modpack" } };
	const custom = instance.customCover;
	if (!custom || custom.missing) return null;
	return {
		coverChoice:
			custom.view === "icon"
				? { mode: "custom", view: "icon" }
				: { mode: "custom", view: "image", focus: custom.focus, zoom: custom.zoom },
	};
}

function saveValue(id: string, value: CoverValue) {
	const instance = getInstances().instances.find((i) => i.id === id);
	if (!instance || savedValue(instance) === value) return Promise.resolve(true);
	const patch = patchOf(instance, value);
	if (!patch) return Promise.resolve(false);
	return updateInstance(id, patch).then(Boolean);
}

export function CoverRow({ instance, labelledBy }: { instance: Instance; labelledBy: string }) {
	const { t } = useTranslation();
	const saved = savedValue(instance);
	const [draft, setDraft] = useState(saved);
	const [lastSaved, setLastSaved] = useState(saved);
	const [reading, setReading] = useState(false);
	const [error, setError] = useState<AppError | null>(null);
	const pending = useRef<{ timer: number; value: CoverValue } | null>(null);
	const customRef = useRef<HTMLButtonElement>(null);
	const id = instance.id;
	const scene = coverOf(instance);
	const custom = instance.customCover ?? null;
	const missing = Boolean(custom?.missing);

	if (saved !== lastSaved) {
		setLastSaved(saved);
		setDraft(saved);
	}

	// Уходя со страницы, не теряем выбор, который ещё ждёт сохранения.
	useEffect(
		() => () => {
			const job = pending.current;
			if (!job) return;
			clearTimeout(job.timer);
			pending.current = null;
			void saveValue(id, job.value);
		},
		[id],
	);

	const dropPending = () => {
		if (!pending.current) return;
		clearTimeout(pending.current.timer);
		pending.current = null;
	};

	const change = (value: CoverValue) => {
		setError(null);
		setDraft(value);
		dropPending();
		const timer = window.setTimeout(() => {
			pending.current = null;
			void saveValue(id, value).then((ok) => {
				if (!ok) {
					const current = getInstances().instances.find((i) => i.id === id);
					setDraft(current ? savedValue(current) : value);
				}
			});
		}, COVER_SAVE_DELAY);
		pending.current = { timer, value };
	};

	const tile = () => customRef.current;

	const edit = (frame: CoverFrame, returnFocus: FocusTarget) =>
		openCoverEditor({
			frame,
			returnFocus,
			onDone: (next) => {
				dropPending();
				return saveCustomCover(id, next);
			},
		});

	const pick = async (returnFocus: FocusTarget) => {
		if (reading) return;
		setReading(true);
		setError(null);
		try {
			const picture = await prepareCover();
			if (picture) edit(newFrame(picture), returnFocus);
		} catch (err) {
			setError(toAppError(err));
		} finally {
			setReading(false);
		}
	};

	const remove = async () => {
		dropPending();
		try {
			upsertInstance(await instancesApi.update(id, { customCover: null }));
			toast.success(t("toasts.coverRemoved"));
			requestAnimationFrame(() => customRef.current?.focus());
		} catch (err) {
			toast.error(errorText(toAppError(err)));
		}
	};

	return (
		<div>
			<CoverRadioGroup
				value={draft}
				labelledBy={labelledBy}
				layout="row"
				onChange={change}
				modpackArt={
					instance.modpackCover
						? customArt({ ...instance.modpackCover, view: "icon" }, scene)
						: null
				}
				customArt={custom && !missing ? customArt(custom, scene) : null}
				customBusy={reading}
				customRef={customRef}
				onPickCustom={() => void pick(tile)}
				onEditCustom={() => {
					if (custom && !missing) edit(frameOfCustom(custom), tile);
				}}
			/>
			{custom && !missing && (
				<div className="mt-4 flex min-w-0 items-center gap-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={(event) => edit(frameOfCustom(custom), event.currentTarget)}
					>
						<Crosshair />
						{t("instance.settings.cover.adjust")}
					</Button>
					<Button
						type="button"
						variant="outline"
						size="sm"
						aria-disabled={reading || undefined}
						onClick={(event) => void pick(event.currentTarget)}
					>
						<FolderOpen />
						{t("instance.settings.cover.replace")}
					</Button>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						className="text-muted-foreground"
						onClick={() => void remove()}
					>
						<Trash2 />
						{t("instance.settings.cover.remove")}
					</Button>
					<span
						title={custom.fileName}
						className="ml-2 min-w-0 truncate text-[13px]/[18px] text-muted-foreground"
					>
						{t("instance.settings.cover.file", {
							name: custom.fileName,
							width: custom.width,
							height: custom.height,
						})}
					</span>
				</div>
			)}
			{missing && (
				<div className="mt-3 flex min-w-0 items-center gap-2 text-[13px]/[18px]">
					<CircleAlert className="shrink-0 text-warning" />
					<span className="min-w-0 truncate">
						{t("instance.settings.cover.missing", { scene: t(`covers.${scene}`) })}
					</span>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						aria-disabled={reading || undefined}
						onClick={(event) => void pick(event.currentTarget)}
					>
						{t("instance.settings.cover.pickAgain")}
					</Button>
				</div>
			)}
			<CoverStatus studio={{ reading, error }} />
		</div>
	);
}
