/**
 * For a page that never needs the engine itself: when customers are due for a
 * check, it starts here, and the page says so for as long as it takes.
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useIsChecking } from "../lib/checking";
import { EngineStatusStrip } from "./WorkstationGate";

interface DueCheckProps {
	/** How many customers are due. */
	readonly due: number;
}

export function DueCheck({ due }: DueCheckProps) {
	const { t } = useTranslation("customers");
	const checking = useIsChecking();
	// Stays once it is there: when the check is over, it says what was found.
	const [needed, setNeeded] = useState(false);
	if (due > 0 && !needed) setNeeded(true);
	if (!needed) return null;
	return (
		<>
			<EngineStatusStrip />
			{checking && due > 0 && (
				<p className="card card-muted text-sm" role="status">
					{t("list.waiting.checking", { count: due })}
				</p>
			)}
		</>
	);
}
