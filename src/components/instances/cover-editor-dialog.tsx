import { FolderOpen, Info, LoaderCircle, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import {
	useEffect,
	useId,
	useRef,
	useState,
	type KeyboardEvent,
	type PointerEvent as ReactPointerEvent,
	type ReactNode,
	type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { CancelButton, FieldLabel, MainButton, Note, QuietButton } from "@/components/dialog-parts";
import { SplitContent, SplitMain, SplitSide } from "@/components/dialog-split";
import { CoverImage, SquareCover } from "@/components/instances/instance-cover";
import { segmentGroup, segmentItem, segmentThumb } from "@/components/segment";
import { SlidingMarker } from "@/components/sliding-marker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { assetUrl, type CoverFocus, type CoverView } from "@/lib/api";
import {
	CENTER,
	closeCoverEditor,
	focusTarget,
	frameArt,
	newFrame,
	prepareCover,
	useCoverEditor,
	type CoverEditorRequest,
	type CoverFrame,
} from "@/lib/cover-editor";
import { visibleFrame } from "@/lib/covers";
import { errorText, toAppError, type AppError } from "@/lib/errors";
import { formatPercent } from "@/lib/format";
import { noModifiers } from "@/lib/platform";
import { cn } from "@/lib/utils";

const STAGE = { width: 448, height: 296 };
const ZOOM_MIN = 1;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.25;
const GRID_RATIO = 3 / 2;

function clamp(value: number, min: number, max: number) {
	return Math.min(max, Math.max(min, value));
}

function roundZoom(value: number) {
	return clamp(Math.round(value / 0.05) * 0.05, ZOOM_MIN, ZOOM_MAX);
}

function roundFocus(focus: CoverFocus): CoverFocus {
	return {
		x: Math.round(clamp(focus.x, 0, 1) * 1000) / 1000,
		y: Math.round(clamp(focus.y, 0, 1) * 1000) / 1000,
	};
}

/** Одно на приложение: открывается из «Студии», настроек сборки и перетаскивания. */
export function CoverEditorDialog() {
	const { open, session, request } = useCoverEditor();
	const [busySession, setBusySession] = useState<number | null>(null);
	const busy = busySession === session;
	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next && !busy) closeCoverEditor();
			}}
		>
			<SplitContent
				// Точки ещё нет, пока грузится картинка: фокус на окне, на точку его переносит само окно.
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					(event.currentTarget as HTMLElement).focus();
				}}
				onCloseAutoFocus={(event) => {
					const target = focusTarget(request?.returnFocus);
					if (!target?.isConnected) return;
					event.preventDefault();
					target.focus();
				}}
			>
				{request && (
					<EditorBody
						key={session}
						request={request}
						onBusyChange={(value) => setBusySession(value ? session : null)}
					/>
				)}
			</SplitContent>
		</Dialog>
	);
}

