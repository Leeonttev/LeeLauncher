import { Heart, MessageSquareText } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FeedbackDialog } from "@/components/feedback/feedback-dialog";
import { SupportDialog } from "@/components/feedback/support-dialog";
import { HomeBlock } from "@/components/home/home-block";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { hasDraft, startFeedback, useFeedback } from "@/lib/feedback";
import type { HomeLayout, Rect } from "@/lib/home";
import { cn } from "@/lib/utils";

const tile = "bg-panel hover:bg-control active:bg-control-hover";

/** Связь с автором: на узком окне две плитки, иначе блок с вопросом. */
export function HomeContact({ layout, rect }: { layout: HomeLayout; rect: Rect }) {
	const { t } = useTranslation();
	const draft = hasDraft(useFeedback());
	const [dialog, setDialog] = useState<"feedback" | "support" | null>(null);
	const title = t("feedback.title");
	const label = draft ? `${title} · ${t("feedback.draft")}` : title;
	const small = layout.size === "s";

	const write = (
		<Button
			variant={small ? "ghost" : "outline"}
			aria-label={label}
			className={
				small
					? cn(tile, "h-full min-w-0 flex-1 justify-start rounded-2xl px-4 text-foreground")
					: "shrink-0"
			}
			onClick={() => {
				startFeedback();
				setDialog("feedback");
			}}
		>
			<MessageSquareText className="text-primary-text" />
			<span className="truncate">{small ? title : t("home.contact.write")}</span>
		</Button>
	);
	const support = (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button
					variant="ghost"
					size="icon"
					aria-label={t("support.title")}
					className={cn("shrink-0", small ? cn(tile, "size-11 rounded-2xl") : "-mr-2")}
					onClick={() => setDialog("support")}
				>
					<Heart />
				</Button>
			</TooltipTrigger>
			<TooltipContent>{t("support.title")}</TooltipContent>
		</Tooltip>
	);

	return (
		<>
			{small ? (
				<section
					data-home-block
					data-home-contact
					aria-label={title}
					className="absolute flex gap-2"
					style={rect}
				>
					{write}
					{support}
				</section>
			) : (
				<HomeBlock
					rect={rect}
					layout={layout}
					data-home-contact
					aria-labelledby="home-contact"
					className="flex items-center gap-2"
					style={{ paddingBlock: 0 }}
				>
					<h2 id="home-contact" className="min-w-0 flex-1 text-sm/5 font-medium text-balance">
						{t("home.contact.question")}
					</h2>
					{write}
					{support}
				</HomeBlock>
			)}
			<FeedbackDialog open={dialog === "feedback"} onClose={() => setDialog(null)} />
			<SupportDialog open={dialog === "support"} onClose={() => setDialog(null)} />
		</>
	);
}
