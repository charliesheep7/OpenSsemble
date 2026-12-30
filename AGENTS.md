# OpenSsemble Agent Guidelines

## Git & Pull Request Policy (Mandatory)

- **Never push or merge directly to `main` or `master`.**
- For every change — features, bug fixes, refactors, website updates, docs, or configuration edits — always:
  1. Create a new descriptive branch from `main` (for example `feat/...`, `fix/...`, `docs/...`, or `chore/...`).
  2. Commit and push changes to that branch.
  3. Open a Pull Request targeting `main`.
- **The user decides when to merge.** Never merge a Pull Request automatically or without the user's explicit approval to merge that specific PR. After opening or updating a PR, report the PR URL, CI check status, and any Vercel preview URL, then wait for the user's decision.

## Project Vision: Open-Source AI Tool

- **OpenSsemble** is a free, MIT-licensed, open-source AI video clipper and animated caption studio (native Rust + Tauri v2 desktop app and 100% client-side Web Studio).
- Keep architecture recommendations, features, and documentation aligned with an open-source AI project:
  - Prefer local-first, privacy-respecting AI models and zero-server-cost web capabilities over paid SaaS dependencies.
  - Proactively suggest practical open-source improvements (discoverability, contributor workflows, testing, releases, and AI capabilities) in clear, plain language.
