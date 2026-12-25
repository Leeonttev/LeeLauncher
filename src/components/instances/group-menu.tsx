import { Pencil, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { MENU_PARTS, type MenuKind } from "@/components/menu-parts";
import { usePendingAction } from "@/hooks/use-pending-action";
import { openGroupDialog } from "@/lib/groups";
import { openCreateInstanceDialog } from "@/lib/instances";

export function GroupMenuContent({
	name,
	kind,
	focusTarget,
}: {
	name: string;
	kind: MenuKind;
	focusTarget: () => HTMLElement | null;
}) {
	const { t } = useTranslation();
	const { defer, onCloseAutoFocus } = usePendingAction();
	const { Content, Item, Separator } = MENU_PARTS[kind];
	const items = (
		<>
			<Item
				className="h-9 gap-2.5 px-2.5"
				onSelect={() => defer(() => openCreateInstanceDialog(focusTarget(), { group: name }))}
			>
				<Plus />
				<span className="flex-1 truncate">{t("groups.createIn")}</span>
			</Item>
			<Item
				className="h-9 gap-2.5 px-2.5"
				onSelect={() =>
					defer(() => openGroupDialog("rename", { group: name, returnFocus: focusTarget() }))
				}
			>
				<Pencil />
				<span className="flex-1 truncate">{t("groups.rename")}</span>
			</Item>
			<Separator />
			<Item
				variant="destructive"
				className="h-9 gap-2.5 px-2.5"
				onSelect={() =>
					defer(() => openGroupDialog("delete", { group: name, returnFocus: focusTarget() }))
				}
			>
				<Trash2 />
				<span className="flex-1 truncate">{t("groups.delete")}</span>
			</Item>
		</>
	);
	return (
		<Content
			className="w-60"
			onCloseAutoFocus={onCloseAutoFocus}
			{...(kind === "dropdown" && { align: "end" })}
		>
			{items}
		</Content>
	);
}
