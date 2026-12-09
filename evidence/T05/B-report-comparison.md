# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T10:42:33.005Z
- **Request:** `GET 127.0.0.1:54324/reservations/32/manifest`
- **Request id:** `["f23886db-447e-49b0-a240-129b5b7cd29a","D4653C5005BDB0E4413883A425507272","7884.16"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** available eq /allocations/summary allocation (`ef3aa1a6-76b8-467d-adca-9a92bd0038cc`)
- **Expected:** `{"relation":"eq","value":8}`
- **Actual:** `12`
- **Reason:** Values violated the relation
- **Counterpart:** `GET 127.0.0.1:54324/allocations/summary` · id `["f23886db-447e-49b0-a240-129b5b7cd29a","D4653C5005BDB0E4413883A425507272","7884.17"]` · status 200
- **Session:** `f23886db-447e-49b0-a240-129b5b7cd29a`

## QA note

_No note added._

## Evidence (filtered, selected fields only)

### Request fields

```json
{
  "group": 7,
  "available": 12,
  "seats": [
    11,
    12
  ]
}
```

### Counterpart fields (`/allocations/summary`)

```json
{
  "booking": 7,
  "allocation": 8
}
```
