// The Settings page starts no check, so it says when one is due and where it
// starts: nobody should have to guess why a customer is not shown as clear.

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomerResponse } from "../lib/api";
import { publishedLists, stampOf } from "../test/lists";
import { SettingsPage } from "./SettingsPage";

const TODAY = publishedLists("2027-01-01");
const NOW = stampOf(TODAY);
const DUE_LINE = /due for a new check/;

const device = { customers: [] as CustomerResponse[] };
const checkedBy = (...stamps: (string | null)[]) =>
	stamps.map(
		(screened_list_version) => ({ screened_list_version }) as CustomerResponse,
	);

vi.mock("../lib/api", () => ({
	apiClient: {
		listCustomers: async () => device.customers,
		getScreeningConfig: async () => ({
			sensitivity: "balanced",
			overrides: {},
		}),
		setScreeningConfig: async () => {
			device.customers = checkedBy(NOW, NOW);
			return { customersScanned: 2, newHits: 0, clearedHits: 0 };
		},
	},
}));
vi.mock("../lib/workstation", () => ({
	workstation: async () => ({
		store: { getSetting: async () => null, setSetting: async () => undefined },
		catalogLists: async () => TODAY,
		publishedLists: async () => TODAY,
		versionInUse: async () => NOW,
		getEnabledLists: async () => TODAY.map(({ id }) => id),
		setEnabledLists: async () => ({
			customersScanned: 0,
			newHits: 0,
			clearedHits: 0,
		}),
	}),
}));

async function openSettings(): Promise<void> {
	render(
		<MemoryRouter>
			<SettingsPage />
		</MemoryRouter>,
	);
	await screen.findByRole("radio", { name: "Balanced" });
}

beforeEach(() => {
	device.customers = checkedBy(NOW, NOW);
});

describe("SettingsPage — when customers are due for a check", () => {
	it("says how many, and where the check starts", async () => {
		device.customers = checkedBy(NOW, null, "OFAC_SDN@2026-12-31");
		await openSettings();
		expect(await screen.findByText(DUE_LINE)).toHaveTextContent(
			"2 customers are due for a new check. It starts when you open your customers.",
		);
		expect(
			screen.getByRole("link", { name: "See your customers" }),
		).toHaveAttribute("href", "/customers");
	});

	it("says so no longer once Apply has checked them", async () => {
		device.customers = checkedBy(NOW, null);
		await openSettings();
		await screen.findByText(DUE_LINE);
		fireEvent.click(screen.getByRole("button", { name: "Apply" }));
		await screen.findByText(/We checked 2 customers again/);
		await waitFor(() => expect(screen.queryByText(DUE_LINE)).toBeNull());
	});
});
