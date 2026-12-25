import { useTranslation } from "react-i18next";
import type { NewsSource } from "@/lib/api";
import { openNewsLink } from "@/lib/news";
import { cn } from "@/lib/utils";

/** Источник текста: первая часть ведёт на статью, вторая — на лицензию. */
export function NewsCreditLine({
	source,
	url,
	className,
}: {
	source: NewsSource;
	/** Статья, откуда текст. */
	url: string | null;
	className?: string;
}) {
	const { t } = useTranslation();
	return (
		<p className={cn("truncate text-xs/4 text-muted-foreground", className)}>
			{`${t("news.source")} `}
			<CreditPart text={source.name} url={url} />
			{source.license && (
				<>
					{", "}
					<CreditPart text={source.license} url={source.licenseUrl} />
				</>
			)}
		</p>
	);
}

function CreditPart({ text, url }: { text: string; url: string | null }) {
	if (!url) return text;
	return (
		<button
			type="button"
			role="link"
			className="rounded-sm underline-offset-2 hover:text-foreground hover:underline"
			onClick={() => openNewsLink(url)}
		>
			{text}
		</button>
	);
}
