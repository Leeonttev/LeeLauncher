import { useState, type CSSProperties } from "react";
import {
	COVER_SIZE,
	COVER_SKY,
	coverUrls,
	focusStyle,
	type CoverArt,
	type CoverVariant,
	type InstanceCover as Scene,
} from "@/lib/covers";
import { cn } from "@/lib/utils";

type InstanceCoverProps = {
	scene: Scene;
	variant?: CoverVariant;
	/** Только целый масштаб, иначе пиксели станут разной ширины. */
	scale?: 2 | 4;
	className?: string;
};

/** Центр округляется до целого пикселя: колонки бывают дробной ширины, а `translate(-50%)` размыл бы края. */
export function InstanceCover({ scene, variant = "card", scale = 4, className }: InstanceCoverProps) {
	const { back, front } = coverUrls(scene, variant);
	const width = COVER_SIZE[variant].width * scale;
	const height = COVER_SIZE[variant].height * scale;
	const style: CSSProperties = {
		width,
		height,
		left: `round(down, 50% - ${width / 2}px, 1px)`,
		top: `round(down, 50% - ${height / 2}px, 1px)`,
	};
	const layer = "pointer-events-none absolute max-w-none select-none [image-rendering:pixelated]";

	return (
		<div aria-hidden className={cn("relative overflow-clip bg-muted", className)}>
			<img src={back} alt="" draggable={false} style={style} className={layer} />
			<img src={front} alt="" draggable={false} style={style} className={layer} />
		</div>
	);
}

type CoverImageProps = {
	art: CoverArt;
	/** Для сцены. `wide` — ещё и большой файл своей картинки. */
	variant?: CoverVariant;
	scale?: 2 | 4;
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
		return <InstanceCover scene={art.scene} variant={variant} scale={scale} className={className} />;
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
	32: "size-8 rounded-md",
	40: "size-10 rounded-lg",
	48: "size-12 rounded-lg",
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

/** Квадрат любого размера: сцена ×4 (в списках ×2), своя картинка по точке фокуса, значок — на весь квадрат. */
export function SquareCover({
	art,
	size,
	scale = 4,
	className,
}: {
	art: CoverArt;
	size: number;
	scale?: 2 | 4;
	className?: string;
}) {
	const [failed, setFailed] = useState<string | null>(null);
	/** Мелкий файл значка: растягивать на весь квадрат нельзя. */
	const [small, setSmall] = useState<{ src: string; size: number } | null>(null);
	const src =
		art.kind === "image" ? (size > 160 ? art.large : art.small) : art.kind === "icon" ? art.icon : null;
	const frame = cn("relative shrink-0 overflow-clip", className);
	const box = { width: size, height: size };

	if (art.kind === "scene" || !src || failed === src) {
		const { back, front } = coverUrls(art.scene, "card");
		const width = COVER_SIZE.card.width * scale;
		const sceneHeight = COVER_SIZE.card.height * scale;
		const style: CSSProperties = {
			width,
			height: sceneHeight,
			left: Math.floor((size - width) / 2),
			// Выше картинки — прижата к низу, небо продолжает цвет подложки.
			top: size > sceneHeight ? size - sceneHeight : Math.floor((size - sceneHeight) / 2),
		};
		return (
			<div aria-hidden className={frame} style={{ ...box, backgroundColor: COVER_SKY[art.scene] }}>
				{[back, front].map((layer) => (
					<img
						key={layer}
						src={layer}
						alt=""
						draggable={false}
						style={style}
						className="pointer-events-none absolute max-w-none select-none [image-rendering:pixelated]"
					/>
				))}
			</div>
		);
	}
	const icon = art.kind === "icon";
	const drawn = icon && small?.src === src ? small.size : null;
	return (
		<div
			aria-hidden
			className={cn("flex items-center justify-center", icon ? "bg-control" : "bg-muted", frame)}
			style={box}
		>
			<img
				src={src}
				alt=""
				draggable={false}
				decoding="async"
				onError={() => setFailed(src)}
				onLoad={(event) => {
					const natural = event.currentTarget.naturalWidth;
					if (icon && natural > 0 && natural < 64)
						setSmall({ src, size: Math.min(size, Math.round(natural * 1.5)) });
				}}
				style={
					art.kind === "image"
						? focusStyle(art.focus, art.zoom)
						: drawn
							? { width: drawn, height: drawn }
							: undefined
				}
				className={cn("pointer-events-none object-cover select-none", !drawn && "size-full")}
			/>
		</div>
	);
}
