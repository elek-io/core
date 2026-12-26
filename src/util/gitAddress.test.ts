import { describe, expect, it } from 'vitest';
import { addressCredential } from './gitAddress.js';

/**
 * Which part of an address Core calls a credential, which its own refusal
 * goes by and which a host masking an address reads instead of its own rule.
 */
describe('addressCredential', function () {
  const carried: Array<[label: string, address: string, value: string]> = [
    [
      'the whole userinfo of an https address, where git takes a token',
      'https://anna:ghp_secret@github.com/acme/dealer-theme.git',
      'anna:ghp_secret',
    ],
    [
      'a token alone under https',
      'https://ghp_secret@github.com/acme/dealer-theme.git',
      'ghp_secret',
    ],
    [
      'a user alone under http',
      'http://anna@git.example.test/acme/dealer-theme.git',
      'anna',
    ],
    [
      'the userinfo of a scheme spelled in capitals',
      'HTTPS://anna@github.com/acme/dealer-theme.git',
      'anna',
    ],
    [
      'the password alone under ssh, where the user is the login name',
      'ssh://anna:ghp_secret@github.com/acme/dealer-theme.git',
      'ghp_secret',
    ],
    [
      'the password alone under git',
      'git://anna:ghp_secret@git.example.test/acme/dealer-theme.git',
      'ghp_secret',
    ],
    [
      'a password up to the last at sign, so one holding an at sign goes whole',
      'https://anna:p@ssw0rd@github.com/acme/dealer-theme.git',
      'anna:p@ssw0rd',
    ],
    [
      'a credential holding a space, which free-text masking does not find',
      'https://anna:b c@github.com/acme/dealer-theme.git',
      'anna:b c',
    ],
    [
      'an empty userinfo under https, which is a part that is there',
      'https://@github.com/acme/dealer-theme.git',
      '',
    ],
    [
      'an empty password under ssh',
      'ssh://anna:@github.com/acme/dealer-theme.git',
      '',
    ],
    [
      'the userinfo of an https address whitespace leads, as a field passes it',
      '  https://anna:ghp_secret@github.com/acme/dealer-theme.git',
      'anna:ghp_secret',
    ],
    [
      'the password of an ssh address whitespace leads',
      '\t ssh://anna:ghp_secret@github.com/acme/dealer-theme.git',
      'ghp_secret',
    ],
  ];
  for (const [label, address, value] of carried) {
    it(`finds ${label}`, function () {
      const credential = addressCredential(address);

      expect(credential?.value).toEqual(value);
      // `start` places the value, so a mask put there replaces it exactly
      expect(
        address.slice(
          credential?.start ?? 0,
          (credential?.start ?? 0) + value.length
        )
      ).toEqual(value);
    });
  }

  const none: Array<[label: string, address: string]> = [
    ['a user alone under ssh, which is the login name', 'ssh://git@host/x.git'],
    ['a user alone under git', 'git://git@host/x.git'],
    ['a user alone under a scheme nobody knows', 'bzr+ssh://anna@host/x.git'],
    ['the SSH shorthand, which carries no scheme', 'git@github.com:acme/x.git'],
    ['an address with no userinfo at all', 'https://github.com/acme/x.git'],
    ['an at sign in a query string', 'https://host/x.git?from=a@b'],
    ['an at sign in the path', 'https://host/acme@2/x.git'],
    ['a host with a port, whose colon is no password', 'ssh://host:2222/x.git'],
    ['an absolute path on this machine', '/srv/themes/dealer-theme.git'],
    ['a Windows path, whose drive letter is no scheme', 'C:\\themes\\x.git'],
    ['an empty address', ''],
  ];
  for (const [label, address] of none) {
    it(`finds none in ${label}`, function () {
      expect(addressCredential(address)).toBeNull();
    });
  }
});
