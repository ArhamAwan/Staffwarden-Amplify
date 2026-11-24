'use strict';
class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; if (extra) this.extra = extra; }
}
function need(cond, status, msg) { if (!cond) throw new HttpError(status, msg); }
function str(v, name, max = 200) {
  need(typeof v === 'string' && v.trim().length > 0 && v.length <= max, 400, `${name} is required`);
  return v.trim();
}
function optStr(v, name, max = 500) {
  if (v == null || v === '') return null;
  need(typeof v === 'string' && v.length <= max, 400, `${name} is too long`);
  return v.trim() || null;
}
function int(v, name, min, max) {
  need(Number.isInteger(v) && v >= min && v <= max, 400, `${name} must be an integer ${min}-${max}`);
  return v;
}
function isoDate(v, name) {
  need(typeof v === 'string' && !Number.isNaN(Date.parse(v)), 400, `${name} must be an ISO date`);
  return new Date(v).toISOString();
}
// Reads a request body up to `max` bytes. Past the limit it stops keeping the bytes and fails with `tooBig`,
// but the request is never torn down mid-read: the answer (413) can still be sent, and the connection is
// closed once that answer has gone. (A request destroyed while being read leaves no socket to answer on.)
function readLimited(req, max, tooBig) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0, over = false, settled = false;
    const done = (fn, v) => { if (!settled) { settled = true; fn(v); } };
    const declared = Number(req.headers && req.headers['content-length']);
    if (declared > max) over = true;
    if (over) { req.on('data', () => {}); req.on('error', () => {}); return done(reject, tooBig()); }
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > max) { over = true; chunks.length = 0; done(reject, tooBig()); return; }
      chunks.push(c);
    });
    req.on('end', () => done(resolve, Buffer.concat(chunks)));
    req.on('error', (e) => done(reject, e));
    req.on('close', () => done(reject, new HttpError(400, 'The request was cut off')));
  });
}
// After an answer to a request that was too big, stop reading the rest of it.
function closeAfter(res) { try { res.on('finish', () => { try { res.socket && res.socket.destroySoon ? res.socket.destroySoon() : res.req && res.req.destroy(); } catch { /* already gone */ } }); } catch { /* fine */ } }
module.exports = { HttpError, need, str, optStr, int, isoDate, readLimited, closeAfter };
