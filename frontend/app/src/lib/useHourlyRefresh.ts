/**
 * Draw the page again once an hour, and when its tab comes back into view.
 *
 * Every draw works out how old the lists are. Without this, a page that stays
 * open while our website is out of reach would go on vouching for lists that got
 * old in the meantime.
 */
import { useEffect, useReducer } from "react";

/** The limit on a list's age is counted in days, so an hour late is soon enough. */
const REFRESH_MS = 60 * 60 * 1000;

export function useHourlyRefresh(): void {
	const [, refresh] = useReducer((draws: number) => draws + 1, 0);
	useEffect(() => {
		const timer = setInterval(refresh, REFRESH_MS);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, []);
}
