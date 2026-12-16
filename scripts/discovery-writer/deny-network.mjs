/**
 * Test preload. Turns outbound network calls into thrown errors so the
 * packaged writer can be started offline. It does not open a socket itself.
 */
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

function deny(name) {
  return () => {
    const error = new Error(`network call refused during packaging proof: ${name}`);
    error.code = "DEXOMO_NETWORK_REFUSED";
    throw error;
  };
}

net.Socket.prototype.connect = deny("net.Socket.connect");
net.connect = deny("net.connect");
net.createConnection = deny("net.createConnection");
tls.connect = deny("tls.connect");
dns.lookup = deny("dns.lookup");
dns.resolve = deny("dns.resolve");
dns.promises.lookup = deny("dns.promises.lookup");
http.request = deny("http.request");
http.get = deny("http.get");
https.request = deny("https.request");
https.get = deny("https.get");
globalThis.fetch = deny("fetch");
