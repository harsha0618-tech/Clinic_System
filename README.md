# HarshaForge System

Offline-first Windows desktop software for managing day-to-day work at a dental clinic. The application is built with Electron, React, TypeScript, and an encrypted local SQLite database.

> **Project status:** This repository contains an early release (version 0.1.0). Build and automated test commands are available, but the packaged installer, Google authorization, physical printing, backup recovery, and clinic-device workflows still need acceptance checks before real clinic use. Use fictional records during development.

## Features

- Doctor sign-in, password changes, and email-code password recovery.
- Patient registration, visit history, balances, payments, and saved A4 bills. New patient entry supports an optional additional phone number; bills and WhatsApp drafts continue to use the primary phone number.
- Lab orders with lab assignment, expected delivery, and final cost.
- Inventory stock by batch, first-expiry-first dispensing, expiry tracking, and low-stock alerts. Expired batches can be removed from stock from the expiry alert.
- Clinic overview and revenue summaries based on saved records.
- Encrypted local backups, Google Drive backup and restore, and local-file restore.
- Bill logo and a WhatsApp action that opens a prefilled message for staff review.

## Technology

- Electron desktop runtime
- React 19 and TypeScript
- Vite for the renderer build
- SQLite with SQLCipher support via `better-sqlite3-multiple-ciphers`
- Vitest for automated tests
- electron-builder with an NSIS Windows installer

## Requirements

- Windows 10 or later
- Node.js 22 or later
- npm (included with Node.js)
- Git for cloning and contributing

## Getting started

Clone the repository and install dependencies:

```powershell
git clone https://github.com/harsha0618-tech/Clinic_System.git
cd Clinic_System
npm.cmd install
```

Start the development app:

```powershell
npm.cmd run dev
```

The application uses `%APPDATA%\MCR System` for its local application data so it can preserve data created by earlier MCR System installs. Keep this directory private and back it up using the application's encrypted backup workflow.

## Updating a local copy

To update a development checkout, close the app, pull the latest `main` branch, and rebuild:

```powershell
git pull origin main
npm.cmd install
npm.cmd run build
npm.cmd run dev
```

Pushing code to GitHub does not update an already installed Windows app automatically. To update an installed copy, build a new installer with `npm.cmd run package:win`, close the app, then run the new installer. Keep the existing `%APPDATA%\MCR System` folder so its clinic data is preserved. The app automatically adds the optional patient contact column when it next opens its database.

## Commands

| Command | Purpose |
| --- | --- |
| `npm.cmd run dev` | Start the Vite development server and Electron app. |
| `npm.cmd run build` | Type-check and build the renderer and Electron main process. |
| `npm.cmd test` | Run the automated test suite once. |
| `npm.cmd run test:watch` | Run tests in watch mode. |
| `npm.cmd run preview` | Preview the built renderer in a local browser. |
| `npm.cmd run package:dir` | Build an unpacked Electron app. |
| `npm.cmd run package:win` | Build the Windows NSIS installer in `release/`. |

The configured installer filename is `HarshaForge System Setup 0.1.0.exe` (versioned installer output is generated under `release/` and is not committed to Git).

## Google OAuth configuration

Google Drive backups and Gmail-based recovery require a desktop OAuth client configured in Google Cloud. Keep the OAuth JSON outside this repository. The app looks for a single JSON file in `%LOCALAPPDATA%\MCR Dev Credentials`, or at the path set by `MCR_GOOGLE_OAUTH_FILE`.

For a local development override, copy `.env.example` to `.env` and set the variable to the local credential file path. `.env` and credential JSON files are ignored by Git; never commit them. If the Google consent screen is in testing mode, add each approved clinic Google account as a test user. Packaged credential provisioning is a release task and is not configured by this repository.

## Data protection and safe development

- Patient records and database files belong on the clinic computer and must not be committed or shared as test fixtures.
- Use fictional data while developing and testing.
- Database, backup, token, OAuth JSON, and environment files are excluded by `.gitignore`.
- Local database encryption protects the database at rest; it does not replace operating-system account security or encrypted backups.
- Review a WhatsApp draft in WhatsApp and send it manually. The app does not send messages silently or confirm delivery.

## Restore a clinic backup

On the first-run screen, select **Already have a clinic? Restore a backup** before creating a clinic workspace. Enter the original backup recovery passphrase, then select a Google Drive backup or a local `.mcrbak` file. A successful restore reloads the app and restores the clinic sign-in from the backup. Restoring replaces the current clinic database. Google Drive recovery on a new computer also requires OAuth credentials to be provisioned on that computer; local-file restore does not require Drive access.

## Repository layout

```text
electron/      Electron main process, database, backup, and clinic services
src/           React renderer and application styles
tests/         Database and clinic service tests
public/        Renderer assets
build/         Windows installer icon source
scripts/       Asset generation helpers
```

## Before a clinic release

Run the build and automated tests, launch the packaged installer on the target Windows computer, and verify Google authorization, printer output, Drive backup and restore, local restore, and the clinic workflows. Do not enter real patient records until those checks and clinic acceptance are complete.

## License

This project is currently marked `UNLICENSED` in `package.json`. No permission to reuse, modify, or redistribute the software is granted by this repository. Add a license only when the project owner has chosen its terms.
