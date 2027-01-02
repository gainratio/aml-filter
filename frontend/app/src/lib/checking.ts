/**
 * Whether customers are being compared with the lists at this moment, whoever
 * started it. An open page then says so, instead of asking for a check that is
 * already running.
 */
import { useSyncExternalStore } from "react";

let running = 0;
const pages = new Set<() => void>();

function count(change: 1 | -1): void {
	running += change;
	for (const tell of pages) {
		tell();
	}
}

/** Run a check, and let every open page know for as long as it takes. */
export async function whileChecking<T>(check: () => Promise<T>): Promise<T> {
	count(1);
	try {
		return await check();
	} finally {
		count(-1);
	}
}

function subscribe(tell: () => void): () => void {
	pages.add(tell);
	return () => {
		pages.delete(tell);
	};
}

export function useIsChecking(): boolean {
	return useSyncExternalStore(subscribe, () => running > 0);
}
