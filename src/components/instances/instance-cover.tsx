import { useState, type CSSProperties } from "react";
import { useAppearance } from "@/lib/appearance";
import {
	COVER_SIZE,
	coverUrls,
	focusStyle,
	type CoverArt,
	type CoverVariant,
	type InstanceCover as Scene,
} from "@/lib/covers";
import { cn } from "@/lib/utils";

export const coverFrame = "overflow-clip rounded-xl";

type InstanceCoverProps = {
	scene: Scene;
	variant?: CoverVariant;
	/** Только целый масштаб, иначе пиксели станут разной ширины. */
	scale?: 2 | 4;
	/** Параллакс при наведении на ближайший `group`. Только при ×4. */
	parallax?: boolean;
	className?: string;
};

/** Центр округляется до целого пикселя: колонки бывают дробной ширины, а `translate(-50%)` размыл бы края. */
export function InstanceCover({
	scene,
	variant = "card",
	scale = 4,
	parallax = false,
	className,
}: InstanceCoverProps) {
	const { reduceMotion } = useAppearance();
	const { back, front } = coverUrls(scene, variant);
	const width = COVER_SIZE[variant].width * scale;
	const height = COVER_SIZE[variant].height * scale;
	const shift = parallax && scale === 4 && !reduceMotion;
	const style: CSSProperties = {
		width,
		height,
		left: `round(down, 50% - ${width / 2}px, 1px)`,
		top: `round(down, 50% - ${height / 2}px, 1px)`,
	};
	const layer = cn(
		"pointer-events-none absolute max-w-none select-none [image-rendering:pixelated]",
		shift && "transition-transform duration-(--duration-slow) ease-out",
	);

	return (
		<div aria-hidden className={cn("relative overflow-clip bg-muted", className)}>
			<img
				src={back}
				alt=""
				draggable={false}
				style={style}
				className={cn(
					layer,
					shift && "group-hover:-translate-x-1 group-has-[:focus-visible]:-translate-x-1",
				)}
			/>
			<img
				src={front}
				alt=""
				draggable={false}
				style={style}
				className={cn(
					layer,
					shift && "group-hover:translate-x-1 group-has-[:focus-visible]:translate-x-1",
				)}
			/>
		</div>
	);
}

type CoverImageProps = {
	art: CoverArt;
	/** Для сцены. `wide` — ещё и большой файл своей картинки. */
	variant?: CoverVariant;
	scale?: 2 | 4;
	parallax?: boolean;
	/** Сторона значка по центру (вид «Значок»); нет — только размытый фон. */
	icon?: number;
	/** Длинные списки: картинка грузится, когда дойдёт до экрана. */
	lazy?: boolean;
	className?: string;
};

/** Сцена — пиксельная, своя картинка — обычная, со сглаживанием. Не загрузилась — сцена, тихо. */
export function CoverImage({
	art,
	variant = "card",
	scale = 4,
	parallax = false,
	icon,
	lazy = false,
	className,
}: CoverImageProps) {
	const [failed, setFailed] = useState<string | null>(null);
	const src =
		art.kind === "image"
			? variant === "wide"
				? art.large
				: art.small
			: art.kind === "icon"
				? art.icon
				: null;
	// Значок без своего фона и без значка по центру — пустое место: лучше сцена.
	const bare = art.kind === "icon" && !art.blur && icon === undefined;
	if (art.kind === "scene" || !src || failed === src || bare)
		return (
			<InstanceCover
				scene={art.scene}
				variant={variant}
				scale={scale}
				parallax={parallax}
				className={className}
			/>
		);
	const loading = lazy ? "lazy" : "eager";
	const fail = () => setFailed(src);
	return (
		<div aria-hidden className={cn("relative overflow-clip bg-muted", className)}>
			{art.kind === "image" ? (
				<img
					src={src}
					alt=""
					draggable={false}
					decoding="async"
					loading={loading}
					onError={fail}
					style={focusStyle(art.focus, art.zoom)}
					className="pointer-events-none absolute inset-0 size-full object-cover select-none"
				/>
			) : (
				<>
					{art.blur && (
						<img
							src={art.blur}
							alt=""
							draggable={false}
							decoding="async"
							loading={loading}
							onError={fail}
							className="pointer-events-none absolute inset-0 size-full object-cover select-none"
						/>
					)}
					{icon !== undefined && (
						<span className="absolute inset-0 flex items-center justify-center">
							<CoverIcon src={src} size={icon} lazy={lazy} onError={fail} />
						</span>
					)}
				</>
			)}
		</div>
	);
}

/** Значок со скруглением 22 % стороны. Не загрузился — пропадает (и сообщает `onError`). */
export function CoverIcon({
	src,
	size,
	lazy = false,
	onError,
	className,
}: {
	src: string;
	size: number;
	lazy?: boolean;
	onError?: () => void;
	className?: string;
}) {
	const [failed, setFailed] = useState<string | null>(null);
	if (failed === src) return null;
	return (
		<img
			src={src}
			alt=""
			draggable={false}
			decoding="async"
			loading={lazy ? "lazy" : "eager"}
			onError={() => {
				setFailed(src);
				onError?.();
			}}
			style={{ width: size, height: size, borderRadius: Math.round(size * 0.22) }}
			className={cn("pointer-events-none shrink-0 object-cover select-none", className)}
		/>
	);
}

const THUMB_CLASS = {
	24: "size-6 rounded-sm",
	32: "size-8 rounded-sm",
	40: "size-10 rounded-md",
	48: "size-12 rounded-md",
} as const;

/** Квадрат для списков и поповеров: центр сцены ×2, своя картинка по точке фокуса, значок — сам по себе. */
export function InstanceThumb({
	art,
	size,
	className,
}: {
	art: CoverArt;
	size: 24 | 32 | 40 | 48;
	className?: string;
}) {
	const [failed, setFailed] = useState<string | null>(null);
	const frame = cn("shrink-0", THUMB_CLASS[size], className);
	if (art.kind === "icon" && failed !== art.icon)
		return (
			<span aria-hidden className={cn("relative overflow-clip bg-muted", frame)}>
				<img
					src={art.icon}
					alt=""
					draggable={false}
					decoding="async"
					loading="lazy"
					onError={() => setFailed(art.icon)}
					className="pointer-events-none absolute inset-0 size-full object-cover select-none"
				/>
			</span>
		);
	if (art.kind === "image") return <CoverImage art={art} lazy className={frame} />;
	return <InstanceCover scene={art.scene} scale={2} className={frame} />;
}
