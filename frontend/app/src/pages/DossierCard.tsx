import {
	EMPTY_IDENTIFIERS,
	type Entity,
	type EntityType,
	type Identifiers,
	type Match,
	type MatchReason,
	type MatchScoreSubject,
	type RetrievalChannel,
	type RiskCategory,
	verifyMatchReceipt,
} from "@amlfilter/browser";
import {
	type ReceiptLabels,
	ReceiptPanel,
	type ReceiptStatus,
	useReceiptVerification,
} from "@gainratio/receipt-ui";
import type { TFunction } from "i18next";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { dateInWords } from "../lib/calendarDate";
import { useKeyService } from "../lib/installKeysContext";
import {
	countryName,
	listName,
	reasonLabel,
	riskLabel,
	scoreLabel,
	tierLabel,
} from "../lib/plainLabels";
import { countedReasons, plainExplanation } from "./plainExplanation";

/** The unified view model rendered for a directory entity or scored match. */
export interface Dossier {
	readonly entity_id: string;
	readonly primary_name: string;
	readonly entity_type?: EntityType;
	readonly risk_category: RiskCategory;
	/** The list this entity is on (a stored code such as `UK_OFSI`). */
	readonly source_list: string;
	readonly aliases: ReadonlyArray<string>;
	readonly dob: ReadonlyArray<string>;
	readonly countries: ReadonlyArray<string>;
	readonly nationalities: ReadonlyArray<string>;
	readonly addresses: ReadonlyArray<string>;
	readonly identifiers: Identifiers;
	readonly score?: number;
	readonly explanation?: string;
	readonly reasons?: ReadonlyArray<MatchReason>;
	/** Signed receipt sealing the score and Assay evidence (absent on directory rows). */
	readonly score_receipt?: ScoreReceipt;
	/** Retrieval channels that reached a scored match — context, never a score term. */
	readonly retrieved_via?: ReadonlyArray<RetrievalChannel>;
}

/** The signed receipt a scored match carries. */
type ScoreReceipt = NonNullable<Match["score_receipt"]>;

export function dossierFromEntity(entity: Entity): Dossier {
	return {
		entity_id: entity.entity_id,
		primary_name: entity.primary_name,
		// The signed watchlist wire has no entity type. The engine's PERSON value is
		// a compatibility placeholder, so omitting it avoids mislabelling banks,
		// vessels, and aircraft as people.
		risk_category: entity.risk_category,
		source_list: entity.source_list,
		aliases: entity.aliases.map((alias) => alias.name),
		dob: entity.dob,
		countries: entity.countries,
		nationalities: entity.nationalities ?? [],
		addresses: entity.addresses ?? [],
		identifiers: entity.identifiers ?? EMPTY_IDENTIFIERS,
	};
}

export function dossierFromMatch(match: Match): Dossier {
	return {
		entity_id: match.entity_id,
		primary_name: match.primary_name,
		risk_category: match.risk_category,
		source_list: match.source_list,
		aliases: match.aliases,
		dob: match.dob,
		countries: match.countries,
		nationalities: match.nationalities,
		addresses: match.addresses,
		identifiers: match.identifiers,
		score: match.score,
		explanation: match.explanation,
		reasons: match.reasons,
		// Conditional spread, not `score_receipt: undefined`: under
		// exactOptionalPropertyTypes an absent receipt stays ABSENT.
		...(match.score_receipt !== undefined
			? { score_receipt: match.score_receipt }
			: {}),
		...(match.retrieved_via !== undefined
			? { retrieved_via: match.retrieved_via }
			: {}),
	};
}

function identifierLines(
	identifiers: Identifiers,
	t: TFunction,
): ReadonlyArray<string> {
	const lines = identifiers.passport.map((value) =>
		t("dossier.ids.passport", { value }),
	);
	lines.push(
		...identifiers.national_id.map((value) =>
			t("dossier.ids.nationalId", { value }),
		),
	);
	for (const [label, values] of Object.entries(identifiers.other)) {
		lines.push(...values.map((value) => `${label} ${value}`));
	}
	return lines;
}

/** "14 March 1971". An entry that gives only a year or a month keeps it as it is. */
function birthDate(date: string): string {
	const isDay =
		/^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date));
	return isDay ? dateInWords(date) : date;
}

