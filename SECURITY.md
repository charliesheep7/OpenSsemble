# Security Policy

## Supported Versions

OpenSsemble is actively maintained on the latest `2.x` release line and the Web Studio deployed from `main`.

| Version | Supported |
| ------- | --------- |
| `2.x` (Native Rust + Tauri v2 & Web Studio) | ✅ Supported |
| `< 2.0` | ❌ Not supported |

## Privacy & Local Execution Model

- **Desktop App:** Video ingestion, transcription (`whisper.cpp`), framing, and rendering (`FFmpeg`) run locally on your machine. The embedded REST API binds to `127.0.0.1` by default.
- **Web Studio (`/studio`):** Transcription (Transformers.js) and video export (WebCodecs) run locally inside your browser tab with zero video uploads.

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, please use GitHub's private vulnerability reporting feature on this repository (**Security → Advisories → Report a vulnerability**) at:
https://github.com/juned77/OpenSsemble/security/advisories/new

Include as much detail as possible:
- Affected component (Desktop Rust backend, Studio UI, Web Studio, or build scripts)
- Steps to reproduce or proof of concept
- Potential impact

We aim to acknowledge reports within 72 hours and work on a fix promptly.
