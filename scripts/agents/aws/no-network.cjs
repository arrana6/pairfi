/* eslint-disable @typescript-eslint/no-require-imports */
// Preload for local phase-one validation. Mocks may replace fetch, but real sockets
// and DNS are blocked, including connections to localhost databases and listeners.
const net = require('node:net');
const dgram = require('node:dgram');
const dns = require('node:dns');
const { syncBuiltinESMExports } = require('node:module');
const deny = () => { throw new Error('Phase-one validation forbids network connections and service listeners'); };
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // Node child-process IPC may use a Unix socket; never permit a TCP destination.
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if ((typeof options === 'string' && options.startsWith('/')) || (options && typeof options.path === 'string')) return connect.apply(this, args);
  return deny();
};
net.Server.prototype.listen = deny;
dgram.Socket.prototype.bind = deny;
dgram.Socket.prototype.send = deny;
dns.lookup = deny;
dns.resolve = deny;
dns.promises.lookup = deny;
dns.promises.resolve = deny;
globalThis.fetch = async () => deny();
syncBuiltinESMExports();
