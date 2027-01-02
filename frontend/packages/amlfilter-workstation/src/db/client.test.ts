import { describe, expect, it } from "vitest";
import { DuplicateReferenceError, NotFoundError } from "../errors";
import type { CustomerRow } from "../types";
import { DbClient, type WorkerLike } from "./client";
import type { DbRequest, DbResponse } from "./protocol";

class FakeWorker implements WorkerLike {
	public readonly requests: DbRequest[] = [];
	readonly #events = new EventTarget();

	public readonly addEventListener: WorkerLike["addEventListener"] = (
		type: string,
		listener: unknown,
	) => this.#events.addEventListener(type, listener as EventListener);

	public postMessage(message: DbRequest): void {
		this.requests.push(message);
	}

	public terminate(): void {}

	public reply(response: DbResponse): void {
		this.#events.dispatchEvent(new MessageEvent("message", { data: response }));
	}

	/** What the page hears when the worker cannot go on. The browser gives no
	 * reason when it could not fetch the worker's file. */
	public stop(reason?: string): void {
		this.#events.dispatchEvent(
			Object.assign(new Event("error"), { message: reason }),
		);
	}
}

function makeCustomerRow(): CustomerRow {
	return {
		customer_id: "c-1",
		customer_reference: "R-1",
		name: "Ann",
		country: null,
		dob: null,
		onboarding_status: "PENDING_REVIEW",
		kyc_risk_rating: null,
		id_documents: [],
		onboarded_by: "local",
		screened_at: null,
		screened_list_version: null,
		matches_left_out: 0,
		created_at: "2026-06-09T00:00:00.000Z",
		updated_at: "2026-06-09T00:00:00.000Z",
	};
}

