# UAT launcher: fixed ports and profile survives a fixture restart

- PASS launcher prints the five fixed flow URLs (A–E) http://localhost:4810/ , http://127.0.0.1:4811/ , http://localhost:4812/ , http://localhost:4813/ , http://127.0.0.1:4814/
- PASS busy port: second launcher exits 1 with "Cannot start the UAT fixtures: Port 4810 for Fixture inventory is already in use. Stop the other process or set QAW_FIXTURE_PORT_A to a free port."
- PASS profile saved with matcher host localhost:4810
- PASS before restart, run 1: 7 checked
- PASS after restarting the launcher the URLs are identical, run 2: 7 checked (profile still matches, no "No match")

RESULT: all checks passed
