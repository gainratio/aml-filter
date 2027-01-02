import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useIsChecking, whileChecking } from "./checking";

function Page() {
	return <p>{useIsChecking() ? "checking" : "done"}</p>;
}

/** A check that runs until the test ends it. */
function openCheck() {
	let end!: (outcome?: Error) => void;
	const check = new Promise<void>((resolve, reject) => {
		end = (outcome) => (outcome ? reject(outcome) : resolve());
	});
	return { check: () => check, end };
}

describe("whileChecking", () => {
	it("tells an open page for as long as any check runs", async () => {
		render(<Page />);
		expect(screen.getByText("done")).toBeInTheDocument();

		const [first, second] = [openCheck(), openCheck()];
		await act(async () => {
			void whileChecking(first.check);
			void whileChecking(second.check);
		});
		expect(screen.getByText("checking")).toBeInTheDocument();

		await act(async () => first.end());
		expect(screen.getByText("checking")).toBeInTheDocument();
		await act(async () => second.end());
		expect(screen.getByText("done")).toBeInTheDocument();
	});

	it("is over when the check fails, and the caller hears why", async () => {
		render(<Page />);
		const { check, end } = openCheck();
		await act(async () => {
			const running = whileChecking(check);
			end(new Error("the engine stopped"));
			await expect(running).rejects.toThrow("the engine stopped");
		});
		expect(screen.getByText("done")).toBeInTheDocument();
	});
});
