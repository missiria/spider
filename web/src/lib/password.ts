/** Same rule as the API (auth/password-rule.ts). */
export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{10,72}$/;
export const PASSWORD_HINT =
  "10 to 72 characters, with at least one letter and one digit.";

// no 0/O, 1/l/I: the password is often read out or retyped
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** 16 random characters that satisfy PASSWORD_RULE. */
export function generatePassword(length = 16): string {
  // bytes past the last full multiple are skipped so every character is equally likely
  const limit = 256 - (256 % ALPHABET.length);
  for (;;) {
    let out = "";
    while (out.length < length) {
      for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
        if (b < limit && out.length < length)
          out += ALPHABET[b % ALPHABET.length];
      }
    }
    if (PASSWORD_RULE.test(out)) return out;
  }
}
