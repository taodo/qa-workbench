# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T11:50:15.177Z
- **Request:** `GET 127.0.0.1:54576/reservations/32/manifest`
- **Request id:** `["ac5852a8-c240-4455-a492-7298c27d7d2a","724BABA12F1AB540A05DBABEA5BBE7D4","22848.7"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** seats is array (`eca2ac73-635b-411a-9ade-848096cbacf6`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `ac5852a8-c240-4455-a492-7298c27d7d2a`
- **Screenshot:** `qa-bug-ac5852a8-reservations-32-manifest-115020.png` (saved from QA Workbench; attach the file next to this report)

## QA note

> Opened the list, clicked save. token=[REDACTED]

## Evidence (filtered, selected fields only)

### Request fields

```json
{
  "group": 2,
  "available": 12,
  "seats": "wrong field type"
}
```
