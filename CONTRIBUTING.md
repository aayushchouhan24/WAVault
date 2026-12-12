# Contributing to WAVault

Thanks for helping! A few rules keep the project small and private.

## Setup

```bash
npm install
npm run dev     # http://localhost:5173
npm run check   # tests + production build; run before opening a pull request
```

## Rules

- **Privacy first.** WAVault must never send chat data, keys or PINs off the device. Do not add analytics, remote fonts, CDNs or network calls.
- **No real data.** Never commit backups, keys, phone numbers or chat content, including in tests and screenshots. Use synthetic data like `test/crypt15.test.mjs` does.
- **Keep the Content-Security-Policy strict.** No inline scripts or `onclick` attributes; use `data-act` buttons (see `src/main.js`).
- **Small dependencies.** Prefer browser APIs over new packages.
- **Tests.** New parsing or crypto logic needs a test in `test/`.

## Reporting bugs

Open an issue with the browser, operating system, phone model and steps to reproduce. For security problems, follow [SECURITY.md](SECURITY.md) instead.
