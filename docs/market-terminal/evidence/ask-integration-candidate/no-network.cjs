// Fixture-only safety boundary. Tests replace fetch with their synthetic transport.
const net = require('node:net');
const tls = require('node:tls');
function denied() { throw new Error('Integration fixture forbids real sockets and listening services'); }
net.Socket.prototype.connect = denied;
net.Server.prototype.listen = denied;
tls.connect = denied;
globalThis.fetch = async () => { throw new Error('Integration fixture requires a mocked fetch'); };
