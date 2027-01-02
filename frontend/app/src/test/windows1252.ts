/**
 * Node 22.13 reads Windows-1252 as Latin-1: the bytes 0x80 to 0x9F come out as
 * control codes, where every browser shows "€" to "Ÿ"
 * (https://github.com/nodejs/node/issues/56542). The unit tests must see what
 * people see, so this puts the right characters there. It changes nothing on a
 * Node that has the fix.
 */
const FIRST_BYTE = 0x80;
const AS_BROWSERS_SHOW_THEM =
	"€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ";

const nativeDecode = TextDecoder.prototype.decode;

TextDecoder.prototype.decode = function (this: TextDecoder, ...input) {
	const text = nativeDecode.apply(this, input);
	if (this.encoding !== "windows-1252") return text;
	return text.replace(/[\u0080-\u009F]/g, (sign) =>
		AS_BROWSERS_SHOW_THEM.charAt(sign.charCodeAt(0) - FIRST_BYTE),
	);
};
