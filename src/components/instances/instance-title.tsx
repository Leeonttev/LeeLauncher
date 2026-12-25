import type { Ref } from "react";
import { onLinkKeyDown, stretchedLink } from "@/components/instances/instance-link";
import type { Instance } from "@/lib/api";
import { statusOf, useInstances } from "@/lib/instances";
import { ariaDeleteKey } from "@/lib/platform";
import { instancePath, navigate } from "@/lib/router";
import { titleIfTruncated } from "@/lib/truncate";
import { cn } from "@/lib/utils";

/** Название — ссылка на всю строку. */
export function InstanceTitle({
	instance,
	ref,
	className,
}: {
	instance: Instance;
	ref: Ref<HTMLButtonElement>;
	className?: string;
}) {
	const store = useInstances();
	return (
		<button
			ref={ref}
			type="button"
			data-link={instance.id}
			aria-keyshortcuts={`${ariaDeleteKey} Shift+F10`}
			className={cn("block max-w-full truncate font-semibold", stretchedLink, className)}
			onClick={() => navigate(instancePath(instance.id))}
			onKeyDown={onLinkKeyDown(instance, statusOf(instance, store))}
			onPointerEnter={titleIfTruncated}
		>
			{instance.name}
		</button>
	);
}
