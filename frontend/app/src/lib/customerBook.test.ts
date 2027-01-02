import { beforeEach, describe, expect, it, vi } from "vitest";
import { publishedLists, stampOf } from "../test/lists";
import type { CustomerResponse } from "./api";
import { dueCustomers, EMPTY_BOOK, readCustomerBook } from "./customerBook";

const TODAY = publishedLists("2027-01-01");
const NOW = stampOf(TODAY);
const YESTERDAY = stampOf(publishedLists("2026-12-31"));

const handle = {
	publishedLists: vi.fn(async () => TODAY),
	versionInUse: vi.fn(async (published: typeof TODAY | null) =>
		published === null ? null : stampOf(published),
	),
};
vi.mock("./workstation", () => ({ workstation: async () => handle }));

const customers = [NOW, YESTERDAY, null].map(
	(screened_list_version) => ({ screened_list_version }) as CustomerResponse,
);
vi.mock("./api", () => ({
	apiClient: { listCustomers: async () => customers },
}));

beforeEach(() => vi.clearAllMocks());

describe("the customers and the lists a check would go through now", () => {
	it("are read together, and say who is due", async () => {
		const book = await readCustomerBook();
		expect(book).toEqual({ customers, catalog: TODAY, version: NOW });
		expect(dueCustomers(book)).toBe(2);
	});

	it("with the website out of reach, only who was never checked is sure to be due", async () => {
		handle.publishedLists.mockRejectedValueOnce(new Error("offline"));
		const book = await readCustomerBook();
		expect(book).toEqual({ customers, catalog: null, version: null });
		expect(dueCustomers(book)).toBe(1);
	});

	it("nobody is due before they are read", () => {
		expect(dueCustomers(EMPTY_BOOK)).toBe(0);
	});
});
