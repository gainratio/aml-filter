/**
 * The import that is running, and the last one that ran to its end. They are kept
 * above the pages, so that a look at another page neither frees the way for a
 * second import nor loses the rows that were left out. They are never stored:
 * closing or reloading the tab drops them, and the page says so.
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

interface Imports {
	/** True until everybody in the file is saved and checked. */
	readonly isImporting: boolean;
	readonly setIsImporting: (isImporting: boolean) => void;
	readonly lastImport: FinishedImport | null;
	readonly setLastImport: (finished: FinishedImport | null) => void;
}

const ImportsContext = createContext<Imports>({
	isImporting: false,
	setIsImporting: () => undefined,
	lastImport: null,
	setLastImport: () => undefined,
});

export function ImportsProvider({ children }: { children: ReactNode }) {
	const [isImporting, setIsImporting] = useState(false);
	const [lastImport, setLastImport] = useState<FinishedImport | null>(null);
	return (
		<ImportsContext.Provider
			value={{ isImporting, setIsImporting, lastImport, setLastImport }}
		>
			{children}
		</ImportsContext.Provider>
	);
}

export function useImports(): Imports {
	return useContext(ImportsContext);
}
