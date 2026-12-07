# Phone test: full-body black markers

This guide describes an **experimental** full-body phone test using black markers on the wood-textured mannequin. The phone attempts to track 14 selected points, show a stick-figure overlay, and send a captured pose to the website over Wi-Fi.

**Current status:** The earlier white-marker right-arm version was installed on the Galaxy S24 Ultra. The black-marker full-body build is an experiment and has not yet been verified on the phone. Tracking, depth accuracy, the real database, and the full phone-to-website connection need testing together. Bluetooth is not implemented; this version uses Wi-Fi. The existing two MPU6050 sensors are separate from the phone camera.

## 1. Prepare the website and database

The website project is in `Mannequin Mirror Prototype` in your GIMM 340 folder. You need Node.js and a running MySQL 8 server. Open PowerShell in that folder and run:

```powershell
npm install
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Open `.env` in a text editor and enter your MySQL host, user, password, and database name. Set `DEVICE_API_KEY` to a private value that you can also type into the phone app. Keep that key and the `.env` file private.

Create the database and run the updated schema. These commands prompt for the MySQL account's password:

```powershell
mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS mannequin_mirror;"
Get-Content -Raw schema.sql | mysql -u root -p mannequin_mirror
```

If the `mysql` command is unavailable, open MySQL Workbench, select the `mannequin_mirror` database, and run `schema.sql`. If this is a database from an earlier version of the project, back it up and follow the migration instructions in `GUIDE.md`. The updated schema adds phone capture tables. Applying it to a real database has not yet been tested here.

Start the server:

```powershell
npm start
```

Keep the terminal open. On the computer, open `http://localhost:3000` and check that the website reports its database is connected. **A phone capture cannot be saved without the database and updated tables.** The app can preview live positions without saving them.

Restart an already-running Node server after updating the website code. The existing phone tables support both the new body packets and older shoulder-relative arm captures; a new schema change is not required for this update.

To find the address the phone needs, run `ipconfig` in another PowerShell window. Find the computer's **IPv4 Address** for the network it is actually using. For example, if it says `192.168.1.10`, the phone app's server address is `http://192.168.1.10:3000`. Replace that example with your own address. `localhost` on the phone means the phone, not your computer.

The phone and computer need to be on the same accessible network for this local test. Guest networks, network isolation, or a firewall can prevent the phone from reaching the server. Plain HTTP does not encrypt the key; use it only on a network you trust. Cloud HTTPS requires separate configuration and testing.

## 2. Build the Android app

Unity project: `D:\Documents\Game design\Mannaquen Mirror Test`.

1. Open the project in Unity. Open `Assets/Scenes/RightArmPhoneTest.unity` when the new scene is available. Wait for any script compilation to finish; check the Console for errors before building.
2. Connect an ARCore-compatible Android phone with a USB **data** cable. Unlock the phone, enable **USB debugging** in Developer Options, and accept the phone's USB-debugging authorization prompt if it appears. Developer mode alone is not the same thing as USB debugging.
3. In Unity, open **File → Build Profiles**, select or add an **Android** profile, and switch to it if necessary. In the scene list, add `RightArmPhoneTest` and ensure it is the scene that will run. Select the connected phone as the run device.
   For a trusted local `http://` server, **Allow downloads over HTTP** is set to **Allowed in Development builds only**. Enable **Development Build** in the Android build profile. A regular release build should use a properly configured HTTPS server instead. The Android cleartext-network policy also needs verification on the device.
4. Choose **Build and Run**, save the APK when Unity asks, and allow Unity to install it. On the phone, open the installed app if it does not start automatically. Allow camera permission and complete any Google Play Services for AR prompt if the phone asks.

To put the app on the home screen, open the app drawer, find **Mannequin Mirror**, then touch and hold its icon and drag it to the home screen. The experimental build also offers **SETTINGS → ADD TO HOME**; Android may ask you to confirm the shortcut. A request is not proof that the shortcut was added.

