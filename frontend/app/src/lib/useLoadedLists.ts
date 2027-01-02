/**
 * The lists the engine has loaded right now and every list the website offers:
 * what a customer's last check is compared with before the row may say "No
 * matches". Empty until the engine has booted; the hook waits for that boot
 * (shared and memoized with the workstation gate) and then reads them.
 */
import { useCallback, useEffect, useState } from "react";
import { useIsChecking } from "./checking";
import type { ListsInUse } from "./customerScreening";
import { workstation } from "./workstation";

export interface LoadedLists extends ListsInUse {
	/** False when the last look for newer lists got no answer from the website. */
	readonly reachedWebsite: boolean;
	/** Read them again (after a reload, a list change, or a re-screen). */
	readonly refresh: () => Promise<void>;
}

const NOT_LOADED: Omit<LoadedLists, "refresh" | "checking"> = {
	version: null,
	catalog: null,
	failed: false,
	reachedWebsite: true,
};

export function useLoadedLists(): LoadedLists {
	const [lists, setLists] = useState(NOT_LOADED);
	const checking = useIsChecking();

	const refresh = useCallback(async () => {
		try {
			const handle = await workstation();
			// Before the lists are loaded this would download every one of them.
			if (handle.watchlistVersion() === null) return;
			const catalog = await handle.catalogLists().catch(() => null);
			setLists({
				version: handle.watchlistVersion(),
				catalog,
				failed: false,
				reachedWebsite: handle.reachedWebsite(),
			});
		} catch {
			setLists({ ...NOT_LOADED, failed: true });
		}
	}, []);

	useEffect(() => {
		workstation()
			.then((handle) => handle.engineBoot())
			.then(refresh)
			.catch(() => setLists({ ...NOT_LOADED, failed: true }));
	}, [refresh]);

	// Newer lists may have been loaded just before this check.
	useEffect(() => {
		if (checking) void refresh();
	}, [checking, refresh]);

	return { ...lists, checking, refresh };
}
