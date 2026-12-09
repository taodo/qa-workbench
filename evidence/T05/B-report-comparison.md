# QA bug report

- **Verdict:** FAIL
- **Time:** 2026-12-09T09:54:35.243Z
- **Request:** `GET 127.0.0.1:55965/reservations/32/manifest`
- **Request id:** `["f01f8401-acea-4812-9da3-eed7b901854f","6BB1257F2B103DF835D0116CBC06374D","15300.16"]`
- **Status:** 200 · **Duration:** 2 ms
- **Rule:** available eq /allocations/summary allocation (`45075143-589a-4122-a463-c51cbda58ce1`)
- **Expected:** `{"relation":"eq","value":8}`
- **Actual:** `12`
- **Reason:** Values violated the relation
- **Counterpart:** `GET 127.0.0.1:55965/allocations/summary` · id `["f01f8401-acea-4812-9da3-eed7b901854f","6BB1257F2B103DF835D0116CBC06374D","15300.17"]` · status 200
- **Session:** `f01f8401-acea-4812-9da3-eed7b901854f`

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
