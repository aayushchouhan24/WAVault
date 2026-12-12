<div align="center">

<img src="public/og.png" alt="WAVault – back up and read WhatsApp chats on PC and Mac" width="720">

# WAVault

**Back up and read your WhatsApp & WhatsApp Business chats on PC and Mac. Free, private, nothing uploaded.**

[![Open the app](https://img.shields.io/badge/Open%20the%20app-wavault.vercel.app-21c063?style=for-the-badge)](https://wavault.vercel.app)
[![Guide](https://img.shields.io/badge/Step--by--step-guide-242626?style=for-the-badge)](https://wavault.vercel.app/guide)

[![License: MIT](https://img.shields.io/badge/license-MIT-green?style=flat-square)](LICENSE)
[![Stars](https://img.shields.io/github/stars/aayushchouhan24/WAVault?style=flat-square)](https://github.com/aayushchouhan24/WAVault/stargazers)
![No server](https://img.shields.io/badge/server-none-21c063?style=flat-square)
![Works on](https://img.shields.io/badge/works%20on-Windows%20%7C%20macOS%20%7C%20Linux-informational?style=flat-square)

</div>

WAVault decrypts WhatsApp's end-to-end encrypted local backups (`.crypt15`) on your own computer and shows them in a familiar chat view: every chat, group, photo, video, voice note and document. There is no server: decryption, storage and search all happen inside the browser tab.

**Use it to:** back up WhatsApp to a PC or Mac · back up WhatsApp Business chats · read a WhatsApp backup on your computer · open or decrypt `msgstore.db.crypt15` · save WhatsApp photos and videos to your computer · keep an offline copy of your chats.

## Quick start

1. In WhatsApp: **Settings → Chats → Chat backup → End-to-end encrypted backup → Turn on → Use 64-digit encryption key**, then tap **Back up**.
2. Open **[wavault.vercel.app](https://wavault.vercel.app)** in Chrome or Edge.
3. Click **+**, plug in the phone (USB debugging on) or pick the copied WhatsApp folder, enter your key, done.

Full walkthrough: **[How to back up WhatsApp chats to your PC or Mac](https://wavault.vercel.app/guide)**.

## Features

- **Two ways in.** Plug the phone in over USB (Chrome/Edge, via WebUSB + ADB), or pick a folder you copied from the phone (any modern browser).
- **Every WhatsApp on the phone.** WhatsApp, WhatsApp Business, Samsung Dual Messenger and other Android user profiles are detected automatically.
- **Media included.** Photos, videos, voice notes, stickers and documents. Later backups copy only new files.
- **Contact names.** Read from the phone's address book over USB, or imported from a `.vcf` file.
- **One-click repeat backups.** Keys can be remembered in the browser, encrypted with a PIN you choose.
- **Familiar dark chat UI.** Chat list, groups, quoted replies, day separators and lazy-loaded history.
- **Saved to a folder on your computer.** In Chrome or Edge, backups go into a folder you pick, so there is no browser size limit and clearing the browser loses nothing. Pick the same folder in Chrome or Edge on any computer to restore.
- **Works on Windows, macOS and Linux.** Chrome and Edge get every feature. Firefox and Safari (version 26 or newer) can import from a folder and keep backups in browser storage.
- **Send to your phone with a QR code.** Scan it and the backup copies straight from the computer to the phone over WebRTC, end-to-end encrypted. No cable, no cloud. A `.wavault` file is the fallback.
- **Installable app. Install WAVault from Chrome or Edge to get its own window and desktop icon. It works offline, and once you pick the backup folder it never asks again.
- **Multiple snapshots. Each backup is kept as its own snapshot, so you can switch between them or delete one.

## How it works

```
phone (.crypt15 + media)
   │  WebUSB/ADB or folder picker
   ▼
browser ── WebCrypto: HKDF-style key derivation + AES-256-GCM decrypt
        ── DecompressionStream: zlib inflate
        ── a folder you pick (File System Access API), or OPFS as a fallback:
           stores databases and media
        ── sql.js (SQLite in WebAssembly): reads msgstore.db / wa.db
```

| Module | Role |
| --- | --- |
| [`src/crypt15.js`](src/crypt15.js) | Parses the `.crypt15` header and decrypts it with your 64-digit key |
| [`src/sources.js`](src/sources.js) | Finds backups in a picked folder or on a USB-connected phone |
| [`src/importer.js`](src/importer.js) | Runs a backup: decrypt, save, contacts, incremental media |
| [`src/store.js`](src/store.js) | Storage: a folder on your computer, or OPFS as a fallback |
| [`src/chatdb.js`](src/chatdb.js) | Queries chats and messages from the decrypted SQLite database |
| [`src/keys.js`](src/keys.js) | PIN-locked key storage (PBKDF2 + AES-GCM) |
| [`src/contacts.js`](src/contacts.js) | vCard parser and phone-number matching |
| [`src/transfer.js`](src/transfer.js) | Encrypted `.wavault` bundle format (AES-256-GCM, 1 MiB frames) |
| [`src/p2p.js`](src/p2p.js) | Live computer-to-phone transfer over WebRTC |
| [`src/main.js`](src/main.js) | The interface: chat list, messages, backup wizard, storage settings |

## Before you start: turn on the 64-digit key

WAVault can only open **end-to-end encrypted** backups. Do this once on the phone, for each WhatsApp you want to back up:

1. WhatsApp → **Settings → Chats → Chat backup**.
2. **End-to-end encrypted backup → Turn on**.
3. Choose **Use 64-digit encryption key instead**, then generate the key. Store it in a password manager.
4. Tap **Back up**.

Ordinary (non end-to-end) backups (`.crypt14`) cannot be opened without root access to the phone, so WAVault does not support them.

## Usage

### Over USB (Chrome or Edge)

1. On the phone, turn on **Developer options → USB debugging**.
2. Open WAVault, click **+**, choose **Phone plugged in by USB**, and pick the phone.
3. Tap **Allow** on the phone's USB debugging prompt.
4. Tick the WhatsApps to back up, enter each key (or your PIN), and start.

Close any desktop `adb` or Android Studio first, because only one program can hold the USB connection at a time. macOS needs no driver. Linux needs a udev rule that gives your user access to the phone (for example the `android-udev-rules` package). Some Windows PCs need the [Google USB Driver](https://developer.android.com/studio/run/win-usb) or the phone maker's driver.

### Where backups are stored

| Browser | Storage | Survives clearing the browser |
| --- | --- | --- |
| Chrome, Edge (Windows, macOS, Linux) | A folder you pick once, for example `Documents/WAVaultBackups` | Yes. Pick the folder again to restore |
| Brave | Same as Chrome after enabling `brave://flags/#file-system-access-api` | Yes, once enabled |
| Firefox, Safari 26+ | Browser storage (OPFS) | No |

The first time you start a backup, a folder window opens: go to **Documents**, click **New folder**, name it `WAVaultBackups` and select it. Every later backup saves there automatically. (Browsers block a website from writing to a fixed path, or to Documents itself, without this one pick.) Any backups already in the browser are copied into that folder. After that, new backups are written there directly. On a new computer or a freshly cleared browser, click the same button and pick the existing folder: every backup reappears. Put the folder on a drive you back up, or in a synced folder.

### Install as an app (recommended)

In Chrome or Edge, click **Install app** on the WAVault start screen, or the install icon in the address bar. WAVault then:

- opens in its own window from the desktop, Start menu or Dock;
- works offline after the first visit;
- keeps permission to your backup folder, so after the one-time pick every backup saves without asking;
- is much less likely to have its storage cleared by the browser.

### Read your chats on your phone

1. On the computer, open a backup and click **Send to phone**, then **Show QR code**.
2. Scan the QR code with the phone's camera and open the link. The backup copies across and opens on the phone.

Keep both devices on the same Wi-Fi for the fastest transfer. If a direct connection is not possible, click **Save as file instead**: WAVault saves an encrypted `.wavault` file and shows a QR code. Move the file to the phone (Quick Share, USB, Google Drive), scan the QR code, and pick the file.

**How it stays private:** the QR code holds a fresh 256-bit key in the part of the link after `#`, which browsers never send to any server. Every byte is encrypted with that key (AES-256-GCM) before it leaves the computer, and travels inside WebRTC's own encrypted channel. The free [PeerJS](https://peerjs.com) server only introduces the two devices; it never sees chat data or the key.

### From a folder (any browser)

1. Connect the phone and open its files: on Windows in File Explorer, on macOS with the free [OpenMTP](https://openmtp.ganeshrvel.com/) app (Google no longer offers Android File Transfer). Go to **Internal storage → Android → media → com.whatsapp** (or `com.whatsapp.w4b`).
2. Copy the **WhatsApp** / **WhatsApp Business** folder to the computer.
3. In WAVault, click **+**, choose **A folder copied from the phone**, and pick that folder.

## Privacy and security

- **No server, no analytics, no tracking.** After the page loads its own files, it makes no network requests, except to the PeerJS introduction server while you use **Send to phone**. The deployed Content-Security-Policy allows only this site and `0.peerjs.com`.
- **Your key never leaves the browser.** If you choose to remember it, it is encrypted with a key derived from your PIN (PBKDF2-SHA256, 600,000 iterations) and kept in `localStorage`. Saved keys stay in the browser, not in the backup folder, so clearing the browser forgets them. Keep the 64-digit key in a password manager.
- **Decrypted chats are stored on this computer only:** in the folder you picked, or in the browser's private storage (OPFS). The folder holds readable chat databases and media, so keep it somewhere private, for example an encrypted drive. Use **Delete this backup** to remove one.
- A short PIN protects against casual access, not against someone who copies your browser profile and guesses the PIN offline. Use a long PIN on shared computers.
- Without a computer folder (Firefox, Safari), clearing site data or running out of space can delete stored backups. Keep the original backup files from the phone as well.

See [SECURITY.md](SECURITY.md) to report a vulnerability.

## Development

Requires Node.js 20.19+ or 22.12+ (the minimum for Vite 8).

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests (crypt15 round trip, vCard parsing)
npm run build    # static site in dist/
npm run preview  # serve dist/ on http://localhost:4173 with the production security headers
npm run check    # tests + build
```

The crypt15 test builds a synthetic encrypted backup with a random key, so it needs no real data. To check against a real file as well:

```bash
node test/crypt15.test.mjs path/to/msgstore.db.crypt15 <64-hex-key> [expected.db]
```

## Deploy

WAVault is a static site. On Vercel, import the repository and keep the defaults (Vite, `npm run build`, output `dist`). [`vercel.json`](vercel.json) adds the security headers. On any other static host, serve `dist/` with the same headers, especially the Content-Security-Policy and `Permissions-Policy: usb=(self)`.

WebUSB only works on HTTPS or `localhost`.

## Limitations

- Android phones only. iPhone backups use a different format. The computer can be Windows, macOS or Linux.
- Read-only: you cannot send messages or restore a backup to the phone.
- Android does not let USB read some separate profiles (for example Samsung Secure Folder or a work profile). Use the folder option for those.
- The computer folder needs Chrome or Edge (File System Access API). Brave has it turned off by default: enable `brave://flags/#file-system-access-api` and restart Brave.
- Times are shown in Indian Standard Time (`Asia/Kolkata`). Change `TZ` in [`src/main.js`](src/main.js) for another zone.
- Some newer message types show as a label (for example "Poll") rather than their full content.

## FAQ

**How do I back up WhatsApp chats to my PC or Mac?**
Turn on the end-to-end encrypted backup with a 64-digit key, open WAVault in Chrome or Edge, connect the phone by USB or pick the copied WhatsApp folder, and enter the key. Chats and media are saved to a folder on your computer.

**Does it work with WhatsApp Business?**
Yes. WhatsApp, WhatsApp Business and Samsung Dual Messenger copies are all supported, each with its own key.

**Are my chats uploaded anywhere?**
No. There is no server. Everything happens in your browser and on your disk.

**Can I open a `.crypt14` backup?**
No. Its key is locked inside the phone and needs root. Turn on the 64-digit key instead.

**Can I transfer WhatsApp to a new phone with this?**
No. WAVault keeps a readable copy on your computer. To move chats to a new phone, use WhatsApp's own **Transfer chats** or a Google Drive restore.

**Does it work with iPhone?**
No, Android phones only. The computer can be Windows, macOS or Linux.

## Credits

Decryption follows the format documented by the open-source [wa-crypt-tools](https://github.com/ElDavoo/wa-crypt-tools) project. USB access uses [Tango (ya-webadb)](https://github.com/yume-chan/ya-webadb), and SQLite runs on [sql.js](https://github.com/sql-js/sql.js).

## Disclaimer

WAVault is an independent project. It is not affiliated with, endorsed by or sponsored by WhatsApp LLC or Meta Platforms, Inc. "WhatsApp" is a trademark of WhatsApp LLC. Use WAVault only with your own backups and your own data.

## ⭐ Star this repo

If WAVault helped you, give it a star. It helps other people find it.

[![GitHub stars](https://img.shields.io/github/stars/aayushchouhan24/WAVault?style=social)](https://github.com/aayushchouhan24/WAVault/stargazers)

---

## 🌟 Author

<table>
  <tr>
    <td align="center">
      <a href="https://github.com/aayushchouhan24">
        <img src="https://gravatar.com/userimage/226260988/f5429ad9b09c533449dab984eb05cdbf.jpeg?size=256" width="100px;" alt="Aayush Chouhan" style="border-radius: 50%;" />
        <br />
        <sub><b>Aayush Chouhan</b></sub>
      </a>
      <br />
      <a href="https://www.instagram.com/aayushchouhan_24/" title="Instagram"><img src="https://img.shields.io/badge/-Instagram-E4405F?style=flat-square&logo=instagram&logoColor=white" /></a>
      <a href="https://www.linkedin.com/in/aayushchouhan24/" title="LinkedIn"><img src="https://img.shields.io/badge/-LinkedIn-0077B5?style=flat-square&logo=linkedin&logoColor=white" /></a>
      <a href="https://github.com/aayushchouhan24" title="GitHub"><img src="https://img.shields.io/badge/-GitHub-181717?style=flat-square&logo=github&logoColor=white" /></a>
    </td>
  </tr>
</table>

---

## 🤝 Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md), then:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

---

## 📄 License

MIT © [Aayush Chouhan](https://github.com/aayushchouhan24). See [LICENSE](LICENSE).

---

<div align="center">

Built with ❤️ using [Vite](https://vite.dev) • [sql.js](https://github.com/sql-js/sql.js) • [Tango ADB](https://github.com/yume-chan/ya-webadb) • Web Crypto

</div>
