import { useTranslation } from "react-i18next";
import { FeedbackForm } from "@/components/feedback/feedback-form";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cancelFeedback, useFeedback } from "@/lib/feedback";
import { i18nText } from "@/lib/feedback-text";
import { toast } from "@/lib/toast";

export function FeedbackDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
	const { t } = useTranslation();
	const { sending } = useFeedback();
	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (next || sending) return;
				// Форма исчезает не сразу, а отправка отменяется немедленно.
				cancelFeedback();
				onClose();
			}}
		>
			<DialogContent aria-describedby={undefined}>
				<FeedbackForm
					text={i18nText(t)}
					onClose={onClose}
					onSent={() => {
						onClose();
						toast.success(t("feedback.sent"));
					}}
				/>
			</DialogContent>
		</Dialog>
	);
}
