# Browser compatibility checks

## Version 1.4.1

Use the [Microsoft Edge Add-ons listing](https://microsoftedge.microsoft.com/addons/detail/presubmit-sniffer/agobegaphggjopgjplcmgoobbljkcblm) in desktop Edge. Chrome users can [load the release ZIP manually](setup.md#desktop-chrome). The automated browser checks use local builds and do not install from a store.

The UI checks exercise the popup at 418 × 600 and the dashboard at widths down to 320 pixels. They verify the local typeface, activation and decline controls, saved light preference, larger text and reduced-motion behavior. The browser tests check both creator names in each language on the popup, dashboard and setup page. The picture guide is static and uses its own dark theme.

The packaged browser checks include repeated launches of Chromium with the same temporary profile. Synthetic legacy history and site keys must disappear, global review must survive restart, and session-only choices must clear. Incognito is disabled. The bundled guide covers activation in three languages. Manual installation is documented separately in [setup](setup.md).

The 1.3.1 controlled cases cover a leading nonbreaking space with two loopback origins, invalid fetch calls across all three modes, and a locked Request stream. See [test results](test-results.md) for run details.

Build with `npm run build` and install Playwright Chromium as described in the README. The release suite runs a loopback form in a disposable Chromium profile. It uses a restrictive content security policy and an email text field with a [trailing passkey hint](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/autocomplete). It checks a single server receipt, same-origin observed email evidence and absence of the synthetic string from history.

For optional public-page checks, use a machine with the corresponding browsers installed. Close any unrelated work in the test environment. The commands use fresh headless profiles, temporary developer mode and the local build. They never open your existing browser profile.

```sh
npm run test:compatibility -- chrome --live
npm run test:compatibility -- msedge --live
npm run test:compatibility -- chromium --live
```

Omit `--live` to use loopback alone. With it, each browser also visits the Selenium demo form, Wikipedia home page and the repository privacy policy on GitHub. The public pages receive ordinary page loads and can run their own scripts. Tests activate monitoring, check the popup and compare a control or article before and after activation. They focus the public fields without entering or submitting data. The GitHub check verifies that the policy heading is readable without signing in. The tests check for recorded cancellations in Monitor mode.

Live markup, site availability and access restrictions can change. Diagnose a failed page load or missing selector separately from an activation or evidence failure. These smoke checks do not test a real login, passkey exchange, payment, enterprise browser policy or every feature on each platform. Keep public traffic out of CI.
