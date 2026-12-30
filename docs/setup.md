# Pre-Submit Sniffer setup in pictures

For a 1.3.2 upgrade, keep the same installation folder, replace its contents with the new compiled files, click Reload on the extension card and refresh open tabs. Check that the card shows 1.3.2. Older local history and site rules are removed. Review site grants before resuming monitoring.

Use Chrome on a computer. The images show Windows and Chrome for Testing. In the extension, open **Guide → Setup in pictures** for the four-step activation guide in English, हिन्दी or ગુજરાતી. Click any screenshot to see it at full size.

## Download and extract

**1.** Use a maintainer-provided versioned ZIP when available. The pictured Code → Download ZIP menu on the source repository downloads source. For that route, install Node 22.18 or a newer 22.x release, extract the repository, and run `npm ci` then `npm run build` from the folder with `package.json`.

![Download and extract — download](setup/download.png)

**2.** Select the ZIP in Windows File Explorer. Click Extract all, choose a permanent location and click Extract.

![Download and extract — extract](setup/extract.jpg)

**3.** Use the extracted versioned ZIP folder directly, `dist/` for a source build, or `extension/` for the prebuilt standalone bundle pictured below. Keep this folder in place.

![Download and extract — folder](setup/folder.jpg)

## Set up Chrome

**4.** Type chrome://extensions in Chrome’s address bar and press Enter. Turn on Developer mode at the top right.

![Set up Chrome — developer](setup/developer.png)

**5.** Click Load unpacked at the top left.

![Set up Chrome — unpacked](setup/unpacked.png)

**6.** Choose the built folder and click Select Folder. Check for manifest.json, popup.html and service-worker.js together in File Explorer if Chrome hides files.

![Set up Chrome — manifest](setup/manifest.jpg)

**7.** Look for Pre-Submit Sniffer with its switch on. Click Details. Your version and ID may differ.

![Set up Chrome — installed](setup/installed.png)

**8.** Turn on Pin to toolbar so the purple shield stays visible. If it is already on, leave it on.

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

## Update later

**18.** For future updates, replace the files in the same extension folder. Open chrome://extensions and click the circular Reload arrow. Refresh the site and activate again.

![Update later — reload](setup/reload.png)
