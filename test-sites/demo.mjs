import { createServer } from "node:http";
import { readFileSync } from "node:fs";
const fixture = readFileSync(new URL("demo.html", import.meta.url));
let receipts = 0;
createServer((req, res) => {
  if (req.headers.origin !== "http://127.0.0.1:3000" ||
      req.url !== "/collect" || req.method !== "POST") {
    res.writeHead(403).end();
    return;
  }
  req.resume();
  req.on("end", () => {
    res.writeHead(200, {
      "Access-Control-Allow-Origin": "http://127.0.0.1:3000",
      "Content-Type": "text/plain",
    });
    res.end("Second origin received early request #" + ++receipts + " before submission.");
  });
}).listen(3001, "127.0.0.1");
createServer((req, res) => {
  if (req.url === "/receipts" && req.method === "GET") {
    res.writeHead(200, {"Cache-Control": "no-store"}).end(String(receipts));
    return;
  }
  if (req.method === "POST" && req.url === "/collect") {
    req.resume();
    res.end("Local server received the test call.");
    return;
  }
  if (req.url !== "/") {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy":
      "default-src 'self'; connect-src 'self' http://127.0.0.1:3001; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  });
  res.end(fixture);
}).listen(3000, "127.0.0.1", () => {
  console.log("Synthetic demo at http://127.0.0.1:3000");
});