function EditorBody({
	request,
	onBusyChange,
}: {
	request: CoverEditorRequest;
	onBusyChange: (busy: boolean) => void;
}) {
	const { t } = useTranslation();
	const ids = useId();
	const [frame, setFrame] = useState<CoverFrame>(request.frame);
	const [reading, setReading] = useState(false);
	const [fileError, setFileError] = useState<AppError | null>(null);
	const [saving, setSaving] = useState(false);
	const [saveError, setSaveError] = useState<AppError | null>(null);
	const { picture, view, focus, zoom } = frame;
	const icon = view === "icon";
	const stageSrc = icon ? picture.iconPath : picture.imagePath;
	const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
	const loading = Boolean(stageSrc) && loadedSrc !== stageSrc;
	const showSkeleton = useDelayedFlag(loading, 150);
	const descriptionId = `${ids}-description`;
	const pointRef = useRef<HTMLButtonElement>(null);
	const doneRef = useRef<HTMLButtonElement>(null);

	const setFocus = (next: CoverFocus) => setFrame((f) => ({ ...f, focus: roundFocus(next) }));
	const setZoom = (next: number) => setFrame((f) => ({ ...f, zoom: roundZoom(next) }));
	const setView = (next: CoverView) => setFrame((f) => ({ ...f, view: next }));

	const done = async () => {
		if (saving || reading || loading) return;
		setSaveError(null);
		const result = request.onDone(frame);
		if (!(result instanceof Promise)) {
			closeCoverEditor();
			return;
		}
		setSaving(true);
		onBusyChange(true);
		try {
			await result;
			onBusyChange(false);
			closeCoverEditor();
		} catch (err) {
			setSaveError(toAppError(err));
			setSaving(false);
			onBusyChange(false);
			doneRef.current?.focus();
		}
	};

	const otherFile = async () => {
		if (reading || saving) return;
		setReading(true);
		setFileError(null);
		try {
			const next = await prepareCover();
			if (next) setFrame(newFrame(next));
		} catch (err) {
			setFileError(toAppError(err));
		} finally {
			setReading(false);
		}
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const target = event.target as HTMLElement;
		if (event.key === "Enter" && noModifiers(event) && !target.closest("[data-no-enter]")) {
			event.preventDefault();
			void done();
			return;
		}
		if (icon || !noModifiers(event)) return;
		if (event.code === "Equal" || event.code === "NumpadAdd") {
			event.preventDefault();
			setZoom(zoom + ZOOM_STEP);
		} else if (event.code === "Minus" || event.code === "NumpadSubtract") {
			event.preventDefault();
			setZoom(zoom - ZOOM_STEP);
		}
	};

	// Первый раз, когда картинка загрузилась: фокус на точку (у значка — на выбранный вид), если человек сам его не переставил.
	const bodyRef = useRef<HTMLDivElement>(null);
	const autoFocus = useRef(true);
	useEffect(() => {
		if (loading || !autoFocus.current) return;
		autoFocus.current = false;
		const active = document.activeElement;
		const dialog = bodyRef.current?.closest<HTMLElement>("[role=dialog]");
		if (active && active !== dialog && active !== document.body) return;
		const target =
			pointRef.current ??
			bodyRef.current?.querySelector<HTMLElement>("[role=radio][aria-checked=true]") ??
			doneRef.current;
		target?.focus();
	}, [loading]);

	const square = picture.square && picture.canIcon;
	const changed = focus.x !== CENTER.x || focus.y !== CENTER.y || zoom !== 1;
	const art = frameArt(frame, "meadow");

	const reasonText = fileError && errorText(fileError);
	return (
		<div ref={bodyRef} className="contents" onKeyDown={onKeyDown}>
			<SplitSide inert={saving || undefined} className={cn("w-[496px] p-6", saving && "opacity-45")}>
				<div className="flex min-h-6 items-center justify-between gap-3">
					<DialogTitle>{t("coverEditor.title")}</DialogTitle>
					{square && (
						<ViewSegments
							view={view}
							canImage={picture.canImage}
							onChange={setView}
							className="-my-1"
						/>
					)}
				</div>
				<DialogDescription id={descriptionId} className="mt-1 text-[13px]/[18px]">
					{icon ? t("coverEditor.iconDescription") : t("coverEditor.description")}
				</DialogDescription>

				<div className="relative mt-4 h-[296px] w-[448px] shrink-0 overflow-clip rounded-lg bg-control select-none">
					{stageSrc && (
						<img
							key={stageSrc}
							src={assetUrl(stageSrc)}
							alt=""
							draggable={false}
							onLoad={() => setLoadedSrc(stageSrc)}
							onError={() => setLoadedSrc(stageSrc)}
							className={cn(
								"pointer-events-none absolute object-contain select-none",
								icon ? "inset-5 h-64 w-[408px]" : "inset-0 size-full",
								loading && "invisible",
							)}
						/>
					)}
					{showSkeleton && loading && <Skeleton className="absolute inset-0 rounded-none" />}
					{!icon && !loading && (
						<FocusStage
							picture={picture}
							focus={focus}
							zoom={zoom}
							pointRef={pointRef}
							describedBy={descriptionId}
							onFocusChange={setFocus}
							onZoomChange={setZoom}
						/>
					)}
					{reading && (
						<span
							role="status"
							aria-label={t("covers.custom.reading")}
							className="absolute inset-0 flex items-center justify-center bg-cover-scrim/50 text-on-cover"
						>
							<LoaderCircle className="size-6 animate-spin" />
						</span>
					)}
				</div>

				<div
					inert={icon || undefined}
					className={cn("mt-4 flex shrink-0 items-center gap-2", icon && "opacity-45")}
				>
					<ZoomButton
						label={t("coverEditor.zoomOut")}
						onClick={() => setZoom(zoom - ZOOM_STEP)}
						disabled={zoom <= ZOOM_MIN}
					>
						<ZoomOut />
					</ZoomButton>
					<Slider
						min={100}
						max={300}
						step={5}
						value={[Math.round(zoom * 100)]}
						onValueChange={([next]) => setZoom(next / 100)}
						thumbProps={{ "aria-label": t("coverEditor.zoom") }}
						className="flex-1"
					/>
					<ZoomButton
						label={t("coverEditor.zoomIn")}
						onClick={() => setZoom(zoom + ZOOM_STEP)}
						disabled={zoom >= ZOOM_MAX}
					>
						<ZoomIn />
					</ZoomButton>
					<span className="w-11 shrink-0 text-right text-[13px]/[18px] text-muted-foreground tabular-nums">
						{formatPercent(zoom * 100)}
					</span>
				</div>

				<div className="mt-2 -mb-1 flex shrink-0 items-center justify-between">
					<QuietButton
						data-no-enter
						aria-disabled={reading || undefined}
						className="-ml-2"
						onClick={() => void otherFile()}
					>
						<FolderOpen />
						{t("coverEditor.otherFile")}
					</QuietButton>
					<QuietButton
						data-no-enter
						aria-disabled={icon || !changed || undefined}
						className="-mr-2 aria-disabled:opacity-45"
						onClick={() => {
							if (icon || !changed) return;
							setFrame((f) => ({ ...f, focus: CENTER, zoom: 1 }));
							pointRef.current?.focus();
						}}
					>
						<RotateCcw />
						{t("coverEditor.reset")}
					</QuietButton>
				</div>
			</SplitSide>

			<SplitMain busy={saving}>
				<FieldLabel>{t("coverEditor.preview")}</FieldLabel>
				<Preview label={t("coverEditor.frame.home")}>
					{loading ? (
						<Skeleton className="size-40 rounded-xl" />
					) : (
						<SquareCover art={art} size={160} className="rounded-xl" />
					)}
				</Preview>
				<div className="mt-4 flex items-end gap-4">
					<Preview label={t("coverEditor.frame.grid")}>
						{loading ? (
							<Skeleton className="h-20 w-30" />
						) : (
							<CoverImage art={art} icon={56} className="h-20 w-30 rounded-lg" />
						)}
					</Preview>
					<Preview label={t("coverEditor.frame.list")}>
						{loading ? (
							<Skeleton className="size-10" />
						) : (
							<SquareCover art={art} size={40} scale={2} className="rounded-md" />
						)}
					</Preview>
				</div>

				<div className="mt-auto flex flex-col gap-1.5 pt-3">
					{saveError ? (
						<Note tone="destructive" role="alert">
							{errorText(saveError)}
						</Note>
					) : (
						reasonText && (
							<Note tone="destructive" role="alert">
								{t("coverEditor.keptOld", { reason: reasonText })}
							</Note>
						)
					)}
					{picture.lowRes && !icon && !fileError && (
						<Note tone="warning">
							{t("coverEditor.lowRes", { width: picture.width, height: picture.height })}
						</Note>
					)}
					{picture.animated && !fileError && <Note icon={Info}>{t("coverEditor.animated")}</Note>}
				</div>
				<DialogFooter className="pt-3">
					<CancelButton data-no-enter blocked={saving} onClick={closeCoverEditor}>
						{t("common.cancel")}
					</CancelButton>
					<MainButton
						ref={doneRef}
						data-no-enter
						busy={saving}
						blocked={reading || loading}
						onClick={() => void done()}
					>
						{t("coverEditor.done")}
					</MainButton>
				</DialogFooter>
			</SplitMain>
		</div>
	);
}

