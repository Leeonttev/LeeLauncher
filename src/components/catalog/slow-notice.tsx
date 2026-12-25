import { Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { SLOW_AFTER, SOURCE_NAMES, type CatalogSource } from "@/lib/catalog";
import { cn } from "@/lib/utils";

/** Появляется, если ответа нет дольше `SLOW_AFTER`, и пропадает сразу с ответом. */
export function SlowNotice({
	loading,
	source,
	className,
}: {
	loading: boolean;
	source: CatalogSource;
	className?: string;
}) {
	const { t } = useTranslation();
	const slow = useDelayedFlag(loading, SLOW_AFTER);
	return (
		<div role="status">
			{slow && (
				<p
					className={cn(
						"flex h-7 items-center gap-1.5 text-[13px]/[18px] text-muted-foreground",
						className,
					)}
				>
					<Clock className="shrink-0" />
					<span className="truncate">
						{source === "all"
							? t("catalog.slow.all")
							: t("catalog.slow.one", { source: SOURCE_NAMES[source] })}
					</span>
				</p>
			)}
		</div>
	);
}
