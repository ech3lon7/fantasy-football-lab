# Project instructions

Read docs/architecture.md and docs/implementation-plan.md before changing model behavior.
Keep real workbooks, extracted league data and credentials out of Git and deployment assets.
Keep calculation logic in src/domain; UI components must not duplicate formulas.
Preserve null versus zero and source timestamps. Keep surplus exchange, lineup impact, legality and uncertainty separate.
Before pushing, run npx tsc -b, npm run lint and only the test files affected by the change; styling or wording changes need no tests. Do not run npm run check, npm run verify:release or speed tests locally unless the prompt asks. GitHub runs the full check on every push and blocks a failed deploy, so push and stop; do not wait for the run.
Run Excel parity checks only when a calculation changes.
Do not publish secrets or real test data. Supabase changes must remain isolated from Trainwise tables.
App versions follow the user's major.moderate.minor convention: first number for major app changes, second for moderate changes, third for minor changes. Player popovers are a minor app change, version 0.2.1. Map these change sizes to npm major, minor, and patch respectively.
Tests must keep 2× headroom: a test's local duration may be at most 50% of its time limit. Pure speed checks are tagged @speed and never block deploys. Report test durations when you change slow tests.
