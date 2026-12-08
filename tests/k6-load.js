import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '30s', target: 500 },
    { duration: '1m', target: 2500 },
    { duration: '1m', target: 5000 },
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<350'],
    http_req_failed: ['rate<0.01'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';

export default function () {
  const authRes = http.post(`${BASE_URL}/api/auth/telegram`, JSON.stringify({}), {
    headers: { 'Content-Type': 'application/json' },
  });
  check(authRes, { 'auth ok': (r) => r.status === 200 });
  const token = authRes.json('token');

  const meRes = http.get(`${BASE_URL}/api/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  check(meRes, { 'me ok': (r) => r.status === 200 });

  const warRes = http.get(`${BASE_URL}/api/war/targets`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  check(warRes, { 'war ok': (r) => r.status === 200 });

  sleep(1);
}
