# Mannequin Mirror: build and study guide

This prototype has two parts you can try separately:

- **Pose editor:** drag points in the front and side views, capture frames, and play a hand-made animation. These XYZ values are manually created unless a compatible position tracker supplies them.
- **Sensor collection:** two MPU6050 sensors send pitch and roll readings from an ESP32 to the server and MySQL. The dashboard charts the number of real sensor rows collected.

The two MPU6050s measure tilt relative to gravity while still. They do **not** directly measure a hand, elbow, or shoulder's XYZ position. The current sketch sends tilt data; it does not drive the 3D pose editor. A position tracker and adapter would be needed for that connection.

## 1. Start the website

1. Install Node.js, then open PowerShell in the `Mannequin Mirror Prototype` folder.
2. Run `npm install`, then `npm start`.
3. Open `http://localhost:3000`. Keep the terminal open while using the website.

You can use the pose editor without a database. Its animation frames are kept in this browser's storage. That storage can be cleared; set up MySQL and use **Save animation** for a database copy. Read the on-screen message to check whether the save succeeded.

## 2. Use the pose editor

The two drawings show the same points in centimeters. Y is height, X is left/right, and Z is depth. In the front view, drag a point to change X and Y. In the side view, drag it to change Z and Y. Choose **Left** or **Right** in the side view to select that side of the body.

Choose a joint by name and enter its coordinates if dragging is difficult. **Keep bone lengths** limits movements; turning it off allows free adjustments. The simplified solver is for experimenting and does not enforce every anatomical constraint. **Reset to neutral pose** resets the current working pose.

To make an animation:

1. Choose **New animation**, name it, and set the frames per second.
2. Arrange a pose and choose **Capture frame**. Change the pose and capture another frame.
3. Select a frame to inspect it. Use **Update selected** to save changes to that frame, or capture a new one to keep both poses. **Discard pose edits** returns to the selected frame.
4. Choose **Play** and then **Stop**. The frame buttons wrap within their panel.
5. Choose **Save animation** to store the sequence in MySQL when connected.

The chart for the selected joint shows its XYZ values over the saved animation frames. The two sensor charts show counts of device readings by scenario and by sensor; they remain empty until real device data is saved. Manually edited poses are not counted as sensor data.

## 3. Set up MySQL

You need a running MySQL 8.0 or later server and a user with permission to create tables and insert, read, update, and delete rows. In PowerShell in the project folder:

```powershell
mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS mannequin_mirror;"
Get-Content -Raw schema.sql | mysql -u root -p mannequin_mirror
Copy-Item .env.example .env
```

The MySQL commands ask for the account's password. If `mysql` is not recognized, use its installed path or run `schema.sql` in MySQL Workbench after selecting `mannequin_mirror`. Open `.env` in a text editor and set `DB_USER`, `DB_PASSWORD`, and the other database values for your installation. Set `DEVICE_API_KEY` to a private value. The sketch must use the same value. Never share `.env` or publish your credentials.

**If you used an earlier database:** back it up first. After running `schema.sql` and setting `.env`, run `npm run migrate` once to update the older foreign-key column names. The migration is intended to retain existing rows and can be rerun, but it has not yet been tested against your database. Do not run it on a database you cannot restore.

Start or restart the server with `npm start`. The website should report that the database is connected. Check `http://localhost:3000/api/status` and look at the server terminal if it is not.

## 4. Wire the two sensors

You need an ESP32 development board, two MPU6050 breakout boards, two momentary pushbuttons, breadboard, jumper wires, and a USB data cable. Disconnect power while wiring. Check the labels and voltage requirements for your specific boards. This setup uses **3.3 V** and common ground. Never connect a 5 V I²C signal to an ESP32 pin.

| Connection | ESP32 | Upper-arm sensor | Forearm sensor |
| --- | --- | --- | --- |
| Power | 3.3 V | VCC | VCC |
| Ground | GND | GND | GND |
| I²C data | GPIO 21 | SDA | SDA |
| I²C clock | GPIO 22 | SCL | SCL |
| Address | GND or 3.3 V | AD0 to GND (0x68) | AD0 to 3.3 V (0x69) |

Connect the capture button between GPIO 18 and GND; connect the calibrate button between GPIO 19 and GND. The sketch enables internal pull-up resistors. Check that the chosen legs of a four-leg button are opposite sides of its switch. Check your breakout boards for I²C pull-ups.

Attach one sensor to the upper arm and one to the forearm, with consistent orientations. Secure them so they cannot shift during a session.

## 5. Upload and test one capture

1. Install Arduino IDE and the **ESP32 by Espressif Systems** board package. Open `arduino/MannequinMirror/MannequinMirror.ino`; select your board and serial port.
2. Set `WIFI_NAME`, `WIFI_PASSWORD`, `SERVER_URL`, `API_KEY`, and `SCENARIO` near the top of the sketch. The API key must match `DEVICE_API_KEY` in `.env`. Use the computer's LAN IP in the server URL, such as `http://192.168.1.10:3000/api/poses`, replacing the example address. `localhost` on the ESP32 means the ESP32 itself. Find the computer's IPv4 address with `ipconfig`.
3. Leave `AUTO_COLLECT` as `false` for the first test. Start MySQL and the Node server; connect the ESP32 and computer to the same accessible network.
4. Upload the sketch and open **Serial Monitor at 115200 baud**. Hold the mannequin still in a repeatable neutral pose and press the calibrate button. Wait for the success message.
5. Move the arm, let it settle, then press the capture button. Check Serial Monitor for a successful save and check the device charts on the website. A successful two-sensor capture creates **two sensor-reading rows**.

