import http from "k6/http";
import { sleep } from "k6";
export const options = {"scenarios":{"workload":{"executor":"ramping-vus","startVUs":0,"stages":[{"duration":"2s","target":2},{"duration":"8s","target":2}],"gracefulRampDown":"0s","gracefulStop":"0s"}}};
function requiredSecret(name) {
  const value = __ENV[name];
  if (value === undefined) throw new Error("Missing environment variable: " + name);
  return value;
}
export function setup() { ["QAW_x_api_key","apitoken"].forEach(requiredSecret); }
export default function () {
  const values = Object.assign(Object.create(null), Object.fromEntries([["fixtureLabel","Engine fixture"]]));
  {
    const res = http.request("GET", "http://127.0.0.1:4713/inventory" + "?" + [encodeURIComponent("limit") + "=" + encodeURIComponent("2")].join("&"), null, { headers: Object.fromEntries([["x-api-key", requiredSecret("QAW_x_api_key")], ["x-fixture-run", "list"]]), tags: { name: "Flow D list" } });
    let json;
    try { json = res.json(); } catch { /* response has no readable JSON */ }
    values["firstId"] = json?.["items"]?.["0"]?.["id"] ?? "";
    sleep(0.25);
  }
  {
    http.request("POST", "http://127.0.0.1:4713/inventory", "{\"label\":\"" + JSON.stringify(String(values["fixtureLabel"] ?? "")).slice(1, -1) + "\",\"apiToken\":\"" + JSON.stringify(requiredSecret("apitoken")).slice(1, -1) + "\"}", { headers: Object.fromEntries([["content-type", "application/json"], ["x-api-key", requiredSecret("QAW_x_api_key")]]), tags: { name: "POST /inventory" } });
    sleep(0.25);
  }
  {
    http.request("GET", "http://127.0.0.1:4714/work-items/find" + "?" + [encodeURIComponent("limit") + "=" + encodeURIComponent(String(values["firstId"] ?? ""))].join("&"), null, { headers: Object.fromEntries([["x-api-key", requiredSecret("QAW_x_api_key")], ["x-fixture-run", "list"]]), tags: { name: "Flow E list" } });
    sleep(0.25);
  }
  {
    http.request("GET", "http://127.0.0.1:4714/work-items/error", null, { headers: Object.fromEntries([]), tags: { name: "GET /work-items/error" } });
    sleep(0.25);
  }
}
