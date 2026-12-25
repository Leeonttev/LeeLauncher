import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { toast } from "@/lib/toast";
import {
	assetUrl,
	coverApi,
	instancesApi,
	type CoverChoice,
	type CoverDraft,
	type CoverFocus,
	type CoverView,
	type CustomCover,
	type Instance,
} from "@/lib/api";
import { customArt, type CoverArt, type InstanceCover } from "@/lib/covers";
import { errorText, toAppError, type AppError } from "@/lib/errors";
import { i18n } from "@/lib/i18n";
import { upsertInstance } from "@/lib/instances";

/** Картинка в окне «Своя картинка»: черновик ядра или уже поставленная (`token: null`). */
export type CoverPicture = {
	token: string | null;
	imagePath: string | null;
	smallPath: string | null;
	iconPath: string | null;
	blurPath: string | null;
	width: number;
	height: number;
	fileName: string;
	square: boolean;
	canImage: boolean;
	canIcon: boolean;
	lowRes: boolean;
	animated: boolean;
};

export type CoverFrame = { picture: CoverPicture; view: CoverView; focus: CoverFocus; zoom: number };

export const CENTER: CoverFocus = { x: 0.5, y: 0.5 };

export function pictureOfDraft(draft: CoverDraft): CoverPicture {
	return { ...draft, token: draft.token };
}

function isSquare(width: number, height: number) {
	return Math.max(width, height) / Math.max(1, Math.min(width, height)) <= 1.25;
}

/** У поставленной картинки ядро отдаёт пути только текущего вида; файлы другого вида — рядом, по `key`. */
export function pictureOfCustom(cover: CustomCover): CoverPicture {
	const cut = Math.max(cover.path.lastIndexOf("\\"), cover.path.lastIndexOf("/"));
	const dir = cut >= 0 ? cover.path.slice(0, cut + 1) : "";
	const file = (suffix: string) => `${dir}${cover.key}${suffix}`;
	const image = cover.view === "image";
	return {
		token: null,
		imagePath: cover.canImage ? (image ? cover.path : file(".jpg")) : null,
		smallPath: cover.canImage ? (image ? cover.smallPath : file("-s.jpg")) : null,
		iconPath: cover.canIcon ? (image ? file(".png") : cover.path) : null,
		blurPath: cover.canIcon ? (image ? file("-blur.jpg") : cover.blurPath) : null,
		width: cover.width,
		height: cover.height,
		fileName: cover.fileName,
		square: isSquare(cover.width, cover.height),
		canImage: cover.canImage,
		canIcon: cover.canIcon,
		lowRes: Math.min(cover.width, cover.height) < 720 || Math.max(cover.width, cover.height) < 1280,
		animated: false,
	};
}

/** Квадратная — значком, иначе картинкой. */
export function defaultView(picture: CoverPicture): CoverView {
	if (picture.canIcon && (picture.square || !picture.canImage)) return "icon";
	return "image";
}

export function newFrame(picture: CoverPicture): CoverFrame {
	return { picture, view: defaultView(picture), focus: CENTER, zoom: 1 };
}

export function frameOfCustom(cover: CustomCover): CoverFrame {
	return { picture: pictureOfCustom(cover), view: cover.view, focus: cover.focus, zoom: cover.zoom };
}

export function frameArt(frame: CoverFrame, scene: InstanceCover): CoverArt {
	const { picture } = frame;
	const icon = frame.view === "icon";
	const path = icon ? picture.iconPath : picture.imagePath;
	if (!path) return { kind: "scene", scene };
	return customArt(
		{
			key: "",
			view: frame.view,
			canImage: picture.canImage,
			canIcon: picture.canIcon,
			width: picture.width,
			height: picture.height,
			focus: frame.focus,
			zoom: frame.zoom,
			fileName: picture.fileName,
			origin: "file",
			path,
			smallPath: (icon ? picture.iconPath : picture.smallPath) ?? path,
			blurPath: icon ? picture.blurPath : null,
			missing: false,
		},
		scene,
	);
}

