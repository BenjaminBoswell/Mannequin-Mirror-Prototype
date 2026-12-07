/*
  Mannequin Mirror: two-sensor ESP32 prototype

  Required board package: ESP32 by Espressif Systems (Arduino IDE).
  No extra sensor library is needed. This sketch reads each MPU6050 directly.

  Wire both sensors to 3.3V, GND, GPIO 21 (SDA), and GPIO 22 (SCL).
  Connect the first sensor's AD0 to GND (address 0x68), and the second
  sensor's AD0 to 3.3V (address 0x69). Share ground between all parts.
  Connect one side of each pushbutton to GND: the other side of the capture
  button to GPIO 18 and the calibration button to GPIO 19. The ESP32's
  internal pull-up resistors are enabled in the code.

  Confirm the voltage requirements of your particular MPU6050 breakout board.
  Never connect a 5V I2C signal directly to an ESP32 pin.
*/

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Wire.h>
#include <math.h>
#include <time.h>

// Change these before uploading. Use the computer/server's reachable LAN IP,
// not localhost, when the ESP32 and server are on the same network.
const char* WIFI_NAME = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
const char* SERVER_URL = "http://YOUR_SERVER_IP:3000/api/poses";
// Use the same key as DEVICE_API_KEY in the server's .env file.
const char* API_KEY = "";

// Leave automatic collection off until both sensors and the server work.
// Give each real collection session a different short name before uploading.
const bool AUTO_COLLECT = false;
const char* SCENARIO = "scenario_1";
const unsigned long SAMPLE_INTERVAL_MS = 1000;

// For HTTPS, paste the server's trusted root CA certificate in PEM format.
// An empty value works only for local HTTP; HTTPS never skips verification.
const char* SERVER_ROOT_CA = "";

const int CAPTURE_BUTTON = 18;
const int CALIBRATE_BUTTON = 19;
const byte UPPER_ARM_ADDRESS = 0x68;
const byte FOREARM_ADDRESS = 0x69;
const unsigned long DEBOUNCE_MS = 40;

struct Angles {
  float pitch;
  float roll;
};

Angles upperNeutral = {0, 0};
Angles forearmNeutral = {0, 0};
bool calibrated = false;
unsigned long lastSampleAt = 0;
unsigned long successfulCaptures = 0;

// Each press produces one action, even if the button is held down.
struct Button {
  int pin;
  bool previousReading;
  bool stableReading;
  unsigned long changedAt;
};
Button captureButton = {CAPTURE_BUTTON, HIGH, HIGH, 0};
Button calibrateButton = {CALIBRATE_BUTTON, HIGH, HIGH, 0};

bool pressed(Button &button) {
  bool reading = digitalRead(button.pin);
  unsigned long now = millis();
  if (reading != button.previousReading) button.changedAt = now;
  button.previousReading = reading;
  if (now - button.changedAt >= DEBOUNCE_MS && reading != button.stableReading) {
    button.stableReading = reading;
    return reading == LOW;
  }
  return false;
}

bool wakeSensor(byte address) {
  Wire.beginTransmission(address);
  Wire.write(0x6B); // PWR_MGMT_1 register
  Wire.write(0);    // Wake up the sensor.
  return Wire.endTransmission() == 0;
}

bool readAngles(byte address, Angles &result) {
  Wire.beginTransmission(address);
  Wire.write(0x3B); // First accelerometer register (ACCEL_XOUT_H).
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)address, 6) != 6) return false;

  int16_t x = (int16_t)((Wire.read() << 8) | Wire.read());
  int16_t y = (int16_t)((Wire.read() << 8) | Wire.read());
  int16_t z = (int16_t)((Wire.read() << 8) | Wire.read());
  // A zero vector cannot give a meaningful gravity direction.
  if (x == 0 && y == 0 && z == 0) return false;
  result.pitch = atan2f(-(float)x, sqrtf((float)y * y + (float)z * z)) * 180.0f / PI;
  result.roll = atan2f((float)y, (float)z) * 180.0f / PI;
  return true;
}

// Keep angle differences in a readable -180 to 180 degree range.
float angleDifference(float angle, float neutral) {
  float difference = angle - neutral;
  while (difference > 180) difference -= 360;
  while (difference < -180) difference += 360;
  return difference;
}

void calibrate() {
  Serial.println("Hold the mannequin still in its neutral pose...");
  Angles upper, forearm;
  float upperPitch = 0, forearmPitch = 0;
  float upperRollSin = 0, upperRollCos = 0, forearmRollSin = 0, forearmRollCos = 0;
  const int samples = 20;
  for (int i = 0; i < samples; i++) {
    if (!readAngles(UPPER_ARM_ADDRESS, upper) || !readAngles(FOREARM_ADDRESS, forearm)) {
      Serial.println("Calibration failed: check both sensor connections. Previous calibration retained.");
      return;
    }
    upperPitch += upper.pitch;
    upperRollSin += sinf(upper.roll * PI / 180.0f);
    upperRollCos += cosf(upper.roll * PI / 180.0f);
    forearmPitch += forearm.pitch;
    forearmRollSin += sinf(forearm.roll * PI / 180.0f);
    forearmRollCos += cosf(forearm.roll * PI / 180.0f);
    delay(25);
  }
  // Average roll around a circle so readings near -180 and 180 stay together.
  upperNeutral = {upperPitch / samples, atan2f(upperRollSin, upperRollCos) * 180.0f / PI};
  forearmNeutral = {forearmPitch / samples, atan2f(forearmRollSin, forearmRollCos) * 180.0f / PI};
  calibrated = true;
  lastSampleAt = millis();
  Serial.println("Calibration saved. Press capture after posing the mannequin.");
  if (AUTO_COLLECT) Serial.println("Automatic collection is enabled for this scenario.");
}