/**
 * The trust-anchor lifecycle around receipt verification. Every state is
 * RENDERED in "Score proof": saying nothing about the check would read as
 * "this match was never sealed".
 */
type InstallKeyState =
	| { readonly status: "loading" }
	| { readonly status: "unavailable" }
	| { readonly status: "ready"; readonly publicKey: string };

/**
 * The ONLY signer this card trusts: this install's own key, from the same
 * service the engine's sealer signs with. Re-resolved whenever a new receipt
 * arrives AND whenever the key changes (a reset or import, in this tab or
 * another), reset to `loading` — the fail-closed default — while resolving,
 * so a receipt is never judged against a stale key. A failed load (no Worker,
 * the key database held by another tab) lands on `unavailable` (rendered,
 * audit-logged), never on silence.
 */
function useInstallKeyState(
	receipt: ScoreReceipt | undefined,
): InstallKeyState {
	const keys = useKeyService();
	const [state, setState] = useState<InstallKeyState>({ status: "loading" });
	const [generation, setGeneration] = useState(0);
	useEffect(() => keys.onChange(() => setGeneration((g) => g + 1)), [keys]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: generation is an intentional re-fire trigger (the key changed), not read in the body
	useEffect(() => {
		setState({ status: "loading" });
		if (receipt === undefined) {
			return;
		}
		let active = true;
		keys
			.load()
			.then((key) => {
				if (active) {
					setState({ status: "ready", publicKey: key.publicKeyHex });
				}
			})
			.catch((error: unknown) => {
				console.warn("amlfilter.receipt.trust_anchor_load_failed", {
					error: error instanceof Error ? error.message : String(error),
				});
				if (active) {
					setState({ status: "unavailable" });
				}
			});
		return () => {
			active = false;
		};
	}, [receipt, keys, generation]);
	return state;
}

/**
 * Everything a verdict can say: the library's four plus the two app-owned
 * trust-anchor states.
 */
type VerdictStatus = ReceiptStatus | "pending" | "unavailable";

const VERDICT_KEY: Record<VerdictStatus, string> = {
	pending: "dossier.receipt.status.pending",
	unavailable: "dossier.receipt.status.unavailable",
	checking: "dossier.receipt.status.checking",
	verified: "dossier.receipt.status.verified",
	invalid: "dossier.receipt.status.invalid",
	"wrong-key": "dossier.receipt.status.wrongKey",
};

/** Our words for the verdict the library's own panel shows. */
function verdictLabels(t: TFunction): ReceiptLabels {
	return {
		status: {
			checking: { text: t(VERDICT_KEY.checking) },
			verified: { text: t(VERDICT_KEY.verified) },
			invalid: { text: t(VERDICT_KEY.invalid) },
			"wrong-key": { text: t(VERDICT_KEY["wrong-key"]) },
		},
	};
}

/** The verdicts shown outside the library's panel. A good one never is. */
type ChipStatus = Exclude<VerdictStatus, "checking" | "verified">;

const CHIP_ICON: Record<ChipStatus, string> = {
	pending: "…",
	unavailable: "?",
	invalid: "✕",
	"wrong-key": "⚠",
};

interface ReceiptStatusChipProps {
	readonly status: ChipStatus;
	readonly t: TFunction;
}

/**
 * App-rendered status chip: the same accessible markup contract as
 * receipt-ui's StatusPill (live status region, aria-hidden icon + word label —
 * WCAG 1.4.1), for the two states the library doesn't know and for the warning
 * on the card itself.
 */
function ReceiptStatusChip({ status, t }: ReceiptStatusChipProps) {
	return (
		<span className="receipt-status" data-status={status} role="status">
			<span aria-hidden="true" className="receipt-status__icon">
				{CHIP_ICON[status]}
			</span>
			<span className="receipt-status__text">{t(VERDICT_KEY[status])}</span>
		</span>
	);
}

interface SignedByProps {
	readonly receipt: ScoreReceipt;
	readonly publicKey: string;
	readonly t: TFunction;
}

/** A separate component so the verification hook runs unconditionally (rules of hooks). */
function FailedVerdict({ receipt, publicKey, t }: SignedByProps) {
	const status = useReceiptVerification(receipt, publicKey, verifyMatchReceipt);
	return status === "invalid" || status === "wrong-key" ? (
		<ReceiptStatusChip status={status} t={t} />
	) : null;
}

interface ReceiptProps {
	readonly receipt: ScoreReceipt;
	readonly keyState: InstallKeyState;
	readonly t: TFunction;
}

/**
 * The warning on the card itself, only when the score's check did not pass or
 * could not run. A good check stays inside "Score proof", so the first thing on
 * the card is what the list says about this person.
 */
function ReceiptWarning({ receipt, keyState, t }: ReceiptProps) {
	if (keyState.status === "ready") {
		return (
			<FailedVerdict publicKey={keyState.publicKey} receipt={receipt} t={t} />
		);
	}
	return keyState.status === "unavailable" ? (
		<ReceiptStatusChip status="unavailable" t={t} />
	) : null;
}

/** "Score proof": where the check stands, and the signed receipt once it can be judged. */
function ReceiptProof({ receipt, keyState, t }: ReceiptProps) {
	return (
		<details className="match-card__details match-card__receipt">
			<summary>{t("dossier.receipt.summary")}</summary>
			{keyState.status === "ready" ? (
				<ReceiptPanel
					expectedPublicKey={keyState.publicKey}
					labels={verdictLabels(t)}
					receipt={receipt}
					renderPayload={(payload) => (
						<ReceiptSubject payload={payload} t={t} />
					)}
					verify={verifyMatchReceipt}
				/>
			) : (
				<ReceiptStatusChip
					status={keyState.status === "loading" ? "pending" : "unavailable"}
					t={t}
				/>
			)}
		</details>
	);
}

interface ReceiptSubjectProps {
	readonly payload: MatchScoreSubject;
	readonly t: TFunction;
}

/** The sealed subject rows shown inside the receipt panel's payload section. */
function ReceiptSubject({ payload, t }: ReceiptSubjectProps) {
	return (
		<dl className="match-card__signals">
			<div className="match-card__signal">
				<dt>{t("dossier.receipt.sealedScore")}</dt>
				<dd>{`${payload.score.toFixed(3)} (${tierLabel(payload.tier, t)})`}</dd>
			</div>
			<div className="match-card__signal">
				<dt>{t("dossier.receipt.engine")}</dt>
				<dd>{payload.engine_version}</dd>
			</div>
			<div className="match-card__signal">
				<dt>{t("dossier.receipt.watchlist")}</dt>
				<dd>{payload.watchlist_version}</dd>
			</div>
			<div className="match-card__signal">
				<dt>{t("dossier.receipt.inputs")}</dt>
				<dd>
					<code>{payload.inputs_hash}</code>
				</dd>
			</div>
			{payload.assay !== undefined && (
				<>
					<div className="match-card__signal">
						<dt>{t("dossier.receipt.assayMethod")}</dt>
						<dd>{`Assay ${payload.assay.method.version}`}</dd>
					</div>
					<div className="match-card__signal">
						<dt>{t("dossier.receipt.assayInputs")}</dt>
						<dd>
							<code>{payload.assay.inputs_hash}</code>
						</dd>
					</div>
					{payload.assay.components.map((component) => (
						<div className="match-card__signal" key={component.id}>
							<dt>{reasonLabel(component.id, t)}</dt>
							<dd>
								{`${component.raw} × ${component.coefficient ?? 1} = ${component.contribution}`}
							</dd>
						</div>
					))}
				</>
			)}
		</dl>
	);
}

interface FactProps {
	readonly label: string;
	readonly value: string;
}

function Fact({ label, value }: FactProps) {
	return (
		<div className="match-card__fact">
			<dt>{label}</dt>
			<dd>{value}</dd>
		</div>
	);
}

/** Signals whose value is a 0–1 likeness; shown as "N% alike", not a raw float. */
const SIMILARITY_SIGNALS: ReadonlySet<string> = new Set([
	"name_vector",
	"name_sequence",
]);

/** Signals whose value is how far a fact agrees: 1 fully, 0 not at all. */
const FACT_SIGNALS: ReadonlySet<string> = new Set([
	"dob_match",
	"country_match",
]);

/** One reason's value in plain words: a percentage, how far a fact agrees, or
 * the other name that matched. A signal added later keeps the engine's sentence. */
function reasonValue(
	{ signal, value, description }: MatchReason,
	t: TFunction,
): string {
	if (typeof value === "string") {
		return value;
	}
	if (SIMILARITY_SIGNALS.has(signal)) {
		return t("dossier.similarity", { pct: Math.round(value * 100) });
	}
	if (FACT_SIGNALS.has(signal)) {
		const agrees = value === 1 ? "same" : value > 0 ? "partly" : "different";
		return t(`dossier.fact.${agrees}`);
	}
	return description ?? String(value);
}

interface FoundViaProps {
	readonly channels: ReadonlyArray<RetrievalChannel> | undefined;
	readonly t: TFunction<"screen">;
}

/**
 * Which retrieval channels reached this match. Provenance only: phonetic keys
 * widen who gets SCORED, never the score itself — so when pronunciation was
 * the only way in, say so plainly. Stored rows carry no provenance; render
 * nothing rather than guess.
 */
function FoundVia({ channels, t }: FoundViaProps) {
	if (channels === undefined || channels.length === 0) return null;
	const phoneticOnly = channels.length === 1 && channels[0] === "phonetic";
	return (
		<>
			<p className="match-card__via">
				{t("dossier.foundVia.line", {
					channels: channels
						.map((channel) => t(`dossier.foundVia.channels.${channel}`))
						.join(" · "),
				})}
			</p>
			{phoneticOnly && (
				<p className="match-card__via-note">
					{t("dossier.foundVia.phoneticOnly")}
				</p>
			)}
		</>
	);
}

interface DossierCardProps {
	readonly dossier: Dossier;
}

export function DossierCard({ dossier }: DossierCardProps) {
	const { t } = useTranslation("screen");
	const identifiers = identifierLines(dossier.identifiers, t);
	const places = new Set(
		[...dossier.nationalities, ...dossier.countries].map((country) =>
			countryName(country, t),
		),
	);
	const reasons = countedReasons(dossier.reasons ?? []);
	const receipt = dossier.score_receipt;
	const keyState = useInstallKeyState(receipt);
	return (
		<li className="match-card">
			<div className="match-card__head">
				<span className="match-card__name">{dossier.primary_name}</span>
				{dossier.entity_type !== undefined && (
					<span className="match-card__type">{dossier.entity_type}</span>
				)}
				{dossier.score !== undefined && (
					<span className="match-card__rating">
						{t("dossier.score")}{" "}
						<span className="match-card__score">
							{scoreLabel(dossier.score)}
						</span>
					</span>
				)}
				{receipt !== undefined && (
					<ReceiptWarning keyState={keyState} receipt={receipt} t={t} />
				)}
				<span className="match-card__list">
					{listName(dossier.source_list, t)}
				</span>
				<span className="match-card__badge">
					{riskLabel(dossier.risk_category, t)}
				</span>
			</div>

			<dl className="match-card__facts">
				{dossier.aliases.length > 0 && (
					<Fact
						label={t("dossier.facts.aka")}
						value={dossier.aliases.join(", ")}
					/>
				)}
				{dossier.dob.length > 0 && (
					<Fact
						label={t("dossier.facts.dob")}
						value={dossier.dob.map(birthDate).join(", ")}
					/>
				)}
				{places.size > 0 && (
					<Fact
						label={t("dossier.facts.country")}
						value={[...places].join(", ")}
					/>
				)}
				{dossier.addresses.length > 0 && (
					<Fact
						label={t("dossier.facts.address")}
						value={dossier.addresses.join("; ")}
					/>
				)}
				{identifiers.length > 0 && (
					<Fact label={t("dossier.facts.id")} value={identifiers.join(", ")} />
				)}
			</dl>

			{dossier.explanation !== undefined && (
				<p className="match-card__why">
					{plainExplanation(dossier.explanation, t)}
				</p>
			)}
			{reasons.length > 0 && (
				<details className="match-card__details">
					<summary>{t("dossier.whyScore")}</summary>
					<p className="match-card__scale">{t("dossier.scoreScale")}</p>
					<dl className="match-card__signals">
						{reasons.map((reason) => (
							<div className="match-card__signal" key={reason.signal}>
								<dt>{reasonLabel(reason.signal, t)}</dt>
								<dd>{reasonValue(reason, t)}</dd>
							</div>
						))}
					</dl>
					<FoundVia channels={dossier.retrieved_via} t={t} />
				</details>
			)}
			{receipt !== undefined && (
				<ReceiptProof keyState={keyState} receipt={receipt} t={t} />
			)}
		</li>
	);
}