export function frameChoice(frame: CoverFrame): CoverChoice {
	const token = frame.picture.token ?? undefined;
	if (frame.view === "icon") return { mode: "custom", token, view: "icon" };
	return { mode: "custom", token, view: "image", focus: frame.focus, zoom: frame.zoom };
}

function lang(): "ru" | "en" {
	return i18n.language === "en" ? "en" : "ru";
}

/** Без `path` — системное окно; закрыли — `null`. */
export async function prepareCover(path?: string): Promise<CoverPicture | null> {
	const draft = await coverApi.prepare(path, lang());
	return draft ? pictureOfDraft(draft) : null;
}

/* Окно «Своя картинка» — одно на приложение */

/** Куда вернуть фокус: функция — если элемент к закрытию окна сменится (пустая плитка «Своя» станет пунктом). */
export type FocusTarget = HTMLElement | null | (() => HTMLElement | null);

export function focusTarget(target: FocusTarget | undefined): HTMLElement | null {
	return typeof target === "function" ? target() : (target ?? null);
}

export type CoverEditorRequest = {
	frame: CoverFrame;
	/** Бросает ошибку — окно остаётся открытым и показывает её. */
	onDone: (frame: CoverFrame) => void | Promise<void>;
	returnFocus?: FocusTarget;
};

type EditorState = { open: boolean; session: number; request: CoverEditorRequest | null };

let editor: EditorState = { open: false, session: 0, request: null };
const editorListeners = new Set<() => void>();

function setEditor(next: EditorState) {
	editor = next;
	for (const listener of editorListeners) listener();
}

export function useCoverEditor(): EditorState {
	return useSyncExternalStore(
		(listener) => {
			editorListeners.add(listener);
			return () => editorListeners.delete(listener);
		},
		() => editor,
	);
}

export function openCoverEditor(request: CoverEditorRequest) {
	setEditor({ open: true, session: editor.session + 1, request });
}

/** Содержимое остаётся до конца анимации закрытия. */
export function closeCoverEditor() {
	if (editor.open) setEditor({ ...editor, open: false });
}

export async function saveCustomCover(instanceId: string, frame: CoverFrame): Promise<void> {
	const instance = await instancesApi.update(instanceId, { coverChoice: frameChoice(frame) });
	upsertInstance(instance);
}

/** Картинку перетащили на страницу сборки. */
export async function dropInstanceCover(instance: Instance, path: string) {
	try {
		const picture = await prepareCover(path);
		if (!picture) return;
		openCoverEditor({
			frame: newFrame(picture),
			onDone: (frame) => saveCustomCover(instance.id, frame),
			returnFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
		});
	} catch (err) {
		toast.error(errorText(toAppError(err)));
	}
}

/* Перетаскивание на открытую «Студию» */

export type DropArea = { left: number; top: number; width: number; height: number };
type CoverDropTarget = { area: () => DropArea | undefined; drop: (path: string) => void };

let dropTarget: CoverDropTarget | null = null;

export function coverDropTarget(): CoverDropTarget | null {
	return dropTarget;
}

export function useCoverDropTarget(
	ref: RefObject<HTMLElement | null>,
	drop: (path: string) => void,
	enabled: boolean,
) {
	const dropRef = useRef(drop);
	useEffect(() => {
		dropRef.current = drop;
	});
	useEffect(() => {
		if (!enabled) return;
		const target: CoverDropTarget = {
			area: () => {
				const rect = ref.current?.getBoundingClientRect();
				if (!rect) return undefined;
				return {
					left: Math.round(rect.left),
					top: Math.round(rect.top),
					width: Math.round(rect.width),
					height: Math.round(rect.height),
				};
			},
			drop: (path) => dropRef.current(path),
		};
		dropTarget = target;
		return () => {
			if (dropTarget === target) dropTarget = null;
		};
	}, [ref, enabled]);
}

/* Выбор обложки в «Студии» */

export type CoverValue = InstanceCover | "custom" | "modpack";

type ModpackIcon =
	{ url: string; status: "loading" | "failed" } | { url: string; status: "ready"; art: CoverArt } | null;

