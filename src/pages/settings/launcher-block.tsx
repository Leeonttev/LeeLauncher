import { Code, ExternalLink, Heart, MessageSquareText, PencilLine, RefreshCw, Sparkles } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Lockup } from "@/components/brand/identity";
import { FeedbackDialog } from "@/components/feedback/feedback-dialog";
import { SupportDialog } from "@/components/feedback/support-dialog";
import { UpdateCheckStatus } from "@/components/updates/update-check";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppVersion } from "@/hooks/use-app-version";
import { external } from "@/lib/api";
import { APP_AUTHOR, APP_LICENSE, APP_NAME, SOURCE_URL } from "@/lib/app-info";
import { hasDraft, startFeedback, useFeedback } from "@/lib/feedback";
import type { SettingsLayout } from "@/lib/settings-layout";
import { openWhatsNew } from "@/lib/settings-nav";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { hasUnseen, runUpdateCheck, useWhatsNew } from "@/lib/whats-new";

export function CheckUpdatesButton({ narrow }: { narrow: boolean }) {
	const { t } = useTranslation();
	const checking = useWhatsNew().check.status === "checking";
	return (
		<Button
			variant="outline"
			size={narrow ? "sm" : "default"}
			aria-disabled={checking || undefined}
			className="w-full shrink-0"
			onClick={() => void runUpdateCheck()}
		>
			<RefreshCw />
			{t(narrow ? "whatsNew.checkShort" : "whatsNew.check")}
		</Button>
	);
}

function CheckUpdatesIcon() {
	const { t } = useTranslation();
	const checking = useWhatsNew().check.status === "checking";
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label={t("whatsNew.check")}
					aria-disabled={checking || undefined}
					className="-mr-1 shrink-0"
					onClick={() => void runUpdateCheck()}
				>
					<RefreshCw />
				</Button>
			</TooltipTrigger>
			<TooltipContent>{t("whatsNew.check")}</TooltipContent>
		</Tooltip>
	);
}

/** О лаунчере: версия, обновления, связь с автором, исходный код. */
export function LauncherBlock({ layout }: { layout: SettingsLayout }) {
	const { t } = useTranslation();
	const version = useAppVersion();
	const unseen = hasUnseen(useWhatsNew());
	const draft = hasDraft(useFeedback());
	const [dialog, setDialog] = useState<"feedback" | "support" | null>(null);
	const { branded, tight } = layout;
	const row = cn(
		"row-plate -mx-2.5 flex items-center gap-2.5 px-2.5 text-left text-sm font-medium [--row-gap:0px]",
		tight ? "h-7" : "h-9",
	);

	const openSource = () => {
		external.open(SOURCE_URL).catch(() => toast.error(t("common.openLinkFailed")));
	};

	return (
		<section
			aria-label={APP_NAME}
			className={cn(
				"flex flex-col overflow-x-clip overflow-y-auto rounded-2xl bg-panel",
				tight ? "p-2.5" : "p-4",
			)}
			style={branded ? undefined : { height: layout.lower }}
		>
			{branded && (
				<>
					<Lockup size={26} className="block self-start text-foreground" />
					<p className="mt-3 mb-4 text-[13px]/[18px] text-muted-foreground">
						{t("settings.about.tagline")}
					</p>
				</>
			)}
			<div className="flex shrink-0 items-start justify-between gap-2">
				<div className="min-w-0">
					{version.status === "loading" ? (
						<Skeleton className="my-0.5 h-4 w-32" />
					) : (
						<p className="truncate text-[15px]/5 font-semibold">
							{version.status === "ready" ? `${APP_NAME} ${version.version}` : APP_NAME}
						</p>
					)}
					<UpdateCheckStatus className={cn("mt-0.5 overflow-clip", tight ? "h-[18px]" : "h-9")} />
				</div>
				<CheckUpdatesIcon />
			</div>
			<div className={cn("flex shrink-0 flex-col", tight ? "mt-1.5" : "mt-1")}>
				<button type="button" className={row} onClick={openWhatsNew}>
					<Sparkles className="shrink-0 text-muted-foreground" />
					<span className="min-w-0 flex-1 truncate">{t("whatsNew.title")}</span>
					{unseen && <Badge>{t("whatsNew.badgeNew")}</Badge>}
				</button>
				<button
					type="button"
					className={row}
					onClick={() => {
						startFeedback();
						setDialog("feedback");
					}}
				>
					<MessageSquareText className="shrink-0 text-muted-foreground" />
					<span className="min-w-0 flex-1 truncate">{t("feedback.title")}</span>
					{draft &&
						(layout.size === "s" ? (
							<span title={t("feedback.draft")} className="shrink-0 text-muted-foreground">
								<PencilLine aria-hidden />
								<span className="sr-only">{t("feedback.draft")}</span>
							</span>
						) : (
							<Badge variant="secondary">{t("feedback.draft")}</Badge>
						))}
				</button>
				<button type="button" className={row} onClick={() => setDialog("support")}>
					<Heart className="shrink-0 text-muted-foreground" />
					<span className="min-w-0 flex-1 truncate">{t("support.title")}</span>
				</button>
				<button type="button" className={row} onClick={openSource}>
					<Code className="shrink-0 text-muted-foreground" />
					<span className="min-w-0 flex-1 truncate">{t("settings.about.sourceCode")}</span>
					<ExternalLink className="shrink-0 text-muted-foreground" />
				</button>
			</div>
			{!tight && (
				<p className="mt-auto shrink-0 pt-1.5 text-[13px]/[18px] text-muted-foreground">
					{`${APP_LICENSE} · ${APP_AUTHOR}`}
				</p>
			)}
			<FeedbackDialog open={dialog === "feedback"} onClose={() => setDialog(null)} />
			<SupportDialog open={dialog === "support"} onClose={() => setDialog(null)} />
		</section>
	);
}
