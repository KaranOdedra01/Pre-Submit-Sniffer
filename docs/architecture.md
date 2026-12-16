# Architecture (M0 Foundation)

This document describes the architecture currently implemented in **M0 (Foundation)**. Planned capabilities from M1–M6 are explicitly excluded until implemented and tested.

## M0 Components

1. **Extension Manifest (`extension/manifest.json`)**
   - Manifest Version 3.
   - Declares `action.default_popup` (`popup.html`) and an ES module background service worker (`service-worker.js`).
   - Requests zero permissions (`"permissions": []`) and zero host permissions.

2. **Popup UI (`extension/src/popup/`)**
   - Built with React, TypeScript (strict), and Tailwind CSS.
   - Sends a `GET_EXTENSION_STATUS` runtime message to the background service worker on mount and validates the response with `isExtensionRuntimeResponse`.
   - Displays service worker connectivity, version, declared permissions, and honest M0 status (monitoring not active).

3. **Background Service Worker (`extension/src/background/service-worker.ts`)**
   - Registers `chrome.runtime.onMessage` synchronously at top-level startup.
   - Validates sender identity (`sender.id === chrome.runtime.id`) and message shape (`isExtensionRuntimeRequest`).
   - Returns an `ExtensionStatusSnapshot` read from `chrome.runtime.getManifest()` without persisting any page or user data.

4. **Shared Contract (`extension/src/shared/`)**
   - `types.ts`: Strict TypeScript interfaces for M0 runtime messages.
   - `validation.ts`: Runtime type guards narrowing `unknown` inputs at the extension message boundary without `any`.

## Trust Boundaries in M0

- **Popup <-> Service Worker:** Internal extension context boundary over `chrome.runtime.sendMessage`. Both sides treat incoming payloads as `unknown` and validate with runtime type guards; the service worker also verifies `sender.id`.
- **Web Pages:** In M0, the extension does not inject scripts into web pages, observe DOM fields, or inspect network traffic.
