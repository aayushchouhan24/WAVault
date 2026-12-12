# Security policy

WAVault handles private chats and backup keys, so security reports are welcome.

## Reporting a vulnerability

Please report vulnerabilities privately with GitHub's **Report a vulnerability** button (Security tab → Advisories). Do not open a public issue.

> Maintainer note: this button appears only after private vulnerability reporting is turned on in the repository's **Settings → Security**.

Include the steps to reproduce, the browser and version, and the impact. Never include real backup keys or real chat data in a report.

## Scope

In scope:

- Anything that sends chat data, keys or PINs off the device.
- Script injection through message text, contact names or file names.
- Weaknesses in the key vault (`src/keys.js`), the decryption code (`src/crypt15.js`) or the phone transfer (`src/transfer.js`, `src/p2p.js`).
- Gaps in the deployed security headers (`vercel.json`).

Out of scope:

- Someone with access to the unlocked computer or browser profile reading stored backups. This is a documented limit.
- Offline guessing of a short PIN by someone who copied the browser profile. This is also documented.
