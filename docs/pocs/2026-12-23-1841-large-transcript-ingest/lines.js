'use strict';

const fs = require('fs');
const { kindOf } = require('./slim');

const CHUNK = 1024 * 1024;

/** Async line reader over a stream of buffers: yields each line as a Buffer without '\n'. */
async function* readLines(stream, onChunk) {
  let pending = [];
  for await (const chunk of stream) {
    onChunk?.(chunk);
    let from = 0;
    for (;;) {
      const nl = chunk.indexOf(10, from);
      if (nl === -1) break;
      const piece = chunk.subarray(from, nl);
      yield pending.length === 0 ? piece : Buffer.concat([...pending, piece]);
      pending = [];
      from = nl + 1;
    }
    // Copy: the tail must not keep the whole chunk alive.
    if (from < chunk.length) pending.push(Buffer.from(chunk.subarray(from)));
  }
  if (pending.length > 0) yield Buffer.concat(pending);
}

/** Append-only file of normalised JSON lines plus the end offset of each line. */
class SpoolWriter {
  constructor(file) {
    this.file = file;
    this.fd = fs.openSync(file, 'w');
    this.ends = [];
    this.kinds = [];
    this.size = 0;
    this.parts = [];
    this.buffered = 0;
  }
  push(json, rec) {
    if (rec !== undefined) this.kinds.push(kindOf(rec));
    const b = Buffer.from(`${json}\n`);
    this.parts.push(b);
    this.size += b.length;
    this.buffered += b.length;
    this.ends.push(this.size);
    if (this.buffered >= CHUNK) this.flush();
  }
  flush() {
    if (this.parts.length === 0) return;
    fs.writevSync(this.fd, this.parts);
    this.parts = [];
    this.buffered = 0;
  }
  close() {
    this.flush();
    fs.closeSync(this.fd);
    return Float64Array.from(this.ends);
  }
}

/**
 * Array-like view of a spool file. It has the members the extractors use on `lines` (iteration,
 * forEach, length, at, filter) and parses lines on the fly, so every pass re-reads the file and
 * only the current line is in memory. Synchronous, as the extractors are.
 */
class DiskLines {
  constructor(file, ends, kinds) {
    this.fd = fs.openSync(file, 'r');
    this.ends = ends;
    this.kinds = kinds?.length > 0 ? kinds : null;
    this.length = ends.length;
    this.passes = 0;
  }
  *raw(from = 0, to = this.length) {
    let buf = Buffer.allocUnsafe(CHUNK);
    let i = from;
    while (i < to) {
      const start = i === 0 ? 0 : this.ends[i - 1];
      let j = i + 1;
      while (j < to && this.ends[j] - start <= CHUNK) j++;
      const size = this.ends[j - 1] - start;
      const target = size > buf.length ? Buffer.allocUnsafe(size) : buf;
      for (let got = 0; got < size; ) got += fs.readSync(this.fd, target, got, size - got, start + got);
      let p = 0;
      for (; i < j; i++) {
        const end = this.ends[i] - start;
        yield target.utf8Slice(p, end - 1);
        p = end;
      }
    }
  }
  *[Symbol.iterator]() {
    this.passes += 1;
    for (const json of this.raw()) yield JSON.parse(json);
  }
  forEach(fn) {
    let i = 0;
    for (const line of this) fn(line, i++);
  }
  /** A view that parses only lines of these kinds; `forEach` still passes the real line index. */
  only(kinds) {
    const wanted = new Set([...kinds, '?']);
    const self = this;
    function* walk() {
      self.passes += 1;
      const picked = [];
      self.kinds.forEach((kind, i) => {
        if (wanted.has(kind)) picked.push(i);
      });
      for (let a = 0; a < picked.length; ) {
        let b = a + 1;
        while (b < picked.length && picked[b] === picked[b - 1] + 1) b++;
        let i = picked[a];
        for (const json of self.raw(picked[a], picked[b - 1] + 1)) yield [i++, JSON.parse(json)];
        a = b;
      }
    }
    return {
      length: this.length,
      at: (i) => self.at(i),
      *[Symbol.iterator]() {
        for (const [, rec] of walk()) yield rec;
      },
      forEach(fn) {
        for (const [i, rec] of walk()) fn(rec, i);
      },
    };
  }
  filter(fn) {
    const out = [];
    for (const line of this) if (fn(line)) out.push(line);
    return out;
  }
  at(i) {
    for (const json of this.raw(i, i + 1)) return JSON.parse(json);
    return undefined;
  }
  close() {
    fs.closeSync(this.fd);
  }
}

module.exports = { readLines, SpoolWriter, DiskLines };
