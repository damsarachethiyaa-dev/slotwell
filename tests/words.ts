/** Undoes the encoding of a letter, so tests can read it. */
export const plain = (letter: string) =>
  letter.replace(/=\r\n/g, "").replace(/(?:=[0-9A-F]{2})+/g, (code) => Buffer.from(code.replace(/=/g, ""), "hex").toString("utf8"));
