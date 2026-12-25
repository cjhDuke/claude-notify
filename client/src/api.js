import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { URL } from 'node:url';
import { loadConfig } from './config.js';

export function resolveProxyUrl(explicitProxy) {
  if (explicitProxy !== undefined && explicitProxy !== null) {
    return explicitProxy;
  }
  const cfg = loadConfig();
  return cfg.proxyUrl || process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || '';
}

export function createProxyAgent(proxyUrl, isHttps = true) {
  if (!proxyUrl) return undefined;
  const parsedProxy = new URL(proxyUrl);
  const BaseAgent = isHttps ? https.Agent : http.Agent;

  class HttpConnectAgent extends BaseAgent {
    createConnection(options, callback) {
      const targetHost = options.servername || options.host || options.hostname;
      const targetPort = options.port || (isHttps ? 443 : 80);

      const proxyReq = http.request({
        host: parsedProxy.hostname,
        port: parsedProxy.port || 80,
        method: 'CONNECT',
        path: `${targetHost}:${targetPort}`,
        headers: {
          Host: `${targetHost}:${targetPort}`
        }
      });

      proxyReq.on('connect', (res, socket) => {
        if (res.statusCode !== 200) {
          socket.destroy();
          callback(new Error(`Proxy CONNECT failed with status ${res.statusCode}`));
          return;
        }
        if (isHttps) {
          const tlsSocket = tls.connect({
            socket,
            servername: targetHost,
            rejectUnauthorized: options.rejectUnauthorized !== false
          });
          callback(null, tlsSocket);
        } else {
          callback(null, socket);
        }
      });

      proxyReq.on('error', (err) => callback(err));
      proxyReq.end();
    }
  }

  return new HttpConnectAgent({ keepAlive: false });
}

function request(urlStr, method, headers, data, timeoutMs = 15000, explicitProxy) {
  return new Promise((resolve, reject) => {
    try {
      const parsed = new URL(urlStr);
      const isHttps = parsed.protocol === 'https:';
      const lib = isHttps ? https : http;
      const payload = data ? JSON.stringify(data) : null;

      // Never proxy localhost / 127.0.0.1
      const isLocal = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '::1';
      const proxyUrl = isLocal ? '' : resolveProxyUrl(explicitProxy);
      const agent = proxyUrl ? createProxyAgent(proxyUrl, isHttps) : undefined;

      const opts = {
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(headers || {})
        },
        timeout: timeoutMs,
        ...(agent ? { agent } : {})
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

export async function apiCall(serverUrl, endpoint, method = 'GET', token = '', data = null, timeoutMs = 15000, explicitProxy) {
  const url = `${serverUrl.replace(/\/$/, '')}${endpoint}`;
  const headers = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const res = await request(url, method, headers, data, timeoutMs, explicitProxy);
  if (res.status >= 400) {
    throw new Error(`API error ${res.status}: ${JSON.stringify(res.data)}`);
  }
  return res.data;
}
