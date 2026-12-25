import { Newspaper } from "lucide-react";
import { useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { useImageDeadline } from "@/hooks/use-image-deadline";
import { useNewsImage } from "@/hooks/use-news-image";

export function NewsImage({
	src,
	size,
	lazy = false,
	onFail,
}: {
	src: string;
	size: number;
	lazy?: boolean;
	onFail: () => void;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const [loaded, setLoaded] = useState(false);
	useImageDeadline(ref, !loaded, onFail);
	return (
		<div
			ref={ref}
			className="relative shrink-0 overflow-clip rounded-xl"
			style={{ width: size, height: size }}
		>
			{!loaded && <Skeleton className="absolute inset-0 rounded-none" />}
			<img
				src={src}
				alt=""
				loading={lazy ? "lazy" : "eager"}
				decoding="async"
				draggable={false}
				referrerPolicy="no-referrer"
				className={loaded ? "size-full object-cover" : "size-full object-cover opacity-0"}
				onLoad={() => setLoaded(true)}
				onError={onFail}
			/>
		</div>
	);
}

/** Картинка новости постоянного размера: нет её или не загрузилась — тихая плитка. */
export function NewsPicture({ url, size }: { url: string | null; size: number }) {
	const { src, fail } = useNewsImage(url);
	if (src) return <NewsImage key={src} src={src} size={size} lazy onFail={fail} />;
	return (
		<span
			aria-hidden
			className="flex shrink-0 items-center justify-center rounded-xl bg-control text-muted-foreground"
			style={{ width: size, height: size }}
		>
			<Newspaper className={size > 100 ? "size-6" : "size-5"} />
		</span>
	);
}
