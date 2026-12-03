import {
	ChevronRight,
	Coffee,
	Gamepad2,
	Info,
	Palette,
	ShieldCheck,
	SlidersHorizontal,
	Sparkles,
	type LucideIcon,
} from "lucide-react";
import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { SettingsSection } from "@/lib/router";
import { cn } from "@/lib/utils";

const ICONS: Record<SettingsSection, LucideIcon> = {
	appearance: Palette,
	game: Gamepad2,
	java: Coffee,
	security: ShieldCheck,
	advanced: SlidersHorizontal,
	about: Info,
};

const MAIN_SECTIONS: SettingsSection[] = ["appearance", "game", "java", "security", "advanced"];

const itemClass =
	"flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm font-medium transition-[color,background-color,opacity] duration-(--duration-fast) ease-out";

type NavProps = {
	section: SettingsSection;
	/** Поиск идёт: число совпадений по разделам, выбранный раздел не подсвечен. */
	counts: Partial<Record<SettingsSection, number>> | null;
	unseen: boolean;
	onSelect: (section: SettingsSection, via: "pointer" | "keyboard") => void;
	onWhatsNew: () => void;
};

/** ↑/↓, Home/End — по пунктам колонки; без поиска раздел открывается сразу при переходе. */
export function SettingsNav({ section, counts, unseen, onSelect, onWhatsNew }: NavProps) {
	const { t } = useTranslation();
	const searching = counts !== null;

	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const items = Array.from(
			event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-settings-nav-item]"),
		);
		const at = items.indexOf(document.activeElement as HTMLButtonElement);
		if (at === -1) return;
		let next: number;
		if (event.key === "ArrowDown") next = Math.min(items.length - 1, at + 1);
		else if (event.key === "ArrowUp") next = Math.max(0, at - 1);
		else if (event.key === "Home") next = 0;
		else if (event.key === "End") next = items.length - 1;
		else return;
		event.preventDefault();
		const target = items[next];
		target.focus();
		const value = target.dataset.section as SettingsSection | undefined;
		if (value && !searching) onSelect(value, "keyboard");
	};

	const item = (value: SettingsSection) => {
		const Icon = ICONS[value];
		const count = counts?.[value] ?? 0;
		const selected = !searching && value === section;
		return (
			<li key={value}>
				<button
					type="button"
					data-settings-nav-item
					data-section={value}
					tabIndex={value === section ? 0 : -1}
					aria-current={value === section ? "page" : undefined}
					onClick={() => onSelect(value, "pointer")}
					className={cn(
						itemClass,
						selected
							? "bg-primary-soft text-foreground"
							: "text-muted-foreground hover:bg-accent hover:text-foreground",
						searching && (count ? "text-foreground" : "opacity-45"),
					)}
				>
					<Icon className={cn(selected && "text-primary-text")} />
					<span className="min-w-0 flex-1 truncate">{t(`settings.sections.${value}.title`)}</span>
					{searching && count > 0 && (
						<>
							<span
								aria-hidden
								className="text-xs font-semibold text-primary-text tabular-nums"
							>
								{count}
							</span>
							<span className="sr-only">{t("settings.search.matches", { count })}</span>
						</>
					)}
				</button>
			</li>
		);
	};

	return (
		<nav aria-label={t("settings.navLabel")} onKeyDown={onKeyDown} className="mt-4">
			<ul className="flex flex-col gap-0.5">{MAIN_SECTIONS.map(item)}</ul>
			<div aria-hidden className="mx-1 my-3 h-px bg-border" />
			<ul className="flex flex-col gap-0.5">
				<li>
					<button
						type="button"
						data-settings-nav-item
						onClick={onWhatsNew}
						className={cn(
							itemClass,
							"text-muted-foreground hover:bg-accent hover:text-foreground",
							searching && "opacity-45",
						)}
					>
						<Sparkles />
						<span className="min-w-0 flex-1 truncate">{t("whatsNew.title")}</span>
						{unseen ? (
							<Badge>{t("whatsNew.badgeNew")}</Badge>
						) : (
							<ChevronRight className="text-muted-foreground" aria-hidden />
						)}
					</button>
				</li>
				{item("about")}
			</ul>
		</nav>
	);
}
