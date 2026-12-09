# M4 API Workspace UI (Playwright, 360 px, stubbed worker)

- PASS timeline row: button only when detail exists, otherwise the reason: API row: "Open in API Workspace"; document row: "No inspectable detail: this request is Document, not Fetch/XHR."
- PASS inspector: every part says captured / redacted / unavailable (reason) / unsupported (type) / truncated: all four statuses plus truncated shown in words; body expandable
- PASS draft is marked, placeholder asks for a value, issues appear next to fields: invalid URL shows an inline issue; restored
- PASS origin step: Authorize calls chrome.permissions.request once with the pattern, then Send appears: permissions.request({"origins":["http://127.0.0.1:53943/*"]})
- PASS blocked: unfilled placeholder is explained; worker blocked reply shown, never as success: Blocked — nothing was sent Reason: the draft is not valid. Fill in every masked value first. headers: Placeholder authorization has no value.
- PASS success: real status, duration, hint; only the typed value is passed as replacements; comparison rows: kinds: type-changed:Type changed orders.0.total number → string | removed:Removed gone was true | added:Added extra 1
- PASS comparison shows "not comparable" and changed values: kinds: changed, not-comparable, changed, removed
- PASS non-success outcomes are labelled as such: HTTP 500 response, timeout, network error: HTTP 500 shown as "Response received", no success wording; timeout; network-error (comparison cleared)
- PASS Sending… state: Send is disabled and exactly one message goes out per click: 1 message for the click, button disabled and labelled Sending…
- PASS non-GET needs explicit confirmation ("may change data on <host>") and sends confirmed:true: POST: confirm step, one send with confirmed:true
- PASS save with name, never storing typed values; list, reopen, update, delete with confirmation: create, list, reopen, update (rename + edit), delete (confirmed)
- PASS export cURL and Postman: copy and download; typed values never included: cURL 185 chars, Postman v2.1 JSON 654 chars; both downloaded; secret absent
- PASS M4-T context line stays in the sticky strip while the workspace is open: strip + tab-context present; typed secret absent from IndexedDB
