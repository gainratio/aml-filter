/**
 * The import that is running, and the last one that ran to its end. They are kept
 * above the pages, so that a look at another page neither frees the way for a
 * second import nor loses the rows that were left out or the way to undo it.
 * They are never stored: closing or reloading the tab drops them, and the page
 * says so.
 */
import { createContext, type ReactNode, useContext, useState } from "react";
import type { UndoneImport } from "./api";
import type { CustomerSheet } from "./customerFile";
import type { ImportPlan } from "./customerImport";

export interface FinishedImport {
	readonly fileName: string;
	readonly sheet: CustomerSheet;
	readonly plan: ImportPlan;
	/** False when the customers are saved, but the check against the lists failed. */
	readonly isChecked: boolean;
	/** Whom it saved, so that the import can be undone. */
	readonly customerIds: ReadonlyArray<string>;
	/** What undoing it did; null as long as nobody has. */
	readonly undone: UndoneImport | null;
}

interface Imports {
	/** True until everybody in the file is saved and checked, or taken out again. */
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
