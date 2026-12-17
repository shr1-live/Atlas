// k6 smoke load on PUBLIC health routes only (free tier: keep it small). Run: k6 run perf/k6-health.js
import http from "k6/http";
import { check, sleep } from "k6";
export const options = {
  vus: 3, duration: "30s",
  thresholds: { http_req_failed: ["rate<0.02"], http_req_duration: ["p(95)<1500"] },
};
const URLS = ["https://atlas-d2ir.onrender.com/health/ready", "https://atlas-ai-vjt0.onrender.com/health/ready"];
export default function () {
  for (const u of URLS) check(http.get(u, { timeout: "60s" }), { "status 200": (r) => r.status === 200 });
  sleep(1);
}
