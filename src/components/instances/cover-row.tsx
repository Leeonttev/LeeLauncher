import { Crosshair, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "@/lib/toast";
import { CoverRadioGroup } from "@/components/instances/cover-picker";
import { CoverStatus, CoverSummary } from "@/components/instances/cover-field";
import { FieldLabel, Note } from "@/components/dialog-parts";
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
import { coverArt, coverOf, customArt, isCover, type CoverArt } from "@/lib/covers";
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

/** Содержимое окна «Картинка сборки»: всё сохраняется сразу. */
export function CoverRow({ instance }: { instance: Instance }) {
	const { t } = useTranslation();
	const labelId = useId();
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

	const alive = useRef(false);
	useEffect(() => {
		alive.current = true;
		return () => {
			alive.current = false;
		};
	}, []);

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
			if (picture && alive.current) edit(newFrame(picture), returnFocus);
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

	const packArt = instance.modpackCover
		? customArt({ ...instance.modpackCover, view: "icon" }, scene)
		: null;
	const ownArt = custom && !missing ? customArt(custom, scene) : null;
	// Крупная картинка меняется сразу, не дожидаясь сохранения.
	const art: CoverArt =
		draft === saved
			? coverArt(instance)
			: isCover(draft)
				? { kind: "scene", scene: draft }
				: ((draft === "custom" ? ownArt : packArt) ?? coverArt(instance));

	return (
		<div className="flex flex-col gap-5">
			<CoverSummary
				art={art}
				title={isCover(draft) ? t(`covers.${draft}`) : t(`covers.${draft}.name`)}
				actions={
					custom &&
					(missing ? (
						<Button
							type="button"
							variant="secondary"
							size="sm"
							aria-disabled={reading || undefined}
							onClick={() => void pick(tile)}
						>
							{reading && <LoaderCircle className="animate-spin" />}
							{t("instance.settings.cover.pickAgain")}
						</Button>
					) : (
						<>
							<Button
								type="button"
								variant="secondary"
								size="sm"
								onClick={(event) => edit(frameOfCustom(custom), event.currentTarget)}
							>
								<Crosshair />
								{t("instance.settings.cover.adjust")}
							</Button>
							<Button type="button" variant="ghost" size="sm" onClick={() => void remove()}>
								{t("instance.settings.cover.remove")}
							</Button>
						</>
					))
				}
			>
				{missing ? (
					<Note tone="warning" className="mt-0.5">
						{t("instance.settings.cover.missing")}
					</Note>
				) : (
					custom &&
					draft === "custom" && (
						<p
							title={custom.fileName}
							className="truncate text-[13px]/[18px] text-muted-foreground"
						>
							{t("instance.settings.cover.file", {
								name: custom.fileName,
								width: custom.width,
								height: custom.height,
							})}
						</p>
					)
				)}
			</CoverSummary>
			<div>
				<FieldLabel id={labelId}>{t("covers.ready")}</FieldLabel>
				<CoverRadioGroup
					value={draft}
					labelledBy={labelId}
					onChange={change}
					modpackArt={packArt}
					customArt={ownArt}
					customBusy={reading}
					customRef={customRef}
					onPickCustom={() => void pick(tile)}
					onEditCustom={() => {
						if (custom && !missing) edit(frameOfCustom(custom), tile);
					}}
				/>
				<CoverStatus studio={{ reading, error }} className="mt-2" />
			</div>
		</div>
	);
}
