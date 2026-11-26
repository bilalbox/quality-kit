# ADR-0003: Kotlin/Android Headless Test JVM & Upstream Constraints

- **Status:** Accepted
- **Pack:** `kotlin-android`

## Context

Running Android Jetpack Compose unit tests, Robolectric, and Roborazzi screenshot verification in headless Linux / WSL / CI containers hits several JVM, native-library, and upstream AGP/detekt constraints.

## Decisions & Recorded Constraints

### 1. Headless test JVM environment

- `build-logic/quality` sets `java.awt.headless=true` (Roborazzi draws diff labels with AWT) and `--add-opens java.base/jdk.internal.access` (required by Robolectric SDK 36 on JDK 17+).
- `LD_LIBRARY_PATH` entries under `…/emulator/` are stripped for test JVMs because the Android emulator's bundled Qt `libfreetype` breaks AWT font loading (`X11FontManager` / `FT_Get_Transform`).
- Robolectric downloads `android-all-instrumented` jars (~200 MB per SDK) into `~/.m2/repository/org/robolectric` on first run; offline sandboxes need that directory pre-seeded and CI caches it.
- Preview rendering is deterministic per OS/arch; goldens must be recorded on Linux x86_64 (CI or WSL/container), not macOS.

### 2. Upstream version constraints

- **detekt 2.0.0-alpha.6:** `compose-rules` 0.6.3+ requires detekt 2.0 for Kotlin 2.4 syntax (detekt 1.23.x stops at Kotlin 2.0).
- **AGP 9.5:** `./gradlew tasks` (eager realization) fails upstream with "Compose Preview failed … unit tests are disabled for this variant"; gate tasks (`qualityFast` / `qualityFull`) are unaffected.
- **dependency-analysis 3.20:** Emits an untested-AGP-9.5 warning, but analysis runs normally.
- **Compose BOM 2026.09+ (Compose 1.12):** Requires `compileSdk` 37.
