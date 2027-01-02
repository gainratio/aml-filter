import { describe, expect, it } from "vitest";
import { readProof, sealProof } from "./proof";

describe("the proof of a finished check", () => {
	it("is written with the rule that made it, and read back as the lists alone", () => {
		expect(sealProof("OFAC_SDN@v1|UN@v2")).toBe("OFAC_SDN@v1|UN@v2#names-2");
		expect(readProof("OFAC_SDN@v1|UN@v2#names-2")).toBe("OFAC_SDN@v1|UN@v2");
	});

	it("keeps a check that searched no list apart from no check at all", () => {
		expect(readProof(sealProof(""))).toBe("");
		expect(readProof(null)).toBeNull();
	});

	it("proves nothing when another rule made it, or a version that wrote no rule", () => {
		expect(readProof("OFAC_SDN@v1#names-1")).toBeNull();
		expect(readProof("OFAC_SDN@v1")).toBeNull();
	});
});