bool connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return true;
  Serial.print("Connecting to Wi-Fi");
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  unsigned long started = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - started < 15000) {
    delay(250);
    Serial.print('.');
  }
  Serial.println();
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Wi-Fi connection failed. Check credentials and network; try capture again.");
    return false;
  }
  Serial.print("Connected. ESP32 IP: ");
  Serial.println(WiFi.localIP());
  return true;
}

// Certificate checks need the correct date. Obtain it from a time server.
bool syncClock() {
  if (time(nullptr) > 1700000000) return true;
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  unsigned long started = millis();
  while (time(nullptr) <= 1700000000 && millis() - started < 10000) delay(100);
  if (time(nullptr) > 1700000000) return true;
  Serial.println("Could not set the clock for HTTPS. Check internet/NTP access.");
  return false;
}

// Escape a short scenario name so quotes and backslashes cannot break JSON.
String jsonText(const char* text) {
  String result;
  while (*text) {
    char character = *text++;
    if (character == '"' || character == '\\') result += '\\';
    if (character >= 32) result += character;
  }
  return result;
}

void capturePose() {
  if (!calibrated) {
    Serial.println("Calibrate first: hold the mannequin still and press the calibration button.");
    return;
  }
  Angles upper, forearm;
  if (!readAngles(UPPER_ARM_ADDRESS, upper) || !readAngles(FOREARM_ADDRESS, forearm)) {
    Serial.println("Capture failed: cannot read both sensors. Check wiring and retry.");
    return;
  }
  upper.pitch = angleDifference(upper.pitch, upperNeutral.pitch);
  upper.roll = angleDifference(upper.roll, upperNeutral.roll);
  forearm.pitch = angleDifference(forearm.pitch, forearmNeutral.pitch);
  forearm.roll = angleDifference(forearm.roll, forearmNeutral.roll);

  // Build a small JSON object. Values are relative tilt angles, in degrees.
  String body = "{\"source\":\"device\",\"label\":\"" + jsonText(SCENARIO) + "\",\"sensors\":[";
  body += "{\"name\":\"upper_arm\",\"pitch\":" + String(upper.pitch, 2);
  body += ",\"roll\":" + String(upper.roll, 2) + "},";
  body += "{\"name\":\"forearm\",\"pitch\":" + String(forearm.pitch, 2);
  body += ",\"roll\":" + String(forearm.roll, 2) + "}]}";

  if (!connectWiFi()) return;
  WiFiClient client;
  WiFiClientSecure secureClient;
  HTTPClient http;
  http.setTimeout(5000);
  http.setConnectTimeout(5000);
  bool started;
  if (String(SERVER_URL).startsWith("https://")) {
    if (SERVER_ROOT_CA[0] == '\0') {
      Serial.println("HTTPS needs the server's trusted root CA certificate in SERVER_ROOT_CA.");
      return;
    }
    if (!syncClock()) return;
    secureClient.setCACert(SERVER_ROOT_CA);
    started = http.begin(secureClient, SERVER_URL);
  } else {
    started = http.begin(client, SERVER_URL);
  }
  if (!started) {
    Serial.println("Could not start HTTP request. Check SERVER_URL.");
    return;
  }
  http.addHeader("Content-Type", "application/json");
  if (API_KEY[0] != '\0') http.addHeader("X-Device-Key", API_KEY);
  int status = http.POST(body);
  if (status >= 200 && status < 300) {
    successfulCaptures++;
    Serial.printf("Pose saved. Successful captures this session: %lu\n", successfulCaptures);
  } else if (status > 0) {
    Serial.printf("Server rejected capture (HTTP %d): ", status);
    Serial.println(http.getString());
  } else {
    Serial.printf("Could not reach server: %s\n", http.errorToString(status).c_str());
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  pinMode(CAPTURE_BUTTON, INPUT_PULLUP);
  pinMode(CALIBRATE_BUTTON, INPUT_PULLUP);
  Wire.begin(21, 22);
  // A disconnected sensor can be retried after fixing its wiring and restarting.
  bool upperReady = wakeSensor(UPPER_ARM_ADDRESS);
  bool forearmReady = wakeSensor(FOREARM_ADDRESS);
  if (!upperReady || !forearmReady) Serial.println("A sensor did not respond. Check wiring and restart.");
  Serial.println("Place mannequin in neutral pose and press calibration.");
}

void loop() {
  if (pressed(calibrateButton)) calibrate();
  if (pressed(captureButton)) capturePose();
  // After calibration, capture at approximately the chosen interval. Network
  // delays or failures can make the real rate slower; check the database count.
  if (AUTO_COLLECT && calibrated && millis() - lastSampleAt >= SAMPLE_INTERVAL_MS) {
    lastSampleAt = millis();
    capturePose();
  }
  delay(5);
}
