# Publish Pre-Submit Sniffer on GitHub

[Installation and setup screenshots for friends](setup.md)

## First upload

1. Sign in and [create a repository](https://github.com/new). Use **Pre-Submit-Sniffer**, choose **Public** if anyone should be able to download it, and leave the initial README, license and .gitignore unselected.
2. On the empty repository page, click **uploading an existing file**. If there are already files, use **Add file → Upload files**.
3. Open **GitHub-Upload-0.26.0** on your computer. Drag its three entries **README.md**, **docs** and **extension** onto the upload page. Keep the folders intact. Do not upload the parent folder, a ZIP file, or the entire development workspace.
4. Check that the README is at the top level and that **extension/manifest.json** exists. Commit the files to the main branch.
5. Visit the repository in a signed-out window to confirm it is public. Download a fresh ZIP from **Code → Download ZIP** and follow the README. Send friends the repository URL.

Suggested repository description

> A local Chrome extension that shows when sites try to send matching form data before you submit. Includes offline practice, tracker labels and privacy reports in English, Hindi and Gujarati.

Suggested topics include `chrome-extension`, `privacy`, `manifest-v3`, `form-privacy` and `browser-extension`.

## Message for friends

> Open my GitHub link on a computer. Click Code → Download ZIP and extract it. Keep the extension folder somewhere permanent. Go to chrome://extensions in Chrome, enable Developer mode, choose Load unpacked and select the extension folder. Click the purple shield and try the offline sample. Updates are manual.

## Optional versioned release

Use **Releases → Draft a new release**. Create the tag **v0.26.0** on the uploaded commit. Use **Pre-Submit Sniffer 0.26.0** as the title. Attach **Pre-Submit-Sniffer-0.26.0.zip** as an asset. Its manifest is at the root, so tell friends to select the extracted folder directly when installing this asset. The automatic GitHub ZIP instead contains the repository with an **extension** subfolder.

## Future updates

Run `npm run package:github` in the development workspace with dependencies installed. It creates a fresh versioned folder and adds a numeric suffix if one exists. Publish the new contents together, removing obsolete hashed assets from the prior version. Keep the source project separately. The upload folder contains compiled code and documentation, not the editable TypeScript project.

If reporting a problem publicly, use synthetic examples and omit personal addresses, browsing records and detailed exports.

[GitHub upload instructions](https://docs.github.com/en/repositories/working-with-files/managing-files/adding-a-file-to-a-repository) · [GitHub release instructions](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository) · [Chrome unpacked installation](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
