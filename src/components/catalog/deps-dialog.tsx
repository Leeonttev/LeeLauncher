import { ExternalLink } from "lucide-react";
import { useRef, useState, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { ProjectIcon } from "@/components/catalog/project-icon";
import { CancelButton, MainButton, Note } from "@/components/dialog-parts";
import { FadeScroll } from "@/components/fade-scroll";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import type { ManualFile, ProjectHit, ResolveView } from "@/lib/api";
import { SOURCE_NAMES } from "@/lib/catalog";
import { closeDepsDialog, confirmDeps, manualDependencies, useInstallUi } from "@/lib/content-install";

export function DepsDialog() {
	const { t } = useTranslation();
	const { dialog } = useInstallUi();
	const view = dialog.view;
	const confirmRef = useRef<HTMLButtonElement>(null);
	return (
		<Dialog open={dialog.open} onOpenChange={(open) => !open && closeDepsDialog()}>
			<DialogContent
				size={480}
				onOpenAutoFocus={(event) => {
					if (!confirmRef.current) return;
					event.preventDefault();
					confirmRef.current.focus();
				}}
				onCloseAutoFocus={(event) => {
					const target = dialog.returnFocus;
					if (!target?.isConnected) return;
					event.preventDefault();
					target.focus();
				}}
			>
				<DialogHeader>
					<DialogTitle>{t("catalog.deps.title", { title: view?.project.title ?? "" })}</DialogTitle>
					<DialogDescription>{t("catalog.deps.description")}</DialogDescription>
				</DialogHeader>
				{view && <DepsBody key={dialog.session} view={view} confirmRef={confirmRef} />}
			</DialogContent>
		</Dialog>
	);
}

function DepRow({
	hit,
	checked,
	disabled,
	note,
	siteOnly,
	onChange,
}: {
	hit: Pick<ProjectHit, "id" | "iconUrl" | "type" | "title">;
	checked: boolean;
	disabled?: boolean;
	note: string;
	siteOnly?: boolean;
	onChange?: (checked: boolean) => void;
}) {
	const { t } = useTranslation();
	const id = `dep-${hit.id}`;
	return (
		<label
			htmlFor={id}
			className="flex h-13 items-center gap-3 rounded-lg px-3 transition-[background-color] duration-(--duration-fast) has-[button:not(:disabled)]:cursor-pointer has-[button:not(:disabled)]:hover:bg-(--row-hover)"
		>
			<Checkbox
				id={id}
				checked={checked}
				disabled={disabled}
				onCheckedChange={(value) => onChange?.(value === true)}
			/>
			<ProjectIcon url={hit.iconUrl} type={hit.type} size={32} />
			<span className="min-w-0 flex-1">
				<span className="block truncate text-sm/5 font-semibold">{hit.title}</span>
				<span className="block truncate text-[13px]/[18px] text-muted-foreground">{note}</span>
			</span>
			{siteOnly && (
				<span className="flex shrink-0 items-center gap-1.5 text-[13px]/[18px] text-muted-foreground">
					<ExternalLink />
					{t("catalog.deps.siteOnly")}
				</span>
			)}
		</label>
	);
}

function DepsBody({ view, confirmRef }: { view: ResolveView; confirmRef: Ref<HTMLButtonElement> }) {
	const { t } = useTranslation();
	const [optional, setOptional] = useState<string[]>([]);
	const manual = manualDependencies(view);
	const manualIds = new Set(manual.map((file) => file.projectId));
	// Уже стоит из другого каталога или файлом: не скачивается, строка только для сведения.
	const elsewhere = view.installedElsewhere ?? [];
	const elsewhereIds = new Set(elsewhere.map((item) => item.project.id));
	const required = view.required.filter((hit) => !elsewhereIds.has(hit.id));
	const optionalHits = view.optional.filter((hit) => !elsewhereIds.has(hit.id));
	const isManual = (hit: ProjectHit) => hit.siteOnly || manualIds.has(hit.id);
	// Ручные зависимости, которых нет среди обязательных проектов ответа, — отдельными строками.
	const listed = new Set(
		[...view.required, ...view.optional].map((hit) => hit.id).concat([...elsewhereIds]),
	);
	const manualOnly: ManualFile[] = manual.filter((file) => !listed.has(file.projectId));
	const count = 1 + required.length + manualOnly.length + optional.length;

	return (
		<>
			<FadeScroll className="-mx-3 -my-2 max-h-78 min-h-0">
				{required.map((hit) => (
					<DepRow
						key={hit.id}
						hit={hit}
						checked
						disabled
						note={isManual(hit) ? t("catalog.deps.manual") : t("catalog.deps.required")}
						siteOnly={isManual(hit)}
					/>
				))}
				{elsewhere.map((item) => (
					<DepRow
						key={`elsewhere:${item.project.id}`}
						hit={item.project}
						checked
						disabled
						note={
							item.installedFrom
								? t("catalog.deps.installedFrom", {
										source: SOURCE_NAMES[item.installedFrom],
									})
								: t("catalog.deps.installedFile")
						}
					/>
				))}
				{manualOnly.map((file) => (
					<DepRow
						key={`${file.source}:${file.projectId}`}
						hit={{
							id: file.projectId,
							iconUrl: file.iconUrl,
							type: file.type,
							title: file.title,
						}}
						checked
						disabled
						note={t("catalog.deps.manual")}
						siteOnly
					/>
				))}
				{optionalHits.map((hit) => (
					<DepRow
						key={hit.id}
						hit={hit}
						checked={optional.includes(hit.id)}
						note={t("catalog.deps.optional")}
						siteOnly={isManual(hit)}
						onChange={(value) =>
							setOptional((prev) =>
								value ? [...prev, hit.id] : prev.filter((id) => id !== hit.id),
							)
						}
					/>
				))}
			</FadeScroll>
			{(view.conflicts.length > 0 || view.missing.length > 0) && (
				<div className="flex shrink-0 flex-col gap-1.5">
					{view.conflicts.map((item) => (
						<Note key={`${item.world ?? ""}/${item.file}`} tone="warning">
							{t("catalog.deps.conflict", { name: item.project?.title ?? item.file })}
						</Note>
					))}
					{view.missing.map((dep) => (
						<Note key={dep.projectId} tone="warning">
							{dep.title
								? t("catalog.deps.missing", { name: dep.title })
								: t("catalog.deps.missingUnknown")}
						</Note>
					))}
				</div>
			)}
			<DialogFooter>
				<CancelButton onClick={closeDepsDialog}>{t("common.cancel")}</CancelButton>
				<MainButton ref={confirmRef} onClick={() => confirmDeps(optional)}>
					{t("catalog.deps.confirm", { count })}
				</MainButton>
			</DialogFooter>
		</>
	);
}
