<p align="center"><img src="extension/icons/icon-128.png" width="82" alt=""></p>
<h1 align="center">Pre-Submit Sniffer</h1>
<p align="center"><strong>See when a website tries to send form data before you press Submit.</strong></p>
<p align="center">Chrome desktop · v{{version}} · English · हिन्दी · ગુજરાતી</p>

## Changes in {{version}}

The popup, dashboard and illustrated setup guide now credit both creators, **Karan Odedra** and **Vishal Nakum**, in all three languages. Open the dashboard to review destinations, risk indicators and checks by API. Switch themes with the sun or moon and choose **Aa** for larger text. No additional permissions are required.

Export reports you need before updating. Reloading clears session history and resets site modes and rules. Review site permissions before resuming.

[Release notes and upgrade steps](docs/release-{{version}}.md)

## Install in Chrome

<details>
<summary><strong>Open the step-by-step guide with 18 screenshots</strong></summary>

{{setup}}

</details>

**Quick instructions**

1. At the top of this GitHub page, click **Code → Download ZIP**.
2. Extract the ZIP. Move the **extension** folder to a permanent location on your computer.
3. Type `chrome://extensions` in Chrome’s address bar. Turn on **Developer mode**.
4. Click **Load unpacked**. Select the **extension** folder that contains `manifest.json`.
5. Click **Details** on the Pre-Submit Sniffer card and enable **Pin to toolbar**.

This is a manual GitHub installation. Only install a copy from a maintainer you trust. No account or build tools are needed to run it. If your school or employer disables Developer mode, ask your administrator.

**हिन्दी** — ZIP निकालें। Chrome में `chrome://extensions` खोलें। **Developer mode** चालू करें। **Load unpacked** में **extension** फ़ोल्डर चुनें।

**ગુજરાતી** — ZIP ખોલીને ફાઇલો બહાર કાઢો. Chrome માં `chrome://extensions` ખોલો. **Developer mode** ચાલુ કરો. **Load unpacked** માં **extension** ફોલ્ડર પસંદ કરો.

## Try it in 30 seconds

Open the purple shield and select **Try a sample** or **Playground**. Add the sample email, simulate an early request and switch to **Warn**. Choose **Cancel** or **Allow once**. The playground sends nothing and leaves your real history and settings alone.

<p align="center"><img src="docs/playground.png" width="440" alt="Offline example showing a simulated email request to an analytics address"></p>

## Use it on a website

Open a form, click the shield and select **Activate on this tab**. Start in **Monitor**. Choose **Open dashboard** to see the website, destination, timing and matching data category. Use test data when experimenting.

| Mode | What happens |
| --- | --- |
| Monitor | Shows supported attempts without interfering. |
| Warn | Asks before supported matching fetch, XHR and sendBeacon calls unless a destination rule decides. |
| Strict | Tries to stop those calls unless an allow rule applies. This can disrupt a site. |

A script reading a field does not prove it sent the value. A matching request does not prove it arrived. A tracker label identifies a listed address. Pages can hide or misreport activity.

### Explore the dashboard

- **Learn** has four interactive lessons with feedback. [Preview a lesson](docs/learning.png)
- **Website reports** and **Data flow map** show where requests were directed.
- **Save report** creates a filtered JSON download or opens Chrome’s print dialog for PDF. [Preview a report](docs/export.png)

### Privacy and permissions

Activation uses temporary tab access and local scripts. Persistent access is optional per site. The page monitor can inspect private request text. Activity expires on access after 24 hours by default or at session end. Exports default to daily totals and must be deleted separately. Clear it under **Your history**. Review addresses and times before sharing an export.

[Privacy policy](docs/privacy-policy.md) · [Detection limits](docs/detection-limitations.md) · [Tracker list](docs/tracker-list.md)

### Update or remove

GitHub copies require manual updates. Download and extract the latest copy. Replace the contents of the original **extension** folder with the new files, keeping the same folder path. Open `chrome://extensions`, click **Reload** on the extension card, refresh open pages and reactivate monitoring. To uninstall, click **Remove**. Downloaded reports remain on your computer.

**Manifest missing?** Extract the ZIP first. Open the extracted project and select its **extension** subfolder. The folder you select must contain `manifest.json` directly.

---

Created and managed by **Karan Odedra** and **Vishal Nakum**.
