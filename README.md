# Mannequin Mirror

A small ESP32 and Node.js project for collecting two sensor readings and building hand-edited animations.

Start with the [build and study guide](GUIDE.md). It explains the wiring, MySQL setup, website, data collection, and code.

To try the editor locally:

```powershell
npm install
npm start
```

Open `http://localhost:3000`. MySQL is needed to save device readings and database copies of animations. The two MPU6050 sensors report tilt, not measured XYZ positions.

## PA 5 · Send an SMS through Mannequin Mirror

Run the commands from the project folder in VS Code. If this is a fresh copy, run `npm.cmd ci` and copy `.env.example` to `.env`.

Fill in `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_PHONE_NUMBER` with your Twilio account details. Set `SMS_API_KEY` to a private value for this project. You can generate one with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Keep `.env` private.

Start the project with `npm.cmd start`. Open a second PowerShell terminal in the project folder and run the request below. Use your verified recipient number in international format, including the leading `+`. The request uses the trial-compatible event notification template. An account with an SMS-enabled sender configured for production can use custom text in `body`. [Twilio SMS trial instructions](https://www.twilio.com/docs/usage/trials/try-out-sms)

```powershell
$smsKey = node -r dotenv/config -p "process.env.SMS_API_KEY"
$recipient = Read-Host 'Enter your verified phone number, including + and country code'
$message = @{ to = $recipient; body = 'sms_event_notifications' } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/sms' `
  -Headers @{ 'X-SMS-Key' = $smsKey } -ContentType 'application/json' -Body $message
```

If the default port is in use, run `$env:PORT = 3005; npm.cmd start` in the server terminal and use port `3005` in the request. Twilio acceptance returns HTTP `202` with a message `sid` and the initial `status`, usually `queued`. Check the SID in Twilio Messaging Logs for delivery status. [Twilio message statuses](https://www.twilio.com/docs/messaging/api/message-resource#message-status-values)

The endpoint returns `400` for invalid input, `401` for an incorrect or missing request key, `503` if SMS configuration is incomplete, and `502` if the Twilio request fails. A trial account can return Twilio error `572006` if you provide custom text. [Twilio error 572006](https://www.twilio.com/docs/api/errors/572006)

Run `npm.cmd test` for the existing project tests and `npm.cmd run test:sms` with Node.js 24 for the local HTTP checks using a simulated Twilio client.

### Verification results

- The live request with `sms_event_notifications` returned HTTP `202` and a Twilio message SID. Twilio reported `queued`, then `sent`, then `delivered`.
- The dashboard, its JavaScript, and the live positions endpoint returned HTTP `200` on the updated server. All 15 existing automated tests and all five SMS scenarios passed. The local MySQL status endpoint returned HTTP `503` during the live test. The database tests used simulated connections.

### Reflection

1. **Why put SMS in a separate module?** The earlier IoT Automation exercise showed how to send a message using Twilio. Moving that code into `twilio.js` gives Mannequin Mirror one place to maintain the SMS integration and keeps the Express routes easier to read.
2. **How did I use `import` and `export`?** I set `"type": "module"` in `package.json`, imported the Twilio package in `twilio.js`, and exported the async function `sendSMS(to, body)`. Then I imported that named function into `server.js` and called it from `POST /api/sms`.
3. **What did I keep internal?** The client, account SID, auth token, and sender number are handled inside `twilio.js`. The route supplies the recipient and message and gets back the message SID and status. It needs no access to the Twilio credentials or client.
4. **How are the responsibilities divided?** Express checks the request key, validates the JSON input, and chooses the HTTP status code. The SMS module handles communication with Twilio. The existing model continues to handle saving and reading poses and animations.
5. **Where else could the module be reused?** A future Mannequin Mirror feature could call `sendSMS` after saving a pose or animation to alert the project owner. That feature would choose the recipient and message while using the same Twilio setup.
