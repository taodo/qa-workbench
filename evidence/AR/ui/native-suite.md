# AR-U + M6-U native acceptance (real Chrome, real side panel, real suite core, local fixture)

Chrome product: Chrome/159.0.8154.6
Fixture: http://127.0.0.1:52972 (fixtures/suite.mjs). Slow origin for Stop: http://127.0.0.1:52973.

- PASS 1 Record two independent GETs (/courses, /profile) and a private one; Timeline shows them with Add to suite: 4 rows
  su-1-add-to-suite: 360x374 CSS px, 5 call-outs
- PASS 1a /courses: Add to suite sheet shows the exact request, checks in plain words, "Response is a list" ticked; new suite "Course API": sheet shows Will send + 2 ticked checks; saved as new suite
- PASS 1b /profile: added to the same suite (picker defaults to it): suite "Course API": Course list + Profile
  su-2-suite-steps-run: 360x597 CSS px, 3 call-outs
- PASS 1c Suites view: the exact requests Run will send; Authorize the origin once (real Chrome prompt): steps: GET http://127.0.0.1:52972/courses | GET http://127.0.0.1:52972/profile
  su-3-run-pass: 360x251 CSS px, 3 call-outs
  su-4-baseline-set: 360x778 CSS px, 2 call-outs
- PASS 2 Good: 2 PASS, requests sent once each without cookies; Set as baseline (explicit): 2 PASS; 1 GET each; no cookie; baseline set only after the click
  su-5-new-failure: 360x761 CSS px, 4 call-outs
- PASS 3 Changed (/courses returns an object, still HTTP 200): exactly one New failure with expected/actual and evidence; /profile PASS: headline "1 new failure" + "Course list · Expected a list, received an object. HTTP 200."; baseline array vs current object; evidence of both runs; GET /profile PASS
  su-6-matches-baseline: 360x93 CSS px, 1 call-outs
- PASS 4 Reset: "Matches baseline · No new failures", no Fixed: matches baseline; nothing labelled Fixed
- PASS 5 Edit the /profile step (add a query value): next compare shows Changed for that step, not a failure: Changed for Profile · Expect HTTP 200 · Request changed since the baseline. ; Profile · Response is an object · Request changed since the baseline.
- PASS 6 Fixed: baseline on a Changed run (asks once to replace), then a Good run shows "1 fixed"; double click sends once: one confirm to replace the baseline; Good after a failing baseline: "1 fixed"; double click = 1 request per step
- PASS 6b Reload the panel: suite, baseline and last run persist: baseline line, steps and the latest result with its comparison are back
- PASS 7 Stop: a slow 3-step suite; Stop shows done vs remaining, the rest NOT RUN: Stopped: 2 of 3 done, 1 not run · passed,passed,not-run · slow server saw 2 request(s)
- PASS 8 Masked secret: filled for one run only, never in IndexedDB, panel after the run or the session export: IndexedDB 1 DBs / 12 stores: 0 hits; saved suite, panel HTML + inputs, session export (5181 chars): none; the fixture still accepted the key (authorized request seen)

## Facts

```json
{
  "chrome": "Chrome/159.0.8154.6",
  "extensionId": "agcdipblmgkaomniiifemeaoeippnbmi",
  "panel": {
    "w": 360,
    "h": 655,
    "dpr": 1.25
  },
  "suiteId": "adb1cb08-fe13-4b75-8a0a-15a70ec62144",
  "runCount": 6,
  "secretScan": {
    "indexedDb": {
      "databases": 1,
      "stores": 12,
      "hits": 0
    },
    "exportBytes": 5181
  },
  "fixtureRequests": 24
}
```
