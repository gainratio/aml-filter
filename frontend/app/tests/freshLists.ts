import type { Page } from "@playwright/test";

/** The day after the committed demo lists were made (19 June 2026). */
const DAY_AFTER_THE_DEMO_LISTS = "2026-06-20T12:00:00Z";

/**
 * Puts the page on a day when the demo lists are fresh. They are committed once,
 * so by today's clock they are months old, and old lists never give an all-clear.
 * Only the date stands still; timers keep running.
 */
export async function onADayWithFreshLists(page: Page): Promise<void> {
	await page.clock.setFixedTime(new Date(DAY_AFTER_THE_DEMO_LISTS));
}
