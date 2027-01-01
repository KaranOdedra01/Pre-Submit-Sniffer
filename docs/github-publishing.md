# GitHub release procedure

The main repository contains source. Its automatic source archives require a build. Keep generated files out of the source tree in Git.

## Build and verify

1. Use a clean checkout of the intended commit and Node 22.18 or a newer 22.x release. Run `npm ci` and `npx playwright install chromium --no-shell`. On Linux runners use `npx playwright install --with-deps chromium --no-shell`.
2. Run `npm run release:check`. A successful run writes `release/Pre-Submit-Sniffer-1.4.1.zip` and its `.zip.sha256` companion. Discard earlier files if this run fails. The fast `package:zip` command alone does not run browser tests.
3. The Release checks workflow runs on pull requests, pushes to main and manual dispatch. Wait for both platform jobs and the **compare** job. It recalculates each checksum and compares the inner ZIP bytes. A mismatch fails the workflow even if both platform suites passed. Download the **verified-extension-Linux** or **verified-extension-Windows** artifact for the intended commit. Extract the outer artifact once to find the versioned ZIP and checksum. Keep this pair together.
4. In PowerShell compare `(Get-FileHash .\Pre-Submit-Sniffer-1.4.1.zip -Algorithm SHA256).Hash` with the digest in the companion file. On Linux run `sha256sum -c Pre-Submit-Sniffer-1.4.1.zip.sha256` beside both files. A matching digest checks integrity. Verify the release source and maintainer separately.
5. Extract the versioned ZIP and [test installation](setup.md). Its root must contain the manifest and compiled scripts. Open the popup, dashboard and setup guide. Check that the footers credit Karan Odedra and Vishal Nakum in English, Hindi and Gujarati.

## Diagnosing a comparison failure

Compare the inner ZIPs, since GitHub wraps each upload separately. Check the commit, Node version, lockfile and names of differing entries. Packaging normalizes CRLF and repeated carriage returns before a newline in HTML, the manifest and license notices. It preserves compiled scripts, stylesheets and images byte for byte. The repository pins SVG artwork and the Manrope license to LF in both platform checkouts. Review differences in those files at the build step. Avoid publishing either artifact until the comparison passes.

## Publish when approved

Use [the 1.4.1 notes](release-1.4.1.md) for the release description. Publish the ZIP and checksum before deploying the updated website. Draft a GitHub release targeting the verified commit with the tag `v1.4.1`. Attach both the versioned ZIP and checksum. Include changes, known gaps and upgrade steps. Verify downloads before announcing them. The CI workflow has read-only repository permissions and does not tag, publish or submit to the Chrome Web Store.

For a separate standalone distribution, `npm run package:github` generates a new `GitHub-Upload-1.4.1/` with a user README, documentation and built `extension/`. Keep that folder separate from this source repository.

## Microsoft Edge Add-ons

The [public listing](https://microsoftedge.microsoft.com/addons/detail/presubmit-sniffer/agobegaphggjopgjplcmgoobbljkcblm) is managed separately in Partner Center. Publishing to GitHub does not update the Edge package. Check the live version before announcing an update. Test **Get → Add extension** in desktop Edge and try the offline Playground. Keep the [Edge policy](https://karanodedra01.github.io/Pre-Submit-Sniffer/edge-privacy.html) in `site/edge-privacy.html` when deploying.

Use the unchanged English PNG from [Microsoft’s official badge archive](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/add-ons-badge/) in `site/edge-add-ons.png`. The artwork belongs to Microsoft. Keep the badge linked to the listing and separate from the extension ZIP.

## Updating an unpacked copy

Keep the existing folder path. Replace its contents with the verified build and use **Reload** on the extension card at `chrome://extensions`. Refresh open sites and check monitoring status. Export any required report before updating. Updating ends session history. Monitoring can pause for review when older local data is found. Verify Chrome grants, then restore intended site modes. Detailed exports can identify sites.

## Updating the landing page

In Settings > Pages, keep the source set to GitHub Actions. The github-pages environment permits only the gh-pages branch. The subtree push places `site/.github/workflows/pages.yml` at `.github/workflows/pages.yml` on that branch. Each push there runs **Deploy Pages**. Only the deploy job receives Pages and identity token write access.

When updating action pins, check the nested upload-artifact runtime and checkout. The deploy job submits the artifact ID and a short-lived identity token to the GitHub Pages API, then waits for a successful deployment. Review both jobs for warnings after deployment.

The [public website](https://karanodedra01.github.io/Pre-Submit-Sniffer/) is served from the root of `gh-pages`. Edit `site/` on `main`. For a new version, update both Chrome ZIP buttons, the checksum and release links, the version label and the SoftwareApplication JSON in `site/index.html`. If the branding changes, render `scripts/social-preview.html` at 1200 × 630 CSS pixels and device scale 1 to replace `site/social-preview.png`.

Run `node --test tests/site.test.mjs` and `npm run release:check`. After pushing main, fetch origin and run `git subtree split --prefix site`. In a separate clean worktree based on `origin/gh-pages`, merge the returned commit with `git merge --no-edit <split-commit>`. Check `git diff --exit-code origin/main:site HEAD` before running `git push origin HEAD:gh-pages`. This preserves the separate Edge policy commit in the Pages history. Avoid force pushes. Confirm the Pages deployment succeeded, then check the live preview image, download and sitemap. Social platforms may cache previews.

The [sitemap](https://karanodedra01.github.io/Pre-Submit-Sniffer/sitemap.xml) lists the single canonical page. Section anchors share that URL. The project copy of `robots.txt` documents the intended rules. [Crawlers look for this file at the host root](https://developers.google.com/search/docs/crawling-indexing/robots/create-robots-txt), outside the project directory. The HTML includes its own indexing directives.
