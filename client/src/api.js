import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';

function request(urlStr, method, headers, data, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    try {
      const parsed = new URL(urlStr);
      const lib = parsed.protocol === 'https:' ? https : http;
      const payload = data ? JSON.stringify(data) : null;

      const opts = {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(headers || {})
        },
        timeout: timeoutMs
      };

      if (payload) {
        opts.headers['Content-Length'] = Buffer.byteLength(payload);
      }

      const req = lib.request(opts, (res) => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          try {
            const json = body ? JSON.parse(body) : {};
            resolve({ status: res.statusCode, data: json });
          } catch (e) {
            resolve({ status: res.statusCode, data: body });
          }
        });
      });

      req.on('error', err => reject(err));
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Request timeout'));
      });

      if (payload) {
        req.write(payload);
      }
      req.end();
    } catch (e) {
      reject(e);
    }
  });
}

export async function apiCall(serverUrl, endpoint, method = 'GET', token = '', data = null, timeoutMs = 5000) {
  const url = `${serverUrl.replace(/\/$/, '')}${endpoint}`;
  const headers = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const res = await request(url, method, headers, data, timeoutMs);
  if (res.status >= 400) {
    throw new Error(`API error ${res.status}: ${JSON.stringify(res.data)}`);
  }
  return res.data;
}