function Preview({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="flex flex-col gap-1">
			{children}
			<span className="text-xs/4 text-muted-foreground">{label}</span>
		</div>
	);
}

function ZoomButton({
	label,
	onClick,
	disabled,
	children,
}: {
	label: string;
	onClick: () => void;
	disabled: boolean;
	children: ReactNode;
}) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					type="button"
					variant="ghost"
					size="icon-xs"
					data-no-enter
					aria-label={label}
					aria-disabled={disabled || undefined}
					onClick={() => {
						if (!disabled) onClick();
					}}
				>
					{children}
				</Button>
			</TooltipTrigger>
			<TooltipContent>{label}</TooltipContent>
		</Tooltip>
	);
}

function ViewSegments({
	view,
	canImage,
	onChange,
	className,
}: {
	view: CoverView;
	canImage: boolean;
	onChange: (view: CoverView) => void;
	className?: string;
}) {
	const { t } = useTranslation();
	const group = useId();
	const item = (value: CoverView, label: string, disabled: boolean) => (
		<RadioGroupPrimitive.Item
			value={value}
			aria-disabled={disabled || undefined}
			className={cn(segmentItem, "px-3")}
		>
			{view === value && <SlidingMarker group={group} value={view} className={segmentThumb} />}
			<span className="relative flex">{label}</span>
		</RadioGroupPrimitive.Item>
	);
	return (
		<RadioGroupPrimitive.Root
			aria-label={t("coverEditor.view.label")}
			value={view}
			onValueChange={(next) => {
				if (next === "icon" || (next === "image" && canImage)) onChange(next);
			}}
			orientation="horizontal"
			className={cn(segmentGroup, "w-fit", className)}
		>
			{item("icon", t("coverEditor.view.icon"), false)}
			{canImage ? (
				item("image", t("coverEditor.view.image"), false)
			) : (
				<Tooltip>
					<TooltipTrigger asChild>
						{item("image", t("coverEditor.view.image"), true)}
					</TooltipTrigger>
					<TooltipContent>{t("coverEditor.view.imageTooSmall")}</TooltipContent>
				</Tooltip>
			)}
		</RadioGroupPrimitive.Root>
	);
}

