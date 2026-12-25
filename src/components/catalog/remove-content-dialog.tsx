import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import { TrashDialog } from "@/components/trash-dialog";
import type { ContentItem } from "@/lib/api";
import { removeContent } from "@/lib/content";
import { formatList } from "@/lib/format";
import { toast } from "@/lib/toast";
import { useInstanceWorlds } from "@/lib/worlds";

/** Сколько миров называем поимённо. */
const NAMED = 3;

export function RemoveContentDialog({
	open,
	onOpenChange,
	title,
	instanceId,
	instanceName,
	items,
	returnFocus,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	title: string;
	instanceId: string;
	instanceName: string;
	items: ContentItem[];
	returnFocus?: RefObject<HTMLElement | null>;
}) {
	const { t } = useTranslation();
	const inWorlds = items.some((item) => item.world);
	const worlds = useInstanceWorlds(inWorlds ? instanceId : null);
	const places = items.map((item) =>
		item.world
			? t("catalog.removeDialog.world", {
					name: worlds?.items.find((w) => w.folder === item.world)?.name || item.world,
				})
			: t("catalog.removeDialog.shared"),
	);
	const named = places.slice(0, NAMED);
	const rest = places.length - named.length;
	const where = rest
		? t("catalog.removeDialog.more", { worlds: named.join(", "), n: rest })
		: formatList(named);
	return (
		<TrashDialog
			open={open}
			onClose={() => onOpenChange(false)}
			title={t("catalog.removeDialog.title", { title, name: instanceName })}
			description={
				inWorlds
					? t("catalog.removeDialog.worlds", { count: places.length, worlds: where })
					: items.map((item) => item.file).join(", ")
			}
			remove={(allowPermanent) => removeContent(instanceId, items, allowPermanent)}
			onRemoved={() => toast(t("catalog.install.removed", { title, name: instanceName }))}
			onCloseAutoFocus={(event) => {
				const target = returnFocus?.current;
				if (!target?.isConnected) return;
				event.preventDefault();
				target.focus();
			}}
		/>
	);
}
