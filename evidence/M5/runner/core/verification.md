# M5-R local runner verification

Windows, 2026-12-10. Node v24.20.0, Java 21.0.13.1+2, JMeter 5.6.3, k6 v2.4.0, Chrome for Testing 159.0.8154.6. All traffic went to local fixture servers.

## Windows setup

From the repository, replace `<id>` with the ID shown by the extension. Setup can detect the engines at the paths below. Repeat `--extension-id` to register more than one ID.

```powershell
npm run runner:setup -- --extension-id <id> --jmeter "D:\DevTools\perf\apache-jmeter-5.6.3" --java "D:\DevTools\perf\jdk-21.0.13.1+2-jre" --k6 "D:\DevTools\perf\k6-v2.4.0-windows-amd64\k6.exe"
npm run runner:uninstall
```

The uninstaller removes the host directory, config, run directories, and request receipts. Use `npm run runner:uninstall -- --keep-runs` to retain the run directories and receipts. The Chrome smoke used a temporary installation and checked that the four registry queries and the config failed after uninstall.

Each native host key has the manifest's absolute path as its default `REG_SZ` value. Setup writes both registry views.

| Browser | HKCU subkey |
| --- | --- |
| Chrome and Chrome for Testing | `SOFTWARE\Google\Chrome\NativeMessagingHosts\com.qaworkbench.runner` |
| Chromium | `SOFTWARE\Chromium\NativeMessagingHosts\com.qaworkbench.runner` |

Chromium checks its own key before falling back to the Google Chrome key within each registry view. Both use the 32-bit view first, then the 64-bit view. The Chrome for Testing smoke checks `hello` with only the Google key present. The manifest's `allowed_origins` matched exactly the extension IDs passed to setup. [Chromium Windows host lookup](https://chromium.googlesource.com/chromium/src/+/main/chrome/browser/extensions/api/messaging/launch_context_win.cc#48), [Chrome Native Messaging documentation](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging#native-messaging-host-location).

Default targets are `localhost`, IPv4 `127.0.0.0/8`, and `::1`. Set up an additional authorized origin with `npm run runner:allow -- <origin>`. Remove it with `npm run runner:disallow -- <origin>`. The runner checks the origin independently from Workspace permissions. Both local plans disable redirects. The loopback redirect tests restricted admission to an exact origin and observed zero hits on the other local listener.

## Engine arguments and retained files

The installed Node host bundles the same compiled exporters used by the extension. The Windows native manifest points to a static `host.cmd` launcher that starts Node with its installed host file. No request fields enter the launcher command. The supervisor launches Java and k6 directly with argument arrays. It runs the JMeter JAR with `java.exe` and does not invoke `jmeter.bat`.

The secret test spawned the following argument lists. Each run had its own working directory.

```text
D:\DevTools\perf\jdk-21.0.13.1+2-jre\bin\java.exe
  -Djava.awt.headless=true
  -Xms64m
  -Xmx512m
  -jar D:\DevTools\perf\apache-jmeter-5.6.3\bin\ApacheJMeter.jar
  -p D:\DevTools\perf\apache-jmeter-5.6.3\bin\jmeter.properties
  -n -t plan.jmx -l result.jtl -j NUL
  -Jsummariser.name=
  -Jjmeter.save.saveservice.url=false
  -Jjmeter.save.saveservice.response_message=false
  -Jjmeter.save.saveservice.assertion_results_failure_message=false
  -Jjmeter.save.saveservice.autoflush=true
  -Jjmeter.save.saveservice.output_format=csv
  -Jjmeter.save.saveservice.print_field_names=true
  -Jjmeter.save.saveservice.timestamp_format=ms
  -Jjmeter.save.saveservice.response_data=false
  -Jjmeter.save.saveservice.response_data.on_error=false
  -Jjmeter.save.saveservice.requestHeaders=false
  -Jjmeter.save.saveservice.responseHeaders=false
  -Jqaw.runtime.0=<masked>
  -Jqaw.runtime.1=<masked>

D:\DevTools\perf\k6-v2.4.0-windows-amd64\k6.exe
  run --quiet --no-color --no-usage-report
  --system-tags check,error_code,expected_response,group,method,name,proto,scenario,service,status,subproto,tls_version
  --out csv=result.csv plan.k6.js
  [environment] QAW_RUNTIME_0=<masked> QAW_RUNTIME_1=<masked>
```

`%LOCALAPPDATA%\QAWorkbench\runner\runs\<runId>` contained `plan.jmx`, `result.jtl`, and `status.json` for JMeter, and `plan.k6.js`, `result.csv`, and `status.json` for k6. A canceled run also had the empty `stop` marker. The runner retains the latest 10 run directories. Separate request receipts preserve the original run ID after a result is pruned.

The exact CSV header signatures from the real runs follow. JMeter response and failure text and the k6 `error` tag are omitted because these fields can echo the request URL or other credential-bearing text. Reports retain the HTTP status or engine error code.

