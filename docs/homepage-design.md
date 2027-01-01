# Homepage design review

## What the original page did well

The original version explained the use case, kept the ZIP and checksum together, and worked without a login. On a 390px screen the navigation used two rows. On desktop the first load transferred a 76 KB dashboard screenshot before anyone explored the gallery. A pale illustration and the installation controls were competing for attention.

## Two research passes

The first pass covered eight of the ten design questions below. It left the demo and initial download budget unresolved. The second pass focused on those two decisions. These are design criteria for this site. A usability study with real visitors would be needed to measure their experience.

| Question | Decision and basis |
| --- | --- |
| 1. Can a visitor identify the problem quickly? | Lead with a question about submitting a form. Show a fictional email and an early request in one illustration. [Ghostery](https://www.ghostery.com/) also introduces a concrete tracking problem before its full feature set. |
| 2. Is the intended browser and installation method obvious? | Separate the Edge store install from the Chrome Developer mode instructions. [Privacy Badger](https://privacybadger.org/) gives browser compatibility a prominent role. |
| 3. Can visitors distinguish the main action? | Place the [official Edge badge](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/add-ons-badge/) beside the mint Chrome ZIP button. Keep the badge static and link directly to the listing. Move the demo link below both choices. [Raycast](https://www.raycast.com/) puts platform-specific download actions near the product story. |
| 4. Is text legible? | Use dark ink surfaces, white headings and a lighter lavender accent. Check normal text against 4.5:1 and large text against 3:1. [WCAG contrast guidance](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) |
| 5. Can visitors control motion? | Include a keyboard-operable pause button and keep the page static for reduced-motion preferences. [WCAG pause guidance](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html) and [MDN reduced motion](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion) |
| 6. Does motion explain the product? | Move the request dots along paths around the shield and reveal sections once. Stop the loop offscreen. [Animation performance](https://web.dev/articles/animations-guide) and [Intersection Observer](https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API) |
| 7. Can visitors verify a claim? | Link the real screenshots, public code, policy, limits and checksum. Explain what an attempt cannot prove and warn about clearing old data before installing. [Privacy policy](privacy-policy.md) |
| 8. Does the experience work on small screens? | Use a one-row mobile header, a collapsible navigation menu, and large tap targets. Test keyboard focus and dismissal. [WCAG target sizes](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) |
| 9. Can visitors understand a mode before installing? | Offer a three-mode simulation using a fixed address and a reserved example hostname. Model both Warn decisions without reading fields or sending requests. [Linear](https://linear.app/) shows its workflows alongside its explanations. |
| 10. How much needs to load first? | Reserve space for real screenshots, load them lazily, serve one local font and use small SVGs. No framework, third-party requests, analytics, video or animation library. Check initial transfers, layout stability and behavior after scrolling. [Image loading](https://web.dev/articles/browser-level-image-lazy-loading) and [Web Vitals](https://web.dev/articles/vitals) |

## Release gallery

The 1.4.1 gallery uses the weekly dashboard, destination map and investigation views from the extension tests. Check the gallery against the release screenshots and keep the version, structured data, download URLs and checksum link in sync.

## Validation

The first visual pass needed better heading spacing, a mobile line break fix and verification of loading and motion behavior. The next pass caught a CSS specificity problem when switching to reduced motion. The browser checks now cover 19 viewport widths from 320 to 1920 CSS pixels, desktop and mobile automated accessibility scans, keyboard controls, animation pause, reduced motion, tabbed images, the demo and installation answers. Use the release checks in [GitHub publishing](github-publishing.md) for the static page and DOM tests. Inspect the live site after publishing because caches and network conditions can affect actual delivery.