For local testing, ordinary HTTP sends the key without encryption; use a trusted network. For an HTTPS cloud URL, the sketch requires the server's trusted root CA certificate in `SERVER_ROOT_CA` and synchronizes its clock before verifying the certificate. Cloud HTTPS, the certificate chain, and the sketch have not been tested on real hardware yet.

## 6. Collect the assignment data

After the single-capture test works, set `AUTO_COLLECT = true`. Set `SCENARIO` to a meaningful short name, upload, calibrate, and let the device collect. To start another scenario, change the name, upload, and calibrate again. For example, hold four different arm poses while the mannequin is still; write down what each label means.

The default interval is about one second, but network failures and delays can slow it down. Watch successful captures in Serial Monitor and the **rows by scenario** chart. With both sensors responding, **625 successful captures produce 1,250 sensor-reading rows**. Four distinct sessions of that size produce 5,000 sensor rows, roughly 10 minutes 25 seconds per session at an uninterrupted one capture per second. Confirm with your instructor that this row-count method meets the rubric. Do not count manually created animation points or failed requests as real sensor rows.

### Lower-cost XYZ tracking ideas

The most affordable experiment is a webcam and six printed, individually identified square markers. For example, the [Logitech C270 webcam](https://www.logitech.com/en-us/shop/p/c270-hd-webcam.960-000694) was listed at $29.99 when checked; an existing webcam costs nothing extra. A computer program could use a calibrated camera and known marker size to estimate each visible marker's XYZ position, then send those positions to the website. [OpenCV's marker documentation](https://docs.opencv.org/5.0/tutorials/objdetect/charuco_diamond_detection/charuco_diamond_detection.html) explains this kind of pose estimation.

This is an experiment, not a finished part of this project. The camera must see each marker; a marker that is tiny, turned away, or hidden can be unreliable or disappear. Its depth estimates and offset from the joint need testing. The camera would connect to the computer, not directly to the ESP32, so keep the two ESP32 sensors for the assignment's Arduino requirement. We would still need to write and test a camera-to-website adapter.

A radio-based option is the [Makerfabs MaUWB ESP32-S3 module](https://www.makerfabs.com/mauwb-esp32s3-uwb-module.html), listed at $54.80 per module when checked. Four reference modules and one moving module would be about $274; four references plus six moving modules would be about $548, before power, shipping, and tax. These modules report distances and are not a ready-to-use XYZ solution: positioning math, calibration, a website adapter, and a non-flat 3D anchor arrangement are needed. The vendor's stated accuracy is on the order of 10 cm, which may be too imprecise for this small mannequin. Test one point before considering a full set; six-point performance is unverified.

## 7. How the code works

```text
MPU6050 sensors → ESP32 → Wi-Fi / HTTP request → Node routes → MySQL
                                                        ↓
                                          dashboard and animation editor
```

- `arduino/MannequinMirror/MannequinMirror.ino` reads and calibrates the sensors, connects to Wi-Fi, and sends a request.
- `server.js` receives requests, checks their data and device key, and sends responses.
- `database.js` reads the database settings and creates a connection pool.
- `model.js` contains the database queries. A transaction saves a pose and its sensor rows together, or rolls the whole save back if one step fails.
- `schema.sql` describes the tables. `migrate-schema.js` updates column names from older project versions.
- `public/index.html`, `public/style.css`, `public/app.js`, and `public/rig.js` provide the page, styling, controls, and simplified skeleton math.

The routes include the dashboard (`GET /`), sensor records (`GET /api/poses`), animation records (`GET /api/animations`), summary counts (`GET /api/reading-summary`), and a device save (`POST /api/poses`). The request carries JSON; the server validates it, writes it, and returns a success or error response.

## 8. Remaining work and troubleshooting

- The actual sensor build, firmware compilation, MySQL round trip, migration, and HTTPS connection need to be tested with your own equipment.
- The assignment also requires a cloud-hosted server, real data collection, an essay or poster/video, and a final presentation. Local browser testing alone does not complete those requirements. Twilio notifications are omitted as requested.
- For the essay, describe the problem, trace one request through Wi-Fi, Node, MySQL and the response, explain your hosting choice, and show the real sensors and dashboard.
- If the database is offline, check that MySQL is running, `.env` is correct, the schema and migration are complete, and the Node server has been restarted.
- If the ESP32 cannot save, check the Wi-Fi, LAN IP, server port, device key, Serial Monitor, and wiring. A 401 response usually means the keys differ.
- If a sensor does not respond, disconnect power and check the 3.3 V, ground, SDA/SCL, and different AD0 connections. Restart after correcting wiring.
- The browser keeps its own animation copy; saving an older copy from another browser may overwrite the database version. Use one browser while testing.
