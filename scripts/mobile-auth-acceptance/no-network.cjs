/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS is required for the Node preload and build tools. */
// Preloaded in test processes. Playwright separately blocks external browser requests.
const net = require('node:net');
const tls = require('node:tls');
const dns = require('node:dns');
const dgram = require('node:dgram');
const fs = require('node:fs');
const { syncBuiltinESMExports } = require('node:module');
const ports = new Set((process.env.PAIRFI_GATE_PORTS || '').split(',').filter(Boolean).map(Number));
function deny() {
    const error = new Error('Product gate forbids non-allowlisted network access');
    if (process.env.PAIRFI_GATE_DENIAL_LOG)
        fs.appendFileSync(process.env.PAIRFI_GATE_DENIAL_LOG, `Script: ${process.argv[1]}\n${error.stack}\n`);
    throw error;
}
function permitted(args) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (first && typeof first === 'object') {
        if (typeof first.path === 'string')
            return true; // local IPC only
        return first.host === '127.0.0.1' && ports.has(Number(first.port));
    }
    if (typeof first === 'string' && first.startsWith('/'))
        return true;
    return args[1] === '127.0.0.1' && ports.has(Number(first));
}
for (const [object, key] of [[net.Socket.prototype, 'connect'], [net.Server.prototype, 'listen'], [tls, 'connect']]) {
    const original = object[key];
    object[key] = function (...args) { return permitted(args) ? original.apply(this, args) : deny(); };
}
for (const key of ['resolve', 'resolve4', 'resolve6', 'resolveAny', 'reverse']) {
    dns[key] = deny;
    if (dns.promises[key])
        dns.promises[key] = deny;
}
// Node's server.listen calls dns.lookup even for a literal IP. Resolve that
// literal in memory; all real DNS remains denied, and sockets still require a port.
dns.lookup = (host, options, callback) => {
    if (host !== '127.0.0.1' || ports.size === 0)
        return deny();
    const cb = typeof options === 'function' ? options : callback;
    queueMicrotask(() => options?.all ? cb(null, [{ address: host, family: 4 }]) : cb(null, host, 4));
};
dns.promises.lookup = async (host, options) => {
    if (host !== '127.0.0.1' || ports.size === 0)
        return deny();
    return options?.all ? [{ address: host, family: 4 }] : { address: host, family: 4 };
};
dgram.Socket.prototype.bind = deny;
dgram.Socket.prototype.send = deny;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !ports.has(Number(url.port)))
        return deny();
    return originalFetch(input, { ...init, redirect: 'error' });
};
syncBuiltinESMExports();