export type StudioCover = {
	value: CoverValue;
	scene: InstanceCover;
	art: CoverArt;
	customArt: CoverArt | null;
	modpackArt: CoverArt | null;
	reading: boolean;
	error: AppError | null;
	select: (value: CoverValue) => void;
	pick: (returnFocus?: FocusTarget) => void;
	drop: (path: string, returnFocus?: FocusTarget) => void;
	edit: (returnFocus?: FocusTarget) => void;
	/** Окно выбора закрыли: поздний ответ ядра редактор не откроет. */
	cancel: () => void;
	choice: () => CoverChoice;
};

/** `modpackIcon` — адрес иконки модпака: пока она есть, по умолчанию выбрана она. */
export function useCoverStudio(initial: InstanceCover, modpackIcon: string | null = null): StudioCover {
	const [value, setValue] = useState<CoverValue>(() => (modpackIcon ? "modpack" : initial));
	const [scene, setScene] = useState<InstanceCover>(initial);
	const [custom, setCustom] = useState<CoverFrame | null>(null);
	const [icon, setIcon] = useState<ModpackIcon>(null);
	const [reading, setReading] = useState(false);
	const [error, setError] = useState<AppError | null>(null);
	const attempt = useRef(0);

	if (modpackIcon !== (icon?.url ?? null)) {
		setIcon(modpackIcon ? { url: modpackIcon, status: "loading" } : null);
		if (!modpackIcon && value === "modpack") setValue(scene);
	}

	useEffect(() => {
		if (!modpackIcon) return;
		let alive = true;
		coverApi
			.prepareUrl(modpackIcon)
			.then((draft) => {
				if (!alive || !draft.iconPath) throw new Error("no icon");
				const art: CoverArt = {
					kind: "icon",
					scene,
					icon: assetUrl(draft.iconPath),
					blur: draft.blurPath ? assetUrl(draft.blurPath) : null,
				};
				setIcon({ url: modpackIcon, status: "ready", art });
			})
			.catch(() => {
				if (!alive) return;
				// Плитки нет; выбор, который на неё указывал, возвращается к сцене.
				setIcon({ url: modpackIcon, status: "failed" });
				setValue((current) => (current === "modpack" ? scene : current));
			});
		return () => {
			alive = false;
		};
		// Сцена нужна только как запасная картинка, от неё запрос не зависит.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [modpackIcon]);

	const customArtValue = custom ? frameArt(custom, scene) : null;
	const modpackArt = icon?.status === "ready" ? { ...icon.art, scene } : null;
	const art: CoverArt =
		value === "custom" && customArtValue
			? customArtValue
			: value === "modpack" && modpackArt
				? modpackArt
				: { kind: "scene", scene };

	const editFrame = useCallback((frame: CoverFrame, returnFocus?: FocusTarget) => {
		openCoverEditor({
			frame,
			returnFocus,
			onDone: (next) => {
				setCustom(next);
				setValue("custom");
			},
		});
	}, []);

	const load = useCallback(
		async (path: string | undefined, returnFocus?: FocusTarget) => {
			const current = ++attempt.current;
			setReading(true);
			setError(null);
			try {
				const picture = await prepareCover(path);
				if (current !== attempt.current) return;
				if (picture) editFrame(newFrame(picture), returnFocus);
			} catch (err) {
				if (current === attempt.current) setError(toAppError(err));
			} finally {
				if (current === attempt.current) setReading(false);
			}
		},
		[editFrame],
	);
	useEffect(
		() => () => {
			attempt.current++;
		},
		[],
	);

	return {
		value,
		scene,
		art,
		customArt: customArtValue,
		modpackArt,
		reading,
		error,
		select: (next) => {
			setError(null);
			if (next !== "custom" && next !== "modpack") setScene(next);
			setValue(next);
		},
		pick: (returnFocus) => void load(undefined, returnFocus),
		drop: (path, returnFocus) => void load(path, returnFocus),
		edit: (returnFocus) => {
			if (custom) editFrame(custom, returnFocus);
		},
		cancel: () => {
			attempt.current++;
			setReading(false);
		},
		choice: () => {
			if (value === "custom" && custom) return frameChoice(custom);
			if (value === "modpack" && (modpackArt || icon?.status === "loading")) return { mode: "modpack" };
			return { mode: "scene", cover: scene };
		},
	};
}
