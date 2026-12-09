# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T10:42:32.984Z
- **Request:** `GET 127.0.0.1:54324/reservations/32/manifest`
- **Request id:** `["f23886db-447e-49b0-a240-129b5b7cd29a","D4653C5005BDB0E4413883A425507272","7884.7"]`
- **Status:** 200 · **Duration:** 2 ms
- **Rule:** seats is array (`b35162f3-a7f7-415d-ba71-51990d5b1c04`)
- **Expected:** `"array"`
- **Actual:** `"string"`
- **Reason:** Unexpected field type
- **Session:** `f23886db-447e-49b0-a240-129b5b7cd29a`
- **Screenshot:** `qa-bug-f23886db-reservations-32-manifest-104238.png` (saved from QA Workbench; attach the file next to this report)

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
