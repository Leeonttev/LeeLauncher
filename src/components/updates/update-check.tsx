import { CircleAlert, CircleCheck, LoaderCircle, RefreshCw, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { errorText } from "@/lib/errors";
import { i18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { runUpdateCheck, useWhatsNew, type UpdateCheck } from "@/lib/whats-new";

const JUST_NOW_MS = 60_000;

function checkedWhen(at: number, now: number) {
	if (now - at < JUST_NOW_MS) return i18n.t("whatsNew.justNow");
	const time = new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit" }).format(at);
	return i18n.t("whatsNew.atTime", { time });
}

/** «проверено только что» через минуту становится «проверено в 14:20». */
function useCheckedNow(check: UpdateCheck) {
	const [now, setNow] = useState(() => Date.now());
	const at = check.status === "latest" ? check.at : null;
	useEffect(() => {
		if (at === null) return;
		const tick = () => setNow(Date.now());
		const left = JUST_NOW_MS - (Date.now() - at);
		const timer = left > 0 ? setTimeout(tick, left + 50) : undefined;
		return () => clearTimeout(timer);
	}, [at]);
	return now;
}

/** Состояние ручной проверки обновлений. Нашлось — открывается экран обновления. */
export function UpdateCheckStatus({ className, align }: { className?: string; align?: "end" }) {
	const { t } = useTranslation();
	const { check } = useWhatsNew();
	const now = useCheckedNow(check);
	const line = cn(
		"flex items-center gap-1.5 text-[13px]/[18px]",
		align === "end" && "justify-end text-right",
	);
	return (
		<div role="status" className={className}>
			{check.status === "checking" ? (
				<p className={cn(line, "text-muted-foreground")}>
					<LoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden />
					{t("whatsNew.checking")}
				</p>
			) : check.status === "latest" ? (
				<p className={line}>
					<CircleCheck className="size-3.5 shrink-0 text-success" aria-hidden />
					{t("whatsNew.checkedAt", { when: checkedWhen(check.at, Math.max(now, check.at)) })}
				</p>
			) : check.status === "unavailable" ? (
				<p className={cn(line, "text-muted-foreground")}>
					<WifiOff className="size-3.5 shrink-0" aria-hidden />
					{t("whatsNew.unavailable")}
				</p>
			) : check.status === "error" ? (
				<p className={cn(line, "text-destructive")}>
					<CircleAlert className="size-3.5 shrink-0" aria-hidden />
					{errorText(check.error)}
				</p>
			) : (
				<p className={cn(line, "text-muted-foreground")}>{t("whatsNew.checkIdle")}</p>
			)}
		</div>
	);
}

export function UpdateCheckButton() {
	const { t } = useTranslation();
	const checking = useWhatsNew().check.status === "checking";
	return (
		<Button
			variant="outline"
			size="sm"
			aria-disabled={checking || undefined}
			onClick={() => void runUpdateCheck()}
		>
			<RefreshCw />
			{t("whatsNew.check")}
		</Button>
	);
}
