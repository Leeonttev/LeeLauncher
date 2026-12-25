import { CircleCheck, Sparkles, Wrench, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { MarkdownView } from "@/components/markdown";
import type { ChangeGroup, ChangeGroupKind, ParsedNotes } from "@/lib/changelog";
import { cn } from "@/lib/utils";

const GROUP_ICONS: Record<ChangeGroupKind, { icon: LucideIcon; tone: string }> = {
	new: { icon: Sparkles, tone: "text-primary-text" },
	improved: { icon: Wrench, tone: "text-muted-foreground" },
	fixed: { icon: CircleCheck, tone: "text-success" },
};

function Group({ group }: { group: ChangeGroup }) {
	const { t } = useTranslation();
	const mark = group.kind ? GROUP_ICONS[group.kind] : null;
	const title = group.kind ? t(`whatsNew.groups.${group.kind}`) : group.title;
	return (
		<div className="max-w-[760px]">
			{title && (
				<h3 className="mb-2.5 flex items-center gap-2 text-sm/5 font-semibold">
					{mark && <mark.icon className={cn("shrink-0", mark.tone)} aria-hidden />}
					{title}
				</h3>
			)}
			<ul className={cn("space-y-2", title && "pl-6")}>
				{group.items.map((item, index) => (
					<li key={index}>
						<MarkdownView source={item} className="md-compact select-text" />
					</li>
				))}
			</ul>
		</div>
	);
}

/** Группы по столбцам: последнему достаются все оставшиеся. */
function split(groups: ChangeGroup[], count: number): ChangeGroup[][] {
	return Array.from({ length: count }, (_, i) =>
		i === count - 1 ? groups.slice(i) : groups.slice(i, i + 1),
	);
}

/** Главная фраза и изменения одной версии. */
export function ReleaseNotes({ parsed, columns }: { parsed: ParsedNotes; columns: number }) {
	const count = Math.min(columns, parsed.groups.length);
	return (
		<>
			{parsed.lead && (
				<p className="mt-1.5 max-w-[760px] text-[15px]/[22px] font-medium select-text">
					{parsed.lead}
				</p>
			)}
			{parsed.groups.length > 0 && (
				<div
					className="mt-5 grid gap-10"
					style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
				>
					{split(parsed.groups, count).map((groups, index) => (
						<div key={index} className="flex min-w-0 flex-col gap-6">
							{groups.map((group, i) => (
								<Group key={i} group={group} />
							))}
						</div>
					))}
				</div>
			)}
		</>
	);
}
