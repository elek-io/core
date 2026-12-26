/**
 * The scheme and the userinfo of an address, up to the last `@` of its
 * authority, which is the one every client reads as the delimiter. Stopping
 * at `/`, `?` and `#` keeps an `@` in a path or a query string out of it.
 *
 * Whitespace before the scheme belongs to the match, so an address that
 * reaches the rule untrimmed, such as the text of a form field, hides no
 * credential.
 */
const ADDRESS_USERINFO = /^(\s*)([\w+.-]+):\/\/([^/?#]*)@/;

/** What of an address is a credential, and where it stands in it. */
export interface AddressCredential {
  /** Empty where the part is there and holds nothing */
  value: string;
  /** Where the value starts in the address, counted in UTF-16 code units */
  start: number;
}

/**
 * Which part of a git address is a credential, or null where it carries
 * none. Core refuses an address this finds one in, so a host that masks an
 * address reads it the same way rather than deriving the rule again.
 *
 * Under http and https the whole userinfo is the credential, because that is
 * where git takes a token. Under every other scheme the password alone is.
 *
 * @see ../../docs/git-and-sync.md
 */
export function addressCredential(address: string): AddressCredential | null {
  const match = ADDRESS_USERINFO.exec(address);
  if (match === null) {
    return null;
  }
  const lead = match[1] ?? '';
  const scheme = (match[2] ?? '').toLowerCase();
  const userinfo = match[3] ?? '';
  // What the whitespace and `scheme://` take up, where the userinfo begins
  const start = lead.length + scheme.length + 3;
  if (scheme === 'http' || scheme === 'https') {
    return { value: userinfo, start };
  }
  const colon = userinfo.indexOf(':');
  if (colon === -1) {
    return null;
  }
  return { value: userinfo.slice(colon + 1), start: start + colon + 1 };
}
