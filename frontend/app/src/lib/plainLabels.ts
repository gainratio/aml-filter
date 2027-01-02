/**
 * Plain words for the codes the engine and the workstation store.
 *
 * The codes (`UK_OFSI`, `FALSE_POSITIVE`, `name_vector`, …) stay the data
 * contract: the SQLite rows, the CSV/JSON exports, the signed score receipts and
 * the persisted list selection all keep them. What a visitor READS goes through
 * here, so no raw code leaks onto a screen. An unknown code (a list or status
 * added later) falls back to something printable, never to a blank.
 */
import type { TFunction } from "i18next";

/** A translator bound to the `common` namespace (or any t that can reach it). */
type Translate = TFunction<"common"> | TFunction;

function lookup(
	t: Translate,
	group: string,
	code: string,
	fallback: string,
): string {
	const key = `common:labels.${group}.${code}`;
	const text = (t as TFunction)(key, { defaultValue: "" });
	return text.length > 0 && text !== key ? text : fallback;
}

/** A list's plain name; the catalog title, then the id, for a list we don't know. */
export function listName(id: string, t: Translate, title?: string): string {
	return lookup(t, "lists", id, title ?? id);
}

/** The country or body alone ("US"), for sentences that name several lists. */
export function listShortName(
	id: string,
	t: Translate,
	title?: string,
): string {
	return lookup(t, "listShort", id, title ?? id);
}

/** What our copy of a list leaves out; empty for a list we carry whole. */
export function listLimit(id: string, t: Translate): string {
	return lookup(t, "listLimit", id, "");
}

/** A review status or disposition (`PENDING`, `FALSE_POSITIVE`, …) in words. */
export function resolutionLabel(code: string, t: Translate): string {
	return lookup(t, "status", code, code);
}

/** A match strength (`STRONG` / `POSSIBLE` / `WEAK`) in words. */
export function tierLabel(code: string, t: Translate): string {
	return lookup(t, "tier", code, code);
}

/** A score from 0 to 1 the way every page shows it. The signed proof and the
 * saved report keep the exact number, because somebody may check it. */
export function scoreLabel(score: number): string {
	return `${Math.round(score * 100)}%`;
}

/** An audit-trail event (`DETECTED`, `CHANGED`, …) in words. */
export function matchEventLabel(code: string, t: Translate): string {
	return lookup(t, "event", code, code);
}

/** A score signal (`name_vector`, `alias_match`, …) in words. */
export function reasonLabel(signal: string, t: Translate): string {
	return lookup(t, "reason", signal, signal);
}

/** A risk category (`SANCTION`, `PEP`, …) in words. */
export function riskLabel(code: string, t: Translate): string {
	return lookup(t, "risk", code, code);
}

const COUNTRY = new Intl.DisplayNames(["en"], { type: "region" });

/** A country by name. The US and EU lists give codes, the UK and UN lists names. */
export function countryName(code: string, t: Translate): string {
	const name = /^[A-Z]{2}$/.test(code) ? COUNTRY.of(code) : undefined;
	return lookup(t, "country", code, name ?? code);
}

/** A customer's onboarding status (`PENDING_REVIEW`, `ACTIVE`, …) in words. */
export function onboardingLabel(code: string, t: Translate): string {
	return lookup(t, "onboarding", code, code);
}

/** A customer's KYC risk rating (`LOW` / `MEDIUM` / `HIGH`) in words; null is unrated. */
export function kycRiskLabel(code: string | null, t: Translate): string {
	return lookup(t, "kycRisk", code ?? "UNRATED", code ?? "UNRATED");
}

/** A SAR filing lifecycle status (`DRAFT` / `FILED` / `EXPORTED`) in plain words. */
export function sarStatusLabel(code: string, t: Translate): string {
	return lookup(t, "sarStatus", code, code);
}

/** A FinCEN SAR suspicious activity category (`SANCTIONS_HIT`, …) in plain words. */
export function sarActivityLabel(code: string, t: Translate): string {
	return lookup(t, "sarActivity", code, code);
}

/** The workstation's default `onboarded_by` stamp (schema DEFAULT 'local'). */
const LOCAL_ACTOR = "local";

/**
 * Who onboarded a customer. The workstation stamps the internal id `local` when
 * no name was typed; that id is plumbing, so it reads as "no name given".
 */
export function actorLabel(actor: string, t: Translate): string {
	const id = actor.trim();
	return id.length === 0 || id === LOCAL_ACTOR
		? lookup(t, "actor", LOCAL_ACTOR, LOCAL_ACTOR)
		: id;
}
