import { useTranslation } from "react-i18next";
import { MarkdownView } from "@/components/markdown";
import type { UpdateNotesData } from "@/hooks/use-update-notes";
import type { ChangeGroup } from "@/lib/changelog";
import { cn } from "@/lib/utils";

const textClass = "min-w-0 flex-1 text-sm/5! min-[1600px]:text-base/6!";

export function UpdateNotes({ notes }: { notes: UpdateNotesData }) {
	const { t } = useTranslation();
	return (
		<section
			aria-labelledby="update-notes"
			className="flex min-h-0 min-w-0 flex-1 flex-col overflow-clip rounded-2xl bg-panel"
		>
			<div
				tabIndex={0}
				role="region"
				aria-labelledby="update-notes"
				className="min-h-0 overflow-y-auto rounded-2xl p-6 select-text focus-visible:-outline-offset-2"
			>
				<h2 id="update-notes" className="text-xl/[26px] font-semibold tracking-[-0.015em]">
					{t("update.notes")}
				</h2>
				{notes.parsed ? (
					<>
						{notes.parsed.lead && (
							<p className="mt-1.5 text-sm/5 text-muted-foreground min-[1600px]:text-base/6">
								{notes.parsed.lead}
							</p>
						)}
						<div className={cn("mt-5", !notes.short && "gap-x-10 min-[1600px]:columns-2")}>
							{notes.parsed.groups.map((group, index) => (
								<Group key={index} group={group} />
							))}
						</div>
					</>
				) : (
					<MarkdownView source={notes.text} className={cn("md-compact mt-3", textClass)} />
				)}
			</div>
		</section>
	);
}

function Group({ group }: { group: ChangeGroup }) {
	const { t } = useTranslation();
	const title = group.kind ? t(`whatsNew.groups.${group.kind}`) : group.title;
	return (
		<div className="break-inside-avoid pb-5 last:pb-0">
			{title && <h3 className="text-base/[22px] font-semibold">{title}</h3>}
			<ul className={cn("flex flex-col gap-2", title && "mt-2.5")}>
				{group.items.map((item, index) => (
					<li key={index} className="flex gap-2">
						<span
							aria-hidden
							className="mt-[9px] h-0.5 w-1.5 shrink-0 rounded-[1px] bg-muted-foreground min-[1600px]:mt-[11px]"
						/>
						<MarkdownView source={item} className={cn("md-compact", textClass)} />
					</li>
				))}
			</ul>
		</div>
	);
}
