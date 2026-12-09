# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T11:59:57.177Z
- **Request:** `GET 127.0.0.1:62291/reservations/32/manifest`
- **Request id:** `["217bb23b-f29c-40a8-8e41-118ca0e15d86","32B1A6BC68ADDF112DB9205E0ABB08F7","12888.7"]`
- **Status:** 200 · **Duration:** 2 ms
- **Rule:** seats is array (`3e36cfdc-487f-4c29-9b5e-197a43bd69dd`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `217bb23b-f29c-40a8-8e41-118ca0e15d86`
- **Screenshot:** `qa-bug-217bb23b-reservations-32-manifest-120002.png` (saved from QA Workbench; attach the file next to this report)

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
