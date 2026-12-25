import { ExternalLink, ImageOff } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ImageViewer, ViewerButton } from "@/components/image-viewer";
import { useImageDeadline } from "@/hooks/use-image-deadline";
import { useProjectScroll } from "@/hooks/use-project-scroll";
import type { Project } from "@/lib/api";
import { SHOT_GAP, SINGLE_SHOT, type ProjectLayout } from "@/lib/project-layout";
import { openExternal } from "@/lib/project-view";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";
import { projectPanel, projectScroll } from "@/pages/catalog/project-panel";

const GALLERY_COLUMN = 320;

const thumbClass =
	"relative rounded-lg block aspect-video w-full overflow-clip bg-muted transition-opacity duration-(--duration-fast) ease-out hover:opacity-85";

type ViewerState = { index: number; open: boolean; returnFocus: HTMLElement | null };

/** Индекс — по всей галерее, фокус вернуть на `target`. */
function useViewer() {
	const [state, setState] = useState<ViewerState>({ index: 0, open: false, returnFocus: null });
	return {
		state,
		open: (index: number, target: HTMLElement) => setState({ index, open: true, returnFocus: target }),
		setIndex: (index: number) => setState((s) => ({ ...s, index })),
		setOpen: (open: boolean) => setState((s) => ({ ...s, open })),
	};
}

function GalleryViewer({ project, viewer }: { project: Project; viewer: ReturnType<typeof useViewer> }) {
	const { t } = useTranslation();
	const items = project.gallery.map((image, i) => ({
		src: image.url,
		title: image.title || t("project.gallery.untitled", { index: i + 1 }),
		meta: image.description ?? undefined,
	}));
	return (
		<ImageViewer
			items={items}
			index={viewer.state.index}
			onIndexChange={viewer.setIndex}
			open={viewer.state.open}
			onOpenChange={viewer.setOpen}
			returnFocus={viewer.state.returnFocus}
			actions={
				<ViewerButton
					icon={ExternalLink}
					label={t("viewer.openInBrowser")}
					onClick={() => {
						const url = project.gallery[viewer.state.index]?.url;
						if (url) openExternal(url);
					}}
				/>
			}
		/>
	);
}

function Thumb({
	image,
	label,
	onOpen,
}: {
	image: Project["gallery"][number];
	label: string;
	onOpen: (target: HTMLElement) => void;
}) {
	const [state, setState] = useState<"loading" | "ready" | "error">("loading");
	const ref = useRef<HTMLButtonElement>(null);
	const giveUp = useCallback(() => setState((s) => (s === "loading" ? "error" : s)), []);
	useImageDeadline(ref, state === "loading", giveUp);
	return (
		<button
			ref={ref}
			type="button"
			aria-label={label}
			className={thumbClass}
			onClick={(e) => onOpen(e.currentTarget)}
		>
			{state === "error" ? (
				<span className="flex size-full items-center justify-center text-muted-foreground">
					<ImageOff className="size-6" />
				</span>
			) : (
				<img
					src={image.thumbUrl || image.url}
					alt=""
					loading="lazy"
					decoding="async"
					referrerPolicy="no-referrer"
					draggable={false}
					className={cn(
						"size-full object-cover transition-opacity duration-(--duration-base)",
						state === "loading" && "opacity-0",
					)}
					onLoad={() => setState("ready")}
					onError={() => setState("error")}
				/>
			)}
		</button>
	);
}

function useThumbLabel(project: Project) {
	const { t } = useTranslation();
	return (index: number) =>
		t("project.gallery.open", {
			title: project.gallery[index]?.title || t("project.gallery.untitled", { index: index + 1 }),
		});
}

export function ProjectGallery({ project, layout }: { project: Project; layout: ProjectLayout }) {
	const viewer = useViewer();
	const labelOf = useThumbLabel(project);
	const scrollRef = useRef<HTMLDivElement>(null);
	useProjectScroll(scrollRef, project.id, "gallery");
	const columns = Math.max(1, Math.floor((layout.inner + SHOT_GAP) / (GALLERY_COLUMN + SHOT_GAP)));
	return (
		<section className={projectPanel}>
			<div ref={scrollRef} className={projectScroll}>
				<div
					className="grid"
					style={{ gap: SHOT_GAP, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
				>
					{project.gallery.map((image, index) => (
						<div key={image.url} className="min-w-0 pb-1">
							<Thumb
								image={image}
								label={labelOf(index)}
								onOpen={(target) => viewer.open(index, target)}
							/>
							{image.title && (
								<p
									className="mt-2 truncate text-sm/5 font-semibold"
									onPointerEnter={titleIfTruncated}
								>
									{image.title}
								</p>
							)}
							{image.description && (
								<p
									className="mt-0.5 line-clamp-2 text-[13px]/[18px] text-muted-foreground"
									onPointerEnter={titleIfTruncated}
								>
									{image.description}
								</p>
							)}
						</div>
					))}
				</div>
			</div>
			<GalleryViewer project={project} viewer={viewer} />
		</section>
	);
}

/** Полоса над описанием: мест всегда `places`, пустые не рисуются. */
export function ShotStrip({ project, places, width }: { project: Project; places: number; width: number }) {
	const { t } = useTranslation();
	const viewer = useViewer();
	const labelOf = useThumbLabel(project);
	const { gallery } = project;
	const shown = useMemo(
		() =>
			gallery
				.map((image, index) => ({ image, index }))
				.sort((a, b) => Number(b.image.featured) - Number(a.image.featured))
				.slice(0, places),
		[gallery, places],
	);
	if (!shown.length) return null;
	const shot =
		shown.length === 1
			? Math.min(SINGLE_SHOT, width)
			: Math.floor((width - SHOT_GAP * (places - 1)) / places);
	return (
		<>
			<div
				role="group"
				aria-label={t("project.tabs.gallery")}
				className="mb-5 flex"
				style={{ gap: SHOT_GAP }}
			>
				{shown.map(({ image, index }) => (
					<div key={image.url} className="shrink-0" style={{ width: shot }}>
						<Thumb
							image={image}
							label={labelOf(index)}
							onOpen={(target) => viewer.open(index, target)}
						/>
					</div>
				))}
			</div>
			<GalleryViewer project={project} viewer={viewer} />
		</>
	);
}
