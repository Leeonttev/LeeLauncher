import { ExternalLink, Globe } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { external } from "@/lib/api";
import { SUPPORT_URL } from "@/lib/app-info";
import { toast } from "@/lib/toast";

export function SupportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
	const { t } = useTranslation();
	const openPage = () => {
		external.open(SUPPORT_URL).then(onClose, () =>
			toast.error(t("common.openLinkFailed"), {
				key: "link:support",
				action: {
					label: t("common.copy"),
					onClick: () => {
						navigator.clipboard
							.writeText(SUPPORT_URL)
							.catch(() => toast.error(t("errors.fallback")));
					},
				},
			}),
		);
	};
	return (
		<Dialog open={open} onOpenChange={(next) => !next && onClose()}>
			<DialogContent
				size={400}
				dismissOutside
				onOpenAutoFocus={(event) => {
					// Фокус на самом окне: Enter сразу после открытия не должен вести в браузер.
					event.preventDefault();
					(event.currentTarget as HTMLElement | null)?.focus();
				}}
			>
				<DialogHeader>
					<DialogTitle>{t("support.title")}</DialogTitle>
					<DialogDescription>{t("support.description")}</DialogDescription>
				</DialogHeader>
				<p className="flex items-start gap-3 text-sm/5">
					<Globe aria-hidden className="mt-0.5 shrink-0 text-muted-foreground" />
					{t("support.browser")}
				</p>
				<DialogFooter>
					<Button onClick={openPage}>
						{t("support.open")}
						<ExternalLink />
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
