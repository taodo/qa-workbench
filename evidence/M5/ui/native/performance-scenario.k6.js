import http from "k6/http";
import { sleep } from "k6";
export const options = {"scenarios":{"workload":{"executor":"ramping-vus","startVUs":0,"stages":[{"duration":"2s","target":2},{"duration":"8s","target":2}],"gracefulRampDown":"0s","gracefulStop":"0s"}}};
function requiredSecret(name) {
  const value = __ENV[name];
  if (value === undefined) throw new Error("Missing environment variable: " + name);
  return value;
}
export function setup() { ["token","QAW_x_api_key"].forEach(requiredSecret); }
export default function () {
  const values = Object.assign(Object.create(null), Object.fromEntries([]));
  {
    http.request("GET", "http://[::1]:63686/inventory" + "?" + [encodeURIComponent("limit") + "=" + encodeURIComponent("2"), encodeURIComponent("token") + "=" + encodeURIComponent(requiredSecret("token"))].join("&"), null, { headers: Object.fromEntries([["x-api-key", requiredSecret("QAW_x_api_key")], ["x-fixture-run", "list"]]), tags: { name: "UAT list" } });
    sleep(0.25);
  }
}
