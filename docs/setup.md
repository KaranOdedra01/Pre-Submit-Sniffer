# Pre-Submit Sniffer setup in pictures

## Microsoft Edge

Open [Pre-Submit Sniffer on Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/presubmit-sniffer/agobegaphggjopgjplcmgoobbljkcblm) in desktop Edge. Check that the publisher is **Karan Odedra**, select **Get**, review the prompt and choose **Add extension**. Edge manages updates. No ZIP or Developer mode is needed.

Open **Extensions → Pre-Submit Sniffer → Playground**. Choose **Add sample email**, then **Simulate an early request**. This exercise uses sample data and needs no site access.

If the store says your browser is incompatible, open the link in Microsoft Edge. Check the installed version or remove the store copy at **edge://extensions**. Disable any duplicate unpacked copy before testing. See the [Edge privacy policy](https://karanodedra01.github.io/Pre-Submit-Sniffer/edge-privacy.html).

## Desktop Chrome

Save any reports you need first. For an upgrade, replace the compiled files in the same folder, click **Reload** on the extension card and refresh open tabs. Check that the card shows **1.4.1**. Updating clears session history and resets site modes and rules. Review site grants before resuming monitoring.

Use desktop Chrome. The guide shows the v1.4.1 download, archive layout and Chrome for Testing. Inside the extension, choose **Guide → Setup in pictures** for the activation guide in English, हिन्दी or ગુજરાતી.

## Download and extract

**1.** [Download the ready-to-install v1.4.1 ZIP](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/releases/download/v1.4.1/Pre-Submit-Sniffer-1.4.1.zip). Check the [SHA-256 file](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/releases/download/v1.4.1/Pre-Submit-Sniffer-1.4.1.zip.sha256) before opening the ZIP. GitHub’s **Code → Download ZIP** gives you source files that require a build.

![Download and extract — download](setup/download.png)

**2.** Select the ZIP in Windows File Explorer. Click Extract all, choose a permanent location and click Extract.

![Download and extract — extract](setup/extract.jpg)

**3.** Open the extracted folder. Keep it in place after installation. For a source build, choose the generated **dist** folder. For a standalone bundle, choose **extension**.

![Download and extract — folder](setup/folder.jpg)

## Set up Chrome

**4.** Type chrome://extensions in Chrome’s address bar and press Enter. Turn on Developer mode at the top right.

![Set up Chrome — developer](setup/developer.png)

**5.** Click Load unpacked at the top left.

![Set up Chrome — unpacked](setup/unpacked.png)

**6.** Choose the built folder and click Select Folder. Check for manifest.json, popup.html and service-worker.js together in File Explorer if Chrome hides files.

![Set up Chrome — manifest](setup/manifest.jpg)

**7.** Look for Pre-Submit Sniffer with its switch on. Confirm the card shows **1.4.1** and click **Details**. Your extension ID may differ.

![Set up Chrome — installed](setup/installed.png)

**8.** The illustration shows **Pin to toolbar** switched off. Turn it on to keep the purple shield visible. If it is already on, leave it on.

![Set up Chrome — pin](setup/pin.png)

## Practice offline

**9.** Click the purple shield, then Try a sample. If the welcome panel is closed, choose Playground.

![Practice offline — welcome](setup/welcome.png)

**10.** Keep Email before submit and Monitor selected. Click Add sample email. You do not need to enter your own data.

![Practice offline — practice](setup/practice.png)

**11.** Click Simulate an early request to see what a site might do before you press Submit.

![Practice offline — sample](setup/sample.png)

**12.** Follow the arrow from shop.example to stats.example. This is a simulation. Nothing was sent. Click Close.

![Practice offline — result](setup/result.png)

## Monitor a website

**13.** Open a regular website with a form. Click the shield, read the notice and click Activate on this tab. The example uses a local test page.

![Monitor a website — activate](setup/activate.png)

**14.** Leave Site mode on Monitor. Check for Monitoring Active and Checking requests. Monitor observes supported activity and lets requests continue.

![Monitor a website — monitor](setup/monitor.png)

**15.** Choose Open dashboard below the saved request counts. In this example, monitoring has just started and all three counts are zero.

![Monitor a website — open](setup/open.png)

**16.** Check the website menu. This illustration uses synthetic history. **From** identifies the page and **Tried to send to** identifies the destination of the attempt. Choose the sun or moon to switch themes.

![Monitor a website — dashboard](setup/dashboard.png)

**17.** Under Live activity, select Matches and expand a row. A match cannot confirm that anything arrived.

![Monitor a website — match](setup/match.png)

You can verify the project credit at the bottom of the popup, dashboard or [illustrated guide](setup-preview.png). All three list **Karan Odedra** and **Vishal Nakum**.

## Update later

**18.** For future updates, replace the files in the same extension folder. Open chrome://extensions and click the circular Reload arrow. Refresh the site and activate again.

![Update later — reload](setup/reload.png)
