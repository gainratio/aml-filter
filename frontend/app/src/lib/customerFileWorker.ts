import { type FileAnswer, openCustomerFile } from "./customerFile";

const scope = self as unknown as {
	postMessage(answer: FileAnswer): void;
	addEventListener(
		type: "message",
		listener: (event: MessageEvent<File>) => void,
	): void;
};

scope.addEventListener("message", ({ data: file }) => {
	void openCustomerFile(file).then(
		(sheet) => scope.postMessage({ sheet }),
		(refusal: Error) => scope.postMessage({ refusal: refusal.message }),
	);
});