The phone must support [Google ARCore](https://developers.google.com/ar/devices) and ARCore Depth. An installed Android Build Support module, SDK, NDK, and JDK are also needed. The earlier APK was installed using Android Debug Bridge; Unity’s Build and Run button has not been verified.

### Why pressing Play with Unity Remote is different

Unity Remote displays the Editor's running game and sends basic phone inputs back to the Editor; it is not the Android app installed on your phone. Unity's AR Foundation team has stated that Unity Remote does not supply AR Foundation's device camera and tracking. For this experiment, use an **Android build on the actual phone**, not just Editor Play and Unity Remote. See [Unity Remote documentation](https://docs.unity3d.com/Manual/UnityRemote5.html) and [Unity's AR Foundation discussion](https://discussions.unity.com/t/does-ar-foundation-work-with-unity-remote/737594/15).

If Unity cannot see the phone for Build and Run, try a data-capable cable and another USB port, unlock the phone, check USB debugging and the authorization prompt, then refresh the run-device list. These are checks, not a confirmed diagnosis of your individual phone.

## 3. Prepare and track the markers

1. Place the mannequin against a contrasting, evenly lit surface. Keep the dark markers separated and the entire body visible, especially both knees and feet. Shadows, black clothing, nearby dark objects, and markers touching each other can be mistaken for a point or hide it. Avoid harsh light and deep shadows; the app cannot reliably distinguish every shadow from a black marker.
2. Launch the app and allow camera access. Slowly move the phone around the textured surface for a few seconds to help AR start; then hold it steady with the mannequin's head toward the **top of the screen**. A phone stand can help.
3. Follow the numbered prompts and tap each distinct black marker in this order: **right shoulder, right elbow, right hand; left shoulder, left elbow, left hand; head, neck, spine, pelvis; right knee, right foot, left knee, left foot**. The right and left sides refer to the mannequin's body. Each named point needs its own visible marker; do not use the same mark for two joints. Press **RESET** and start again if the wrong point is selected or tracking is lost.
4. Once all 14 points and usable depth are available, the app attempts to set the pelvis reference automatically. The pelvis's starting position becomes zero, with the phone screen's right/up/depth directions used as the reference axes. Keep the body reference steady during the test; reset to start a new reference.
5. Check that the numbered points and stick-figure lines follow the correct physical joints. For website capture, open **SETTINGS** and enter the server address and private device key. The key is not saved on the phone. A website connection is not required just to test the camera.

There is no marker-diameter field. ARCore supplies an **estimated** depth; a small marker can instead get the depth of the surface behind it. A static phone may need initial camera motion for depth, and depth or marker identity may fail during movement or occlusion. Noisy positions are smoothed, adding a slight delay: move slowly and pause briefly before capturing. Neither accurate XYZ nor full-body tracking is established until physically tested.

The website accepts earlier three-point shoulder-relative captures as well as the new 14-point pelvis-relative format. The full-body packet contains no separate chest or hip points, so those joints stay in the current manually edited pose; they are not claimed as tracked.

## 4. Capture and view a frame

1. When all 14 labels are correct and tracking is ready, press the round **POSE** button on the phone. The app requires every point and a valid depth estimate; missing or ambiguous points must not be saved as zero.
2. Wait for the phone to say the frame was saved. The server stores the 14 estimated points in MySQL. If it reports a connection error, no successful save should be assumed.
3. On the website, look under **Connect the physical model** for **Phone captures**. Select the new capture and click **Use as frame**. New body points are placed relative to the website's current pelvis; older right-arm captures use the shoulder. Untracked joints stay in the current manual pose. They are labeled as phone estimates.
4. Select or name an animation and choose **Save animation** if you want the combined frame stored as part of that animation in MySQL. To continue watching live motion, enable **Follow live positions**; adding a saved phone frame pauses it so the frame does not get overwritten.

The website checks for live updates about four times per second while following. That is a polling target, not a guaranteed phone tracking rate. Live updates stay in server memory; pressing **POSE** is the action that saves a phone capture to the database. An animation frame combines estimated points with untracked joints from the current manual pose.

## 5. Quick troubleshooting

- **Camera is black or waiting for AR:** check camera permission, ARCore compatibility, Google Play Services for AR, lighting, and the Android build. Editor Play through Unity Remote is not the phone's AR session.
- **Device is missing in Unity:** check the USB data cable, phone unlock, USB debugging, authorization prompt, and Android Build Support. If `adb devices` shows `unauthorized`, accept the prompt on the phone; if it shows no device, the USB connection or driver needs attention.
- **Markers are not selected:** keep the black points distinct from the wood, other dark objects and shadows, and follow the 14 prompts. Check that both knees are separately visible. Use **RESET** after a lost or ambiguous point.
- **Waiting for depth or numbers look wrong:** check that the device supports ARCore Depth, improve lighting and move the phone slowly over the textured surface before holding it steady. Thin markers may yield the depth of the surface behind them; try larger visible markers and compare the results to a physical measurement. Reset and select the markers again to recalibrate. These are estimates, not exact positions.
- **Phone cannot connect:** use the computer's LAN IP rather than `localhost`, verify both devices are on the same network, check that the Node server is running and port 3000 is reachable, and check the key. HTTP 401 normally indicates a mismatched key; HTTP 503 can indicate missing server configuration or database tables.
- **Live moves but capture will not save:** confirm that MySQL is running and the updated `schema.sql` was applied. Live preview does not prove the database is connected.
- **A captured phone frame does not appear:** allow a few seconds for the website to refresh, check the phone's save message, and confirm the server terminal shows no database error. Older capture records require the phone tables to exist.

For the message format and endpoint details, see `PHONE_API.md`.
