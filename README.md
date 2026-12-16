# Consent Remote Support MVP

A transparent Android remote-support prototype. It creates 15-minute session codes, streams approved screen content to a browser operator, and optionally relays human-initiated taps/swipes after the device owner enables the disclosed Accessibility Service.

It is intentionally **not** unattended or hidden. Android's screen-capture confirmation, foreground notification, and stop control remain visible. Do not attempt to bypass `FLAG_SECURE`, device security, banking protections, or permission dialogs.

## Run the server

```sh
npm install
npm test
npm start
```

Open `http://localhost:3000`, create a session, then open the operator console.

## Deploy to Render

The included `render.yaml` deploys the WebSocket-capable Node service. Vercel is not used for the relay because its serverless functions do not provide a persistent WebSocket server.

For a real phone, serve this behind HTTPS on a hostname reachable by the phone. The `android:usesCleartextTraffic="true"` setting exists only for local development and should be removed before production.

## Run the Android client

1. Open the `android` directory in Android Studio (JDK 17, Android SDK 35).
2. Run the app on Android 8 or newer.
3. Enter the server URL and session code.
4. Optionally review and enable the Remote Support accessibility service for control.
5. Tap **Approve and start screen sharing** and accept Android's capture prompt.

The Android module includes a Gradle wrapper and builds with JDK 17 and Android SDK 35.

### Release signing

Copy `android/signing.properties.example` to `android/signing.properties`, point it at your private keystore, and run `./gradlew assembleRelease`. Never commit the keystore or real signing properties. Back up both securely: Android updates must be signed with the same key.

## Before production

- Replace in-memory sessions with a database/Redis and cryptographically signed device/operator credentials.
- Require authenticated operators, role-based access, rate limits, audit logs, abuse reporting, and explicit user identity confirmation.
- Use HTTPS/WSS only; certificate pinning is recommended for the Android app.
- Replace JPEG-over-WebSocket with WebRTC for adaptive bitrate, congestion control, and lower latency.
- Add orientation handling and map pointer coordinates to the actual captured content rectangle.
- Obtain legal/privacy review and complete Google Play Accessibility API declarations and prominent-disclosure requirements.
- Block or pause controls on sensitive workflows; never circumvent secure windows.
