import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import mage from "@/assets/skins/mage.png";
import mint from "@/assets/skins/mint.png";
import ranger from "@/assets/skins/ranger.png";
import { Button } from "@/components/ui/button";
import { openMicrosoftLoginDialog } from "@/lib/accounts";
import { cn } from "@/lib/utils";

const SIDE_FIGURE = "h-[230px] min-[1100px]:h-[300px]";

/** Аккаунтов Microsoft нет совсем. */
export function SkinsLocked() {
	const { t } = useTranslation();
	return (
		<div className="flex min-h-0 flex-1 px-page pt-1 pb-3 min-[1100px]:pt-2 min-[1100px]:pb-5">
			<section className="flex flex-1 items-center justify-center gap-9 rounded-2xl bg-panel px-6 min-[1100px]:gap-14">
				<div aria-hidden className="flex shrink-0 items-end">
					<Figure src={mage} className={SIDE_FIGURE} />
					<Figure src={mint} className="relative -mx-7 h-[260px] min-[1100px]:h-[340px]" />
					<Figure src={ranger} className={SIDE_FIGURE} />
				</div>
				<div className="w-[340px]">
					<h1 className="text-[22px]/7 font-semibold tracking-[-0.02em]">
						{t("skins.locked.title")}
					</h1>
					<p className="mt-2 text-sm/5 text-muted-foreground">{t("skins.locked.text")}</p>
					<Button
						size="xl"
						className="mt-5"
						onClick={(event) => openMicrosoftLoginDialog(event.currentTarget)}
					>
						<Plus />
						{t("skins.locked.add")}
					</Button>
				</div>
			</section>
		</div>
	);
}

function Figure({ src, className }: { src: string; className: string }) {
	return (
		<img
			src={src}
			alt=""
			draggable={false}
			className={cn("pointer-events-none w-auto max-w-none select-none", className)}
		/>
	);
}
