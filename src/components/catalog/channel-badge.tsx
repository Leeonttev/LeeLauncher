import { useTranslation } from "react-i18next";
import type { VersionChannel } from "@/lib/api";

/** Только у беты и альфы: обычная версия пометки не требует. */
export function ChannelBadge({ channel }: { channel: VersionChannel }) {
	const { t } = useTranslation();
	if (channel === "release") return null;
	return (
		<span className="inline-flex h-5 shrink-0 items-center rounded-sm bg-warning-soft px-1.5 text-xs font-medium text-warning">
			{t(`project.versions.chip.${channel}`)}
		</span>
	);
}
