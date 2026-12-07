# Phone connection for arm and full-body tests

The original phone test sends **estimated** points for the right shoulder, elbow, and hand.
These points use centimeters, with the calibrated shoulder as the origin and
the phone screen's right/up/depth directions at calibration as X/Y/Z. The user
should align the mannequin's head toward the top of the screen before setting
the reference; this is an approximate body-facing frame, not automatic body
orientation tracking.
They are not ground-truth measurements. Keep the mannequin's body and phone
reference stable for this first test.

The full-body experiment can instead send `origin: "pelvis"` and exactly these
14 estimated points: `right_shoulder`, `right_elbow`, `right_hand`,
`left_shoulder`, `left_elbow`, `left_hand`, `head`, `neck`, `spine`, `pelvis`,
`right_knee`, `right_foot`, `left_knee`, and `left_foot`. Coordinates are
centimeters relative to the calibrated pelvis. The editor preserves its
existing chest and hip joints; the phone does not claim to track those points.
The complete set is required for a body packet, so lost points cannot silently
turn into zeroes. The body tracking experiment still needs device validation.
For the black-marker experiment, keep all 14 dark marks visible and distinct,
especially both knees and feet. Shadows and other dark shapes can be mistaken
for markers. A depth hit may belong to the surface behind a small marker.

Set `DEVICE_API_KEY` in the server's `.env` file and use the same private key
on the phone. Restart the server after changing `.env` or updating server code. For local testing the
phone and server must be able to reach each other on the same network. HTTP on
a trusted local network does not encrypt that key.

Run the updated `schema.sql` against your existing database to create the two
new phone tables. Back up existing data first. The phone tables are additional;
they do not delete existing pose or animation data. This has not yet been
verified on a physical phone and real MySQL installation.

## Live preview

`POST /api/live-positions` accepts a JSON message with header
`X-Device-Key: your_key`:

```json
{
  "source": "phone_estimate",
  "joints": {
    "right_shoulder": { "x": 0, "y": 0, "z": 0 },
    "right_elbow": { "x": -10, "y": -5, "z": 3 },
    "right_hand": { "x": -20, "y": -12, "z": 6 }
  }
}
```

These numbers illustrate the message format only; they are not real data.
Send all points in the selected packet only while all markers are valid. The
dashboard aligns a shoulder-relative arm or pelvis-relative body to its
corresponding point on the current stick figure. Live preview packets are held in server memory
and do **not** become database records automatically. The website checks for
updates about four times a second while following live; the actual update rate
depends on the phone, camera tracking, and network.

## Record a capture

`POST /api/phone-captures` takes the same `joints` object and the same
`X-Device-Key` header. It saves one snapshot and either three arm points or 14
body points in MySQL. The server responds with an ID, a timestamp, `source: phone_estimate`,
`units: cm`, the corresponding `origin`, and the saved points. `GET /api/phone-captures`
returns up to the 100 most recent captures, newest first.

On the website, select a saved phone capture and choose **Use as frame**. The
estimated points are added to the current pose; other joints remain in
their current manual positions. This pauses **Follow live positions** so the
saved frame is not immediately replaced. Choose **Save animation** to save the merged
animation to MySQL. Frames and joints are labeled as phone estimates rather
than exact measured XYZ positions.