describe("DbClient", () => {
	it("correlates responses to requests by id", async () => {
		const worker = new FakeWorker();
		const client = new DbClient(worker);
		const openPromise = client.open();
		const listPromise = client.listCustomers();
		const [openReq, listReq] = worker.requests;
		if (openReq === undefined || listReq === undefined) {
			throw new Error("requests missing");
		}
		// Reply out of order — correlation is by id, not arrival order.
		worker.reply({
			ok: true,
			id: listReq.id,
			kind: "listCustomers",
			result: [makeCustomerRow()],
		});
		worker.reply({ ok: true, id: openReq.id, kind: "open", result: 1 });
		await expect(openPromise).resolves.toBe(1);
		await expect(listPromise).resolves.toHaveLength(1);
	});

	it("decodes typed worker errors", async () => {
		const worker = new FakeWorker();
		const client = new DbClient(worker);
		const create = client.createCustomer({
			customer_reference: "R-1",
			name: "Ann",
		});
		const request = worker.requests[0];
		if (request === undefined) throw new Error("request missing");
		worker.reply({
			ok: false,
			id: request.id,
			error: "DUPLICATE_REFERENCE|customer_reference 'R-1' already exists",
		});
		await expect(create).rejects.toBeInstanceOf(DuplicateReferenceError);

		const resolve = client.resolveMatch("m-1", "RESOLVED");
		const second = worker.requests[1];
		if (second === undefined) throw new Error("request missing");
		worker.reply({
			ok: false,
			id: second.id,
			error: "NOT_FOUND|match m-1 not found",
		});
		await expect(resolve).rejects.toBeInstanceOf(NotFoundError);
	});

	it("does not wait for an answer when the worker's file could not be fetched", {
		timeout: 1000,
	}, async () => {
		const worker = new FakeWorker();
		const open = new DbClient(worker).open();

		worker.stop();

		await expect(open).rejects.toThrow(
			"the database worker stopped: its file could not be fetched",
		);
	});

	it("passes on why the worker stopped, if it says so", {
		timeout: 1000,
	}, async () => {
		const worker = new FakeWorker();
		const open = new DbClient(worker).open();

		worker.stop("out of memory");

		await expect(open).rejects.toThrow(
			"the database worker stopped: out of memory",
		);
	});

	it("rejects all in-flight requests on terminate", {
		timeout: 1000,
	}, async () => {
		const worker = new FakeWorker();
		const client = new DbClient(worker);
		// FakeWorker never replies on its own — both calls stay in flight.
		const open = client.open();
		const list = client.listCustomers();
		client.terminate();
		await expect(open).rejects.toThrow(/terminated/);
		await expect(list).rejects.toThrow(/terminated/);
	});

	it("rejects a request issued AFTER terminate (no hang)", {
		timeout: 1000,
	}, async () => {
		const worker = new FakeWorker();
		const client = new DbClient(worker);
		client.terminate();
		// FakeWorker never replies; before the fix this would post to a dead
		// worker and hang forever (the 1000ms timeout would fire).
		await expect(client.open()).rejects.toThrow(/terminated/);
		await expect(client.listCustomers()).rejects.toThrow(/terminated/);
	});

	it("sends a finished check as one request, so nothing can come in between", async () => {
		const worker = new FakeWorker();
		const client = new DbClient(worker);
		const check = {
			customer: makeCustomerRow(),
			settings: { screening_sensitivity: null },
			matches: [],
			leftOut: 25,
			searchedLists: ["OFAC_SDN"],
			listVersion: "OFAC_SDN@v1",
		};
		const promise = client.storeCheck(check);
		expect(worker.requests).toMatchObject([{ kind: "storeCheck", check }]);
		worker.reply({ ok: true, id: 1, kind: "storeCheck", result: null });
		await expect(promise).resolves.toBeNull();
	});

	it("asks for the matches of one customer, or of everybody", async () => {
		const worker = new FakeWorker();
		const client = new DbClient(worker);
		const one = client.listReviewMatches("c-1");
		const all = client.listReviewMatches();
		expect(worker.requests).toMatchObject([
			{ kind: "listReviewMatches", customerId: "c-1" },
			{ kind: "listReviewMatches", customerId: undefined },
		]);
		worker.reply({ ok: true, id: 1, kind: "listReviewMatches", result: [] });
		worker.reply({ ok: true, id: 2, kind: "listReviewMatches", result: [] });
		await expect(Promise.all([one, all])).resolves.toEqual([[], []]);
	});

	it("sends a change of strictness as one request", async () => {
		const worker = new FakeWorker();
		const client = new DbClient(worker);
		const settings = { screening_sensitivity: "strict" };
		const promise = client.saveScreeningSettings(settings);
		expect(worker.requests).toMatchObject([
			{ kind: "saveScreeningSettings", settings },
		]);
		worker.reply({
			ok: true,
			id: 1,
			kind: "saveScreeningSettings",
			result: null,
		});
		await expect(promise).resolves.toBeUndefined();
	});

	it("sends atomic createCustomers as one typed worker request", async () => {
		const worker = new FakeWorker();
		const client = new DbClient(worker);
		const promise = client.createCustomers([
			{ customer_reference: "R-1", name: "Ann" },
		]);
		const request = worker.requests[0];
		if (request === undefined) throw new Error("request missing");
		expect(request.kind).toBe("createCustomers");
		worker.reply({
			ok: true,
			id: request.id,
			kind: "createCustomers",
			result: [makeCustomerRow()],
		});
		await expect(promise).resolves.toHaveLength(1);
	});

	it("asks once for all the customers of an import to be taken out", async () => {
		const worker = new FakeWorker();
		const client = new DbClient(worker);
		const promise = client.deleteUntouched(["c-1", "c-2"]);
		const request = worker.requests[0];
		if (request === undefined) throw new Error("request missing");
		expect(request).toMatchObject({
			kind: "deleteUntouched",
			customerIds: ["c-1", "c-2"],
		});
		worker.reply({
			ok: true,
			id: request.id,
			kind: "deleteUntouched",
			result: 2,
		});
		await expect(promise).resolves.toBe(2);
		expect(worker.requests).toHaveLength(1);
	});

	it("rejects on an unexpected response kind", async () => {
		const worker = new FakeWorker();
		const client = new DbClient(worker);
		const open = client.open();
		const request = worker.requests[0];
		if (request === undefined) throw new Error("request missing");
		worker.reply({
			ok: true,
			id: request.id,
			kind: "listCustomers",
			result: [],
		});
		await expect(open).rejects.toThrow(/unexpected response kind/);
	});
});
