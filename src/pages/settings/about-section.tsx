import { ChevronRight, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Lockup } from "@/components/brand/identity";
import { UpdateCheckButton, UpdateCheckStatus } from "@/components/updates/update-check";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAppVersion } from "@/hooks/use-app-version";
import { external } from "@/lib/api";
import { APP_AUTHOR, APP_LICENSE, SOURCE_URL } from "@/lib/app-info";
import { openWhatsNew } from "@/lib/settings-nav";
import { SettingsSectionView } from "@/pages/settings/setting-row";

export function AboutSection({ headingId }: { headingId: string }) {
	const { t } = useTranslation();
	const version = useAppVersion();

	const openSource = () => {
		external.open(SOURCE_URL).catch(() => toast.error(t("common.openLinkFailed")));
	};

	return (
		<SettingsSectionView id={headingId} title={t("settings.sections.about.title")}>
			<div className="mt-6 border-t border-border pt-6">
				<Lockup size={28} className="block text-foreground" />
				<p className="mt-4 max-w-prose text-sm">{t("settings.about.tagline")}</p>
				<div className="mt-3 flex items-center gap-1.5 text-[13px]/[18px] text-muted-foreground">
					{version.status === "loading" ? (
						<Skeleton className="h-4 w-24" />
					) : (
						<span>
							{version.status === "ready"
								? t("settings.about.version", { version: version.version })
								: t("whatsNew.versionUnknown")}
						</span>
					)}
					<span aria-hidden>·</span>
					<Button variant="more" size="sm" className="text-[13px]/[18px]" onClick={openWhatsNew}>
						{t("whatsNew.title")}
						<ChevronRight className="size-3.5" />
					</Button>
				</div>
				<dl className="mt-5 grid grid-cols-[120px_1fr] gap-y-2 text-[13px]/[18px]">
					<dt className="text-muted-foreground">{t("settings.about.license")}</dt>
					<dd className="font-medium">{APP_LICENSE}</dd>
					<dt className="text-muted-foreground">{t("settings.about.author")}</dt>
					<dd className="font-medium">{APP_AUTHOR}</dd>
				</dl>
				<div className="mt-6 flex flex-wrap items-center gap-2">
					<UpdateCheckButton />
					<Button variant="outline" size="sm" onClick={openSource}>
						{t("settings.about.sourceCode")}
						<ExternalLink />
					</Button>
				</div>
				<UpdateCheckStatus className="mt-3" />
			</div>
		</SettingsSectionView>
	);
}
