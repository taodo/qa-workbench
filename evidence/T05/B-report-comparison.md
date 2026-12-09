# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T11:59:57.197Z
- **Request:** `GET 127.0.0.1:62291/reservations/32/manifest`
- **Request id:** `["217bb23b-f29c-40a8-8e41-118ca0e15d86","32B1A6BC68ADDF112DB9205E0ABB08F7","12888.16"]`
- **Status:** 200 · **Duration:** 1 ms
- **Rule:** available eq /allocations/summary allocation (`1ae9370e-e5c5-4cbe-8d52-9d32a796eca7`)
- **Expected:** `{"relation":"eq","value":8}`
- **Actual:** `12`
- **Reason:** Values violated the relation
- **Counterpart:** `GET 127.0.0.1:62291/allocations/summary` · id `["217bb23b-f29c-40a8-8e41-118ca0e15d86","32B1A6BC68ADDF112DB9205E0ABB08F7","12888.17"]` · status 200
- **Session:** `217bb23b-f29c-40a8-8e41-118ca0e15d86`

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
