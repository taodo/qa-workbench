# QA Workbench

A Chrome extension for exploratory web testing. It records a tab's network traffic and console output, groups what failed, and lets you investigate a failure and share it as a bug.

![QA Workbench side panel next to the test page. The Session report shows the group "HTTP 500 × 3" on GET /api/orders, and the Investigate failure result "Reproduced": one request sent, original HTTP 500, this attempt HTTP 500, response excerpt with the token shown as [REDACTED].](docs/img/session-report-investigate.png)

*Real screenshot from the local fixture: three HTTP 500s on one endpoint form one group, and one replay confirms the failure.*

## What can I do with it?

| Goal | What you do | What you get |
|---|---|---|
| **Record a session** | Pick **Full panel** or **Quick popup (Lite)**, click **Start recording**, test the page as usual, click **Stop recording**. | Network requests and console errors of the selected tab only, and a **Session report** that opens as soon as you stop. |
| **Investigate a failure** | In the report, open a failure group and click **Investigate failure**. | Repeated errors grouped with an occurrence count, the original evidence, and for an eligible GET one replay with a verdict: *Reproduced*, *Not reproduced on this attempt* or *Inconclusive*. POST requests and console errors are never replayed. |
| **Share a bug** | Add a note on a finding, **Take screenshot**, **Copy report**, or **Export JSON** / **Export Markdown**. | A bug report with the request, status, expected vs actual and your note. Credentials, cookies and tokens are masked. |
| **Check an API change** | **Open in API Workspace**, edit the draft, send it again; or **Add to suite**, run the suite and **Set as baseline**. | A diff against the captured response; per-step PASS/FAIL for GET suites, and the next run compared with the baseline (*New failure*, *Still failing*, *Fixed*, *Changed*). |
| **Run a performance smoke test** | Click **Test performance** on a sent request, then **Run locally** in **Performance Lab** (JMeter or k6 via the local runner), or export a plan and import its result. | p95 response time, error rate and a PASS/FAIL verdict for each threshold you set. |

## How a session flows

```mermaid
flowchart LR
    A[Record the tab] --> B[Stop recording]
    B --> C[Session report<br/>grouped failures]
    C --> D[Open evidence /<br/>Copy report]
    C --> E{Investigate failure}
    E -- eligible GET --> F[Replay once and check]
    F --> G[Verdict: Reproduced /<br/>Not reproduced / Inconclusive]
    E -- POST or console error --> H[Open evidence only<br/>0 requests sent]
```

Suites and Performance Lab never run automatically on Stop; you start them yourself from a request.

## Try it in 5 minutes

You need Node.js (tested with v24), npm and Chrome. JMeter and k6 are not needed for this demo.

1. **Build and start the demo page.** Leave the second command running; it builds the extension into `dist/` and serves a local test page on port 4716 (fake data, localhost only).
   ```sh
   git clone https://github.com/taodo/qa-workbench.git
   cd qa-workbench
   npm ci
   npm run uat:report
   ```
   It prints `Session report fixture: http://127.0.0.1:4716/`.
2. **Load the extension.** Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `dist` folder. Pin **QA Workbench** from the Extensions menu (puzzle icon) so its magnifier icon is on the toolbar.
3. **Record.** Open `http://127.0.0.1:4716/` and click the QA Workbench icon; the side panel opens (Full panel is the default). Click **Start recording**. Chrome shows a bar saying QA Workbench started debugging this browser; that is how the tab is recorded.
4. On the page, click **GET /api/orders** three times (the demo server answers HTTP 500), then click **Stop recording** in the panel.
5. **Read the report.** The panel opens on **Report**: one group **HTTP 500 × 3** for `GET 127.0.0.1:4716/api/orders`, and "Custom assertions did not run" because no capture profile was chosen.
6. **Investigate.** Click **Investigate failure** on that group. The panel shows `Will send once: GET http://127.0.0.1:4716/api/orders`. The first time, click **`Authorize http://127.0.0.1`** and **Allow** in Chrome's dialog. Then click **Send once and check**.
7. **Result:** **Reproduced**, *1 request sent*, original HTTP 500, this attempt HTTP 500.

To see the other verdicts, use the *Server state* buttons on the page and investigate again: **Recover (HTTP 200)** gives *Not reproduced on this attempt*, **Require login (HTTP 401)** gives *Inconclusive* (blocked by authentication). The full walkthrough, including Lite mode, is in the in-app **How to use** and in section 5c of the [UAT guide](uat/UAT-guide.md).

## Scope and limitations

- **Monitoring only finds technical errors** (HTTP 4xx/5xx, network failures, console errors, uncaught exceptions). Business rules such as "this field must be a list" are only checked when you create a capture profile with assertions.
- **Replays do not use the page's login.** Investigate, API Workspace and suites send requests without the page's cookies; an endpoint that needs them answers 401/403, which is reported as *Inconclusive*, not as a pass. Values that were masked must be typed again and are never stored.
- **Suites are GET only**, run one step after another, and do not follow redirects.
- **Performance Lab is for smoke tests.** Local runs need the separate runner setup (JMeter or k6, see section F of the [UAT guide](uat/UAT-guide.md)) and by default only target this computer.
- Captured data is processed and stored locally in the browser. Nothing is uploaded to a server and no LLM API is used; the only requests the extension sends itself are the ones you trigger (Investigate, API Workspace, suites, local performance runs).
- All screenshots and demos use clearly labelled local fixture data. The extension has also been used on Data QA Lab, the author's own test site; its effect inside a real team's process has not been measured.

## Learn more

- [UAT guide](uat/UAT-guide.md) – step-by-step acceptance flows (Vietnamese)
- [Architecture](qa-workbench-web-docs/Architecture.md) and [rules](qa-workbench-web-docs/RULEs.md) – design, data contracts and privacy rules (Vietnamese)
- [Session report + Investigate evidence](evidence/report/native/native-report.md) – the native Chrome run behind the screenshot
- [Suite and baseline evidence](evidence/M6/ui/README.md)
