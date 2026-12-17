# Security policy

## Supported versions

airhands is pre-1.0. Only the latest release receives fixes.

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Use GitHub's private vulnerability reporting
("Security" tab → "Report a vulnerability") on this repository. Include what you found, how to reproduce it and
which version is affected. You will get an acknowledgement, and we will agree a fix and disclosure timeline with you.

## What is in scope

airhands runs in the browser and handles live camera video, so the sensitive parts are:

- **Camera data.** Video frames are processed locally and never sent anywhere by this library. A bug that leaks
  frames, landmarks or camera access outside the page would be a vulnerability.
- **Third-party loading.** By default the MediaPipe WASM runtime loads from jsDelivr and the hand model from
  Google Cloud Storage (see "Privacy" in the package README). Anything that makes this load from an unexpected origin, or
  load code the user did not ask for, is in scope. You can self-host both (`camera: { wasmPath, modelPath }`).
- **Untrusted input.** `loadModel` and recorded-gesture templates (`fromTemplate`, `kit.motion`) accept data that may
  come from users or files. Crashes, hangs or code execution from malformed input are in scope.