```text
timeStamp,elapsed,label,responseCode,threadName,dataType,success,bytes,sentBytes,grpThreads,allThreads,Latency,IdleTime,Connect
metric_name,timestamp,metric_value,check,error_code,expected_response,group,method,name,proto,scenario,service,status,subproto,tls_version,extra_tags,metadata
```

## Metrics and failure paths

The framed runs used Flow D at `http://127.0.0.1:63491` with 2 VUs, a 1-second ramp, and 3 seconds of workload. `/inventory` returned 200 and `/inventory/error` returned 500 on every request.

| Engine | Fixture route | Samples | Errors | Error rate | p95 (ms) | Samples/s | Expected | Verdict |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| JMeter | /inventory | 89 | 0 | 0% | 4 | 31.7630 | ? 0% | PASS |
| JMeter | /inventory/error | 90 | 90 | 100% | 10 | 31.1742 | ? 0% | FAIL |
| k6 | /inventory | 79 | 0 | 0% | 1.6599 | 39.4672 | ? 0% | PASS |
| k6 | /inventory/error | 69 | 69 | 100% | 1.2231 | 22.9930 | ? 0% | FAIL |

The Node harness used Chrome's native length-prefix framing with a fresh host process for each request. It drove the real service-worker route functions with a Chrome API adapter and read each run's raw CSV independently. Sample counts, errors, error rate, nearest-rank p95, and throughput matched `runner.collect` for all four runs. Editing a saved scenario after start did not change the imported run's thresholds. Both export formats included the engine version, outcome, partial flag, and masked targets.

The framed suite verified missing permission, missing host, protocol mismatch, an unallowed origin, missing secret names, Java missing from the test config, and nonzero engine exit. Concurrent identical request IDs returned one run ID. An overlapping different request returned `busy`. A dropped start reply recovered by request ID. Retrying a request whose run directory was pruned returned its original run ID.

A real JMeter run stopped mid-workload and returned `canceled` with 12 partial samples. The Java process and detached supervisor both exited. In the timeout test, a loopback server held a real request open and the shortened five-second supervisor deadline returned `timed-out`. Windows cancellation and timeout invoke `taskkill.exe /PID <pid> /T /F`. Collecting a failed run with no samples returned `run: null` and preserved its failed status.

Chrome for Testing ran the demo preset of 2 VUs, 2 seconds of ramp-up, and 10 seconds of workload through the installed host. JMeter targeted `GET http://127.0.0.1:63493/inventory?limit=2` and collected 316 samples, 0 errors, and a 4 ms p95. k6 targeted `GET http://[::1]:64023/inventory?limit=2&token=%5Bredacted%5D` and collected 286 samples, 0 errors, and a 1.5781 ms p95. DevTools terminated the extension service worker mid-run. The detached k6 run was still `running` while the worker was stopped and when `runner.current` reconnected. A 301,938-byte result was collected and exported through the restarted worker. [Chrome service-worker termination test approach](https://developer.chrome.com/docs/extensions/how-to/test/test-serviceworker-termination-with-puppeteer).

## Secret scan and limits

The test fixture verified that it received the recognizable fake value as both the `token` query parameter and the `X-Test-Secret` header. Per-run file scans and the full retained-run scan checked UTF-8 and UTF-16LE for that value. IndexedDB scenario records, run records, and the recovery journal had zero hits. JSON and Markdown route exports had zero hits. The full framed scan covered 42 retained files with zero hits. The Chrome smoke scanned 20 runner files, two real IndexedDB databases, and its JSON export with zero hits.

Runtime values travel through the host-to-supervisor pipe, then through Java's `-J` arguments or the k6 process environment. Windows process inspection can expose Java command-line values during the run. JMeter's raw logging is sent to `NUL`. The supervisor keeps only classified, redacted engine diagnostics in status. A forced stop can lose engine-buffered samples. Partial imports keep complete samples and discard unmatched final k6 metric points.

The default workload limits are 10 VUs, 30 seconds of ramp-up, 60 seconds of workload, and a 90-second hard timeout. The companion caps retained result data at 48 MiB and sends UTF-8 chunks of up to 128 KiB before JSON framing. If the detached supervisor itself crashes while its engine is still alive, the host keeps new admissions blocked until the engine exits.

## Reproduction

```powershell
npm test
npm run test:runner
npm run test:runner:chrome
```

The native Chrome smoke uses an isolated profile and a temporary copy of the built extension with Native Messaging pre-granted. The production manifest declares the permission as optional. The route suite verifies the missing-permission reply. The temporary setup checks for existing native registrations before writing any registry keys.

- `npm test` passed 62 tests, including six runner-specific unit tests.
- The framed integration suite passed all 14 reported tests, and the Chrome for Testing native smoke passed for both engines.
- The existing `perf-e2e.mjs` suite passed 14 checks and `perf-ui.mjs` passed 23 checks in temporary staging. They covered the manual import/export path without updating previous evidence.

The lead's contract amendment `3f7532b` supplies status lookup by request ID and the route reply types. The panel calls `runner.hello`, `runner.start`, `runner.status`, `runner.stop`, `runner.collect`, `runner.current`, and `perf.addSentRequest`. The native messages are `hello`, `run`, `status`, `stop`, and `result`.
