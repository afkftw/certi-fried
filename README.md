# Certi-Fried

Nested Markdown notes for Ubuntu, Windows and Android, synced through your own NAS.

## Install

Download from this repository's **Releases** page.

| System | File | How |
| --- | --- | --- |
| Ubuntu | `certi-fried-<version>.deb` | `sudo apt install ./certi-fried-<version>.deb` |
| Windows | `certi-fried-setup-<version>.exe` | Run it. It is not code-signed, so Windows warns the first time |
| Android | `certi-fried-<version>.apk` | Open it on the phone. Android asks once to allow installs from your browser |

After that the app offers new versions itself, in the sidebar and under Settings, Updates. Nothing is downloaded until you agree. On Ubuntu, installing asks for your password. On Android, the new version downloads in the browser and you open it to install.

## Connect your NAS

Make one empty folder for notes, for example `Notes`, and use that same folder on every device.

- **WebDAV (all devices).** Turn on the WebDAV service on the NAS, then in Certi-Fried open Settings and enter the full address including the folder, such as `https://nas.local:5006/home/Notes`. Prefer `https`. If the NAS made its own certificate, Certi-Fried shows its fingerprint and asks once whether to trust it. If that certificate later changes, sync stops and asks again.
- **Mounted share (computers only).** Mount the share as usual, choose "Folder or mounted share" and pick the folder.

Away from home, reach the NAS through its VPN. Notes always work offline and sync later. On Android, syncing happens while the app is open.

### What is on the NAS

```
Notes/
  Work/Projects/Plan.md    a notebook is a folder, a note is a Markdown file
  _attachments/            pictures and files
    _history/              earlier versions of notes, at most 50 for each
  _trash/                  trashed notes
  _inbox/                  drop .md or .txt here to import them into "Inbox"
  _tansu.json              marks the folder; do not delete it
```

You can edit the files with any other Markdown app. If two devices change the same note, both versions are kept. If the folder is suddenly empty, for example because a share is not mounted, sync stops and changes nothing. Sync is not a backup: keep NAS snapshots on. Attachments no longer used by any note are left in place.

## Calendar and daily notes

**Calendar** shows which days have a daily note and what you created each day. "Today's note" on Home, or Ctrl+D, opens the note for today. Daily notes are files such as `Daily/2026-12-31.md`. A note called "Daily note" in the "Templates" notebook is the starting point for each new one.

## Version history

Note menu, Version history. A version is kept at most every ten minutes while you edit, and before a lot of text is removed. Versions sync through the NAS, so another device can bring back what was lost on this one. Deleting a note forever also deletes its versions.

## Save from other apps

**Android:** choose Certi-Fried in any app's Share menu. Text, links, pictures and other files up to 25 MB each become a new note.

**Web clipper (computers):** in Settings, turn on "Accept clips from my browser" and copy the connection code. Get `certi-fried-clipper-<version>.zip` from Releases and add it to the browser:

- **Chrome, Edge, Brave:** unzip it to a folder you keep, open the extensions page, turn on Developer mode, choose "Load unpacked" and pick the folder.
- **Firefox:** open `about:debugging`, This Firefox, "Load Temporary Add-on" and pick the zip. Firefox forgets it when it closes, because it only keeps add-ons signed by Mozilla.

Then click its button and paste the code once. The app must be open. It listens on this computer only, refuses websites, and needs the code for everything.

## IFTTT

**Certi-Fried to other apps.** Needs an IFTTT plan that includes Webhooks.

1. In IFTTT create an applet: If "Webhooks: Receive a web request" with event name `certifried_note`, then your note app's "create note" action. Title = Value1, text = Value2.
2. In Certi-Fried, Settings, IFTTT: paste your Webhooks key, add a rule, press "Send test".

A rule fires when a note is created, edited or gets a tag. It sends a new item each time and does not update what it sent earlier, so the tag rule is the best start.

**Other apps to Certi-Fried.** IFTTT cannot reach into a home network, so choose one:

- Let the applet save a text file to a cloud drive, and let your NAS's cloud-sync tool copy that folder to `Notes/_inbox`.
- Run `bridge/server.mjs` on the NAS and publish it through an HTTPS reverse proxy. This exposes a service to the internet, so use a long random token:
  `docker run -d -p 8787:8787 -e TANSU_TOKEN=... -e TANSU_NOTES=/notes -v /path/to/Notes:/notes -v ./bridge:/app node:24-alpine node /app/server.mjs`
  Applet action "Make a web request": POST, `application/json`, header `Authorization: Bearer <token>`, body `{"title":"...","body":"...","tags":"ifttt","notebook":"Web"}`.

## Build

```
npm ci
npm test              # sync, IFTTT, search
npm run test:app      # drives the real desktop app
npm run clipper       # builds the browser extension into clipper-dist
npm run dist:linux
npm run dist:win
npm run dist:android  # needs JDK 21 and the Android SDK
```

## Release a new version

```
npm version patch     # or minor; commits and tags
git push --follow-tags
```

The tag starts `.github/workflows/release.yml`, which tests, builds for Ubuntu, Windows and Android, tries the Android app on a virtual phone, and publishes only if everything succeeds. Installed apps then offer the update.

The Android app is signed with the key in the repository secrets `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD`. Keep a backup: without that key, installed phones cannot be updated.

`test/update.mjs` checks updating between two locally built packages.
