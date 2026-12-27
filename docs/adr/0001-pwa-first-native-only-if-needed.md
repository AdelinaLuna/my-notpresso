# Rework the PWA first; go native only if the PWA is not good enough

Decided 2026-12-27. The UI rework stays a web PWA: easy deploy, usable without installing anything, and the protocol code and tests are reused.

Native Android is a later, conditional step. It offers official Material 3 Expressive, full Bluetooth control (reconnect, background) and built-in adaptive layouts, but costs a rewrite of the app and its protocol layer, plus an APK to build and install.

When that step comes, evaluate Kotlin + Jetpack Compose, Kotlin Multiplatform, and options with a Rust core for responsiveness. The `android-apk` branch was an exploratory seed, not a chosen direction.
