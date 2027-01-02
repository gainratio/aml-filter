/**
 * The last import that ran to its end. It is kept above the pages, so that the
 * rows that were left out are still listed after a look at another page. It is
 * never stored: closing or reloading the tab drops it, and the page says so.
 */
import { createContext, type ReactNode, useContext, useState } from "react";
import type { CustomerSheet } from "./customerFile";
import type { ImportPlan } from "./customerImport";

export interface FinishedImport {
	readonly fileName: string;
	readonly sheet: CustomerSheet;
	readonly plan: ImportPlan;
	/** False when the customers are saved, but the check against the lists failed. */
	readonly isChecked: boolean;
}

/** The import, and how to replace it. */
type LastImport = readonly [
	FinishedImport | null,
	(next: FinishedImport | null) => void,
];

const LastImportContext = createContext<LastImport>([null, () => undefined]);

export function LastImportProvider({ children }: { children: ReactNode }) {
	const lastImport = useState<FinishedImport | null>(null);
	return (
		<LastImportContext.Provider value={lastImport}>
			{children}
		</LastImportContext.Provider>
	);
}

export function useLastImport(): LastImport {
	return useContext(LastImportContext);
}
