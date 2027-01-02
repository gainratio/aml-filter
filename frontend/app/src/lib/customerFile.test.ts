import { afterEach, describe, expect, it, vi } from "vitest";
import {
	readCustomerImportBuffer,
	readCustomerImportFile,
} from "./customerFile";

class FakeTransferWorker {
	static last: FakeTransferWorker | null = null;
	readonly listeners = new Map<string, (event: MessageEvent) => void>();
	readonly terminate = vi.fn();

	constructor() {
		FakeTransferWorker.last = this;
	}

	addEventListener(
		type: string,
		listener: (event: MessageEvent) => void,
	): void {
		this.listeners.set(type, listener);
	}

	postMessage(): void {}

	emit(type: string, data?: unknown): void {
		this.listeners.get(type)?.({ data } as MessageEvent);
	}
}

describe("customer file", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		FakeTransferWorker.last = null;
	});

	it("reads legacy XLS bytes and rejects unsupported macro extensions", async () => {
		const xlsx = await import("xlsx");
		const sheet = xlsx.utils.json_to_sheet([
			{ customer_reference: "XLS-1", name: "Legacy" },
		]);
		const workbook = xlsx.utils.book_new();
		xlsx.utils.book_append_sheet(workbook, sheet, "Customers");
		const bytes = xlsx.write(workbook, { bookType: "xls", type: "array" });
		const result = await readCustomerImportBuffer(bytes, "customers.xls");

		expect(result.titles).toEqual(["customer_reference", "name"]);
		expect(result.rows[0]?.cells).toEqual(["XLS-1", "Legacy"]);
		await expect(
			readCustomerImportBuffer(bytes, "customers.xlsm"),
		).rejects.toThrow(/Macro-enabled/);
	});

	it("rejects multi-sheet workbooks and CSV files that are not text", async () => {
		const xlsx = await import("xlsx");
		const workbook = xlsx.utils.book_new();
		xlsx.utils.book_append_sheet(workbook, xlsx.utils.json_to_sheet([]), "One");
		xlsx.utils.book_append_sheet(workbook, xlsx.utils.json_to_sheet([]), "Two");
		const bytes = xlsx.write(workbook, { bookType: "xlsx", type: "array" });
		await expect(
			readCustomerImportBuffer(bytes, "customers.xlsx"),
		).rejects.toThrow(/one worksheet/);
		await expect(
			readCustomerImportBuffer(
				new TextEncoder().encode("a\0b").buffer,
				"customers.csv",
			),
		).rejects.toThrow(/can't read the letters in this file/);
	});

	it("fails closed before parsing an oversized input", async () => {
		const bytes = new Uint8Array(10 * 1024 * 1024 + 1);
		await expect(
			readCustomerImportFile(
				Object.assign(new Blob([bytes]), { name: "customers.csv" }),
			),
		).rejects.toThrow(/10 MB safety limit/);
	});

	it("rejects invalid workbook signatures and excessively wide sheets", async () => {
		const invalid = new TextEncoder().encode("not a workbook").buffer;
		await expect(
			readCustomerImportBuffer(invalid, "customers.xlsx"),
		).rejects.toThrow(/XLSX file signature is invalid/);

		const xlsx = await import("xlsx");
		const wideRow: Record<string, string> = {
			customer_reference: "WIDE-1",
			name: "Wide",
		};
		for (let index = 0; index < 63; index += 1) wideRow[`extra_${index}`] = "x";
		const sheet = xlsx.utils.json_to_sheet([wideRow]);
		const workbook = xlsx.utils.book_new();
		xlsx.utils.book_append_sheet(workbook, sheet, "Customers");
		const bytes = xlsx.write(workbook, { bookType: "xlsx", type: "array" });
		await expect(
			readCustomerImportBuffer(bytes, "customers.xlsx"),
		).rejects.toThrow(/64-column safety limit/);
	});

	it("rejects unsupported extensions, oversized buffers, and bad XLS signatures", async () => {
		await expect(
			readCustomerImportBuffer(new ArrayBuffer(0), "customers.txt"),
		).rejects.toThrow(/\.csv, \.xls, or \.xlsx/);
		await expect(
			readCustomerImportBuffer(new ArrayBuffer(8), "customers.xls"),
		).rejects.toThrow(/XLS file signature is invalid/);
		await expect(
			readCustomerImportBuffer(
				new ArrayBuffer(10 * 1024 * 1024 + 1),
				"customers.xlsx",
			),
		).rejects.toThrow(/10 MB safety limit/);
	});

	it("gives up on a file that takes longer than 30 seconds to read", async () => {
		vi.useFakeTimers();
		vi.stubGlobal("Worker", FakeTransferWorker);
		const never = readCustomerImportFile(
			Object.assign(new Blob(["Reference,Name\n"]), { name: "slow.csv" }),
		);
		const refusal = expect(never).rejects.toThrow(
			"Spreadsheet parsing timed out; the file was not imported",
		);
		await vi.advanceTimersByTimeAsync(30_000);
		await refusal;
		expect(FakeTransferWorker.last?.terminate).toHaveBeenCalledOnce();
	});

	it("rejects worker failures and accepts worker results", async () => {
		vi.stubGlobal("Worker", FakeTransferWorker);
		const file = Object.assign(
			new Blob(["customer_reference,name\nWORKER-1,Worker\n"]),
			{ name: "customers.csv" },
		);
		const success = readCustomerImportFile(file);
		await new Promise((resolve) => setTimeout(resolve, 0));
		const nothing = { titles: [], rows: [], lettersGuessed: false };
		FakeTransferWorker.last?.emit("message", nothing);
		await expect(success).resolves.toEqual(nothing);

		const parserError = readCustomerImportFile(file);
		await new Promise((resolve) => setTimeout(resolve, 0));
		FakeTransferWorker.last?.emit("error");
		await expect(parserError).rejects.toThrow(/parser failed/);

		const messageError = readCustomerImportFile(file);
		await new Promise((resolve) => setTimeout(resolve, 0));
		FakeTransferWorker.last?.emit("messageerror");
		await expect(messageError).rejects.toThrow(/invalid result/);

		const workerPayloadError = readCustomerImportFile(file);
		await new Promise((resolve) => setTimeout(resolve, 0));
		FakeTransferWorker.last?.emit("message", {
			error: "parser payload rejected",
		});
		await expect(workerPayloadError).rejects.toThrow(/payload rejected/);
	});
});