type Box = { left: number; top: number; width: number; height: number };

/** Доли картинки — в пиксели поля. */
function box(rect: { x: number; y: number; w: number; h: number }, image: Box): Box {
	return {
		left: image.left + rect.x * image.width,
		top: image.top + rect.y * image.height,
		width: rect.w * image.width,
		height: rect.h * image.height,
	};
}

/** Картинка вписана в сцену целиком; рамки — квадрат Главной и карточка сетки. */
function FocusStage({
	picture,
	focus,
	zoom,
	pointRef,
	describedBy,
	onFocusChange,
	onZoomChange,
}: {
	picture: { width: number; height: number };
	focus: CoverFocus;
	zoom: number;
	pointRef: RefObject<HTMLButtonElement | null>;
	describedBy: string;
	onFocusChange: (focus: CoverFocus) => void;
	onZoomChange: (zoom: number) => void;
}) {
	const { t } = useTranslation();
	const stageRef = useRef<HTMLDivElement>(null);
	const drag = useRef<{ id: number; x: number; y: number; focus: CoverFocus } | null>(null);
	const [dragging, setDragging] = useState(false);
	const [announce, setAnnounce] = useState("");
	const scale = Math.min(STAGE.width / picture.width, STAGE.height / picture.height);
	const image = {
		width: picture.width * scale,
		height: picture.height * scale,
		left: (STAGE.width - picture.width * scale) / 2,
		top: (STAGE.height - picture.height * scale) / 2,
	};

	const zoomRef = useRef(zoom);
	const zoomChange = useRef(onZoomChange);
	useEffect(() => {
		zoomRef.current = zoom;
		zoomChange.current = onZoomChange;
	});
	// Колесо — масштаб; слушатель не пассивный, чтобы окно не прокручивалось.
	useEffect(() => {
		const stage = stageRef.current;
		if (!stage) return;
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			zoomChange.current(zoomRef.current + (event.deltaY < 0 ? 0.1 : -0.1));
		};
		stage.addEventListener("wheel", onWheel, { passive: false });
		return () => stage.removeEventListener("wheel", onWheel);
	}, []);

	useEffect(() => {
		const timer = window.setTimeout(
			() =>
				setAnnounce(
					t("coverEditor.focusValue", {
						x: formatPercent(focus.x * 100),
						y: formatPercent(focus.y * 100),
					}),
				),
			300,
		);
		return () => clearTimeout(timer);
	}, [focus.x, focus.y, t]);

	const toFocus = (clientX: number, clientY: number): CoverFocus => {
		const rect = stageRef.current?.getBoundingClientRect();
		if (!rect) return focus;
		return {
			x: clamp((clientX - rect.left - image.left) / image.width, 0, 1),
			y: clamp((clientY - rect.top - image.top) / image.height, 0, 1),
		};
	};

	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		event.preventDefault();
		const onPoint = event.target === pointRef.current;
		const start = onPoint ? focus : toFocus(event.clientX, event.clientY);
		if (!onPoint) onFocusChange(start);
		drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, focus: start };
		event.currentTarget.setPointerCapture(event.pointerId);
		setDragging(true);
		pointRef.current?.focus({ preventScroll: true });
	};

	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const state = drag.current;
		if (!state || state.id !== event.pointerId) return;
		onFocusChange({
			x: clamp(state.focus.x + (event.clientX - state.x) / image.width, 0, 1),
			y: clamp(state.focus.y + (event.clientY - state.y) / image.height, 0, 1),
		});
	};

	const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (drag.current?.id !== event.pointerId) return;
		drag.current = null;
		setDragging(false);
	};

	const onPointKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
		const step = event.shiftKey ? 0.1 : 0.01;
		const moves: Record<string, [number, number]> = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step],
		};
		const move = moves[event.key];
		if (move) {
			event.preventDefault();
			onFocusChange({ x: focus.x + move[0], y: focus.y + move[1] });
		} else if (event.key === "Home") {
			event.preventDefault();
			onFocusChange(CENTER);
		}
	};

	return (
		<div
			ref={stageRef}
			className={cn("absolute inset-0", dragging ? "cursor-grabbing" : "cursor-crosshair")}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={endDrag}
			onPointerCancel={endDrag}
		>
			{/* Всё, что не попадёт в квадрат, темнее; за край картинки тень не выходит. */}
			<div
				aria-hidden
				className="pointer-events-none absolute overflow-clip"
				style={{ left: image.left, top: image.top, width: image.width, height: image.height }}
			>
				<div
					className="absolute rounded-sm shadow-[0_0_0_9999px_color-mix(in_srgb,var(--cover-scrim)_45%,transparent)]"
					style={box(visibleFrame(picture, 1, focus, zoom), { ...image, left: 0, top: 0 })}
				/>
			</div>
			<div
				aria-hidden
				className="pointer-events-none absolute rounded-sm border-2 border-dashed border-on-cover/80"
				style={box(visibleFrame(picture, GRID_RATIO, focus, zoom), image)}
			>
				<span className="absolute top-1 left-1 rounded-sm bg-cover-scrim/45 px-1.5 text-xs/4 text-on-cover">
					{t("coverEditor.frame.grid")}
				</span>
			</div>
			<div
				aria-hidden
				className="pointer-events-none absolute rounded-sm border-2 border-on-cover"
				style={box(visibleFrame(picture, 1, focus, zoom), image)}
			/>
			<button
				ref={pointRef}
				type="button"
				aria-label={t("coverEditor.focus")}
				aria-describedby={describedBy}
				onKeyDown={onPointKeyDown}
				className={cn(
					"absolute -mt-3.5 -ml-3.5 size-7 rounded-md border-2 border-on-cover bg-cover-scrim/20 outline-1 outline-cover-scrim/45",
					"after:absolute after:top-1/2 after:left-1/2 after:size-1.5 after:-translate-1/2 after:rounded-[2px] after:bg-on-cover",
					"focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
					dragging ? "cursor-grabbing" : "cursor-grab",
				)}
				style={{ left: image.left + focus.x * image.width, top: image.top + focus.y * image.height }}
			/>
			<span aria-live="polite" className="sr-only">
				{announce}
			</span>
		</div>
	);
}
