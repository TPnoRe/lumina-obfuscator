/**
 * Lumina Obfuscator v3 — Hardened Luau / Roblox Lua Obfuscation Engine
 * Pure JS, zero external dependencies, designed for Cloudflare Workers & Pages.
 */

const LUAU_KEYWORDS = new Set([
  "and", "break", "do", "else", "elseif", "end", "false", "for",
  "function", "if", "in", "local", "nil", "not", "or", "repeat",
  "return", "then", "true", "until", "while",
  // Luau contextual keywords (never mangle)
  "continue", "export", "type", "typeof", "self",
]);

const ROBLOX_GLOBALS = new Set([
  "game", "workspace", "script", "plugin", "shared", "_G", "_VERSION",
  "task", "math", "string", "table", "bit32", "utf8", "coroutine",
  "os", "debug", "buffer", "vector", "Instance", "Vector2", "Vector3",
  "CFrame", "Color3", "UDim", "UDim2", "Rect", "Region3", "BrickColor",
  "TweenInfo", "NumberRange", "NumberSequence", "ColorSequence",
  "Enum", "Ray", "RaycastParams", "OverlapParams", "Random",
  "print", "warn", "error", "assert", "pcall", "xpcall", "type",
  "typeof", "tonumber", "tostring", "select", "next", "pairs", "ipairs",
  "unpack", "rawget", "rawset", "rawequal", "rawlen", "setmetatable",
  "getmetatable", "require", "loadstring", "load", "tick", "time", "wait",
  "spawn", "delay", "getfenv", "setfenv", "newproxy",
  // Common executor globals
  "getgenv", "getrenv", "getreg", "getgc", "getinstances", "getnilinstances",
  "getcustomasset", "getsynasset", "writefile", "readfile", "isfile",
  "isfolder", "makefolder", "delfile", "delfolder", "listfiles",
  "appendfile", "loadfile", "request", "http_request", "syn", "hookfunction",
  "hookmetamethod", "getrawmetatable", "setrawmetatable", "setreadonly",
  "isreadonly", "checkcaller", "newcclosure", "iscclosure", "islclosure",
  "clonefunction", "cloneref", "identifyexecutor", "setclipboard",
]);

// Globals safe to pack into a single obfuscated environment table (1 local total!)
const ALIASABLE_GLOBALS = [
  "game", "workspace", "task", "math", "string", "table", "bit32",
  "pcall", "xpcall", "tostring", "tonumber", "pairs", "ipairs",
  "next", "select", "type", "typeof", "print", "warn", "error", "assert",
];

function randInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(0, i);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Format an unsigned integer into Luau mixed-radix notation (0x.., 0X.., 0b.., 0B.. with _ separators).
 */
function formatLuauRadix(n, seed = 0) {
  const v = n < 0 ? (Math.floor(n) >>> 0) : Math.floor(n);
  if (v === 0) return (seed % 2 === 0) ? "0x0" : "0B0";
  if (v > 0xffffffff) return String(v);
  const pick = (v + seed) % 4;
  if (pick === 0) {
    let h = v.toString(16).toUpperCase();
    if (h.length >= 3) h = h.slice(0, -2) + "_" + h.slice(-2);
    return (seed % 2 === 0 ? "0x" : "0X") + h;
  }
  if (pick === 1 && v <= 65535) {
    let b = v.toString(2);
    if (b.length >= 4) b = b.slice(0, -2) + "__" + b.slice(-2);
    return (seed % 2 === 0 ? "0b" : "0B") + b;
  }
  if (pick === 2) {
    return "0x" + v.toString(16);
  }
  return String(v);
}

/**
 * Generate randomized short 1-2 char keys (a8, Z8, cr, K, etc.) for table dispatchers.
 */
function makeShortKeyPool(count) {
  const first = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const rest = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const used = new Set(["and", "do", "end", "for", "if", "in", "not", "or"]);
  const out = [];
  while (out.length < count) {
    const len = out.length < 18 ? 1 : 2;
    let k = first[randInt(0, first.length - 1)];
    if (len === 2) k += rest[randInt(0, rest.length - 1)];
    if (!used.has(k)) {
      used.add(k);
      out.push(k);
    }
  }
  return shuffleArray(out);
}

/**
 * Generate high-entropy lookalike identifiers (I, l, 1, _) of variable length (12-20).
 */
function makeMangledName(counter, usedSet) {
  const firstChars = "Il";
  const bodyChars = "Il1_";
  let name = "";
  let attempt = 0;
  const targetLen = 12 + (counter % 8);
  do {
    let n = (counter * 37 + attempt * 23 + randInt(1, 997)) >>> 0;
    name = firstChars[n % firstChars.length];
    for (let i = 0; i < targetLen; i++) {
      n = ((n * 1664525 + 1013904223) >>> 0) + randInt(1, 31);
      name += bodyChars[n % bodyChars.length];
    }
    attempt++;
  } while (usedSet && usedSet.has(name));
  if (usedSet) usedSet.add(name);
  return name;
}

function decodeLuaQuotedString(raw) {
  const quote = raw[0];
  if ((quote !== '"' && quote !== "'") || raw.length < 2) return null;
  const inner = raw.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch !== "\\") {
      const code = inner.charCodeAt(i);
      if (code < 0x80) {
        bytes.push(code);
      } else {
        const utf8 = new TextEncoder().encode(ch);
        for (const b of utf8) bytes.push(b);
      }
      continue;
    }
    i++;
    if (i >= inner.length) return null;
    const esc = inner[i];
    if (esc === "a") bytes.push(7);
    else if (esc === "b") bytes.push(8);
    else if (esc === "f") bytes.push(12);
    else if (esc === "n") bytes.push(10);
    else if (esc === "r") bytes.push(13);
    else if (esc === "t") bytes.push(9);
    else if (esc === "v") bytes.push(11);
    else if (esc === "\\" || esc === '"' || esc === "'" || esc === "\n") {
      bytes.push(esc.charCodeAt(0));
    } else if (esc === "z") {
      while (i + 1 < inner.length && /\s/.test(inner[i + 1])) i++;
    } else if (esc === "x") {
      const hex = inner.slice(i + 1, i + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) return null;
      bytes.push(parseInt(hex, 16));
      i += 2;
    } else if (esc === "u") {
      if (inner[i + 1] !== "{") return null;
      const close = inner.indexOf("}", i + 2);
      if (close < 0) return null;
      const cp = parseInt(inner.slice(i + 2, close), 16);
      if (!Number.isFinite(cp) || cp > 0x10ffff) return null;
      const utf8 = new TextEncoder().encode(String.fromCodePoint(cp));
      for (const b of utf8) bytes.push(b);
      i = close;
    } else if (/[0-9]/.test(esc)) {
      let digits = esc;
      if (i + 1 < inner.length && /[0-9]/.test(inner[i + 1])) {
        digits += inner[++i];
        if (i + 1 < inner.length && /[0-9]/.test(inner[i + 1])) {
          digits += inner[++i];
        }
      }
      const val = parseInt(digits, 10);
      if (val > 255) return null;
      bytes.push(val);
    } else {
      return null;
    }
  }
  return bytes;
}

export function tokenizeLuau(src) {
  const tokens = [];
  const len = src.length;
  let i = 0;

  const matchLongBracket = (pos) => {
    if (src[pos] !== "[") return -1;
    let eq = 0;
    let j = pos + 1;
    while (j < len && src[j] === "=") {
      eq++;
      j++;
    }
    if (j < len && src[j] === "[") return eq;
    return -1;
  };

  const readLongBracket = (pos, eqCount) => {
    const j = pos + 2 + eqCount;
    const closeSeq = "]" + "=".repeat(eqCount) + "]";
    const endIdx = src.indexOf(closeSeq, j);
    if (endIdx < 0) return len;
    return endIdx + closeSeq.length;
  };

  while (i < len) {
    const ch = src[i];

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n" || ch === "\v" || ch === "\f") {
      let j = i + 1;
      while (j < len && (src[j] === " " || src[j] === "\t" || src[j] === "\r" || src[j] === "\n" || src[j] === "\v" || src[j] === "\f")) {
        j++;
      }
      tokens.push({ type: "ws", value: src.slice(i, j) });
      i = j;
      continue;
    }

    if (ch === "-" && src[i + 1] === "-") {
      const eq = matchLongBracket(i + 2);
      if (eq >= 0) {
        const end = readLongBracket(i + 2, eq);
        tokens.push({ type: "comment", value: src.slice(i, end) });
        i = end;
      } else {
        let j = i + 2;
        while (j < len && src[j] !== "\n") j++;
        tokens.push({ type: "comment", value: src.slice(i, j) });
        i = j;
      }
      continue;
    }

    if (ch === "[") {
      const eq = matchLongBracket(i);
      if (eq >= 0) {
        const end = readLongBracket(i, eq);
        tokens.push({ type: "string", value: src.slice(i, end), longString: true });
        i = end;
        continue;
      }
    }

    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < len) {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === ch) {
          j++;
          break;
        }
        j++;
      }
      tokens.push({ type: "string", value: src.slice(i, j) });
      i = j;
      continue;
    }

    if (ch === "`") {
      let j = i + 1;
      let braceDepth = 0;
      while (j < len) {
        const c = src[j];
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === "{") {
          braceDepth++;
        } else if (c === "}" && braceDepth > 0) {
          braceDepth--;
        } else if (c === "`" && braceDepth === 0) {
          j++;
          break;
        }
        j++;
      }
      tokens.push({ type: "interp", value: src.slice(i, j) });
      i = j;
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === "." && i + 1 < len && /[0-9]/.test(src[i + 1]))) {
      let j = i;
      if (ch === "0" && (src[i + 1] === "x" || src[i + 1] === "X")) {
        j += 2;
        while (j < len && /[0-9a-fA-F_]/.test(src[j])) j++;
      } else if (ch === "0" && (src[i + 1] === "b" || src[i + 1] === "B")) {
        j += 2;
        while (j < len && /[01_]/.test(src[j])) j++;
      } else {
        while (j < len && /[0-9_]/.test(src[j])) j++;
        if (j < len && src[j] === "." && src[j + 1] !== ".") {
          j++;
          while (j < len && /[0-9_]/.test(src[j])) j++;
        }
        if (j < len && (src[j] === "e" || src[j] === "E")) {
          j++;
          if (j < len && (src[j] === "+" || src[j] === "-")) j++;
          while (j < len && /[0-9_]/.test(src[j])) j++;
        }
      }
      tokens.push({ type: "number", value: src.slice(i, j) });
      i = j;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[A-Za-z0-9_]/.test(src[j])) j++;
      const word = src.slice(i, j);
      tokens.push({
        type: LUAU_KEYWORDS.has(word) ? "keyword" : "ident",
        value: word,
      });
      i = j;
      continue;
    }

    const three = src.slice(i, i + 3);
    if (three === "..." || three === "..=" || three === "//=") {
      tokens.push({ type: "op", value: three });
      i += 3;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (
      two === ".." || two === "==" || two === "~=" || two === "<=" ||
      two === ">=" || two === "//" || two === "::" || two === "->" ||
      two === "+=" || two === "-=" || two === "*=" || two === "/=" ||
      two === "%=" || two === "^="
    ) {
      tokens.push({ type: "op", value: two });
      i += 2;
      continue;
    }

    tokens.push({ type: "op", value: ch });
    i++;
  }

  return tokens;
}

function needsSpaceBetween(prev, next) {
  if (!prev || !next) return false;
  if (/[A-Za-z0-9_]$/.test(prev.value) && /^[A-Za-z0-9_]/.test(next.value)) return true;
  if (prev.value === "-" && next.value.startsWith("-")) return true;
  if (prev.value === "." && (next.type === "number" || next.value.startsWith("."))) return true;
  if (prev.value === ".." && (next.value.startsWith(".") || next.type === "number")) return true;
  if (prev.type === "op" && prev.value === "[" && next.type === "op" && (next.value === "[" || next.value === "=")) return true;
  return false;
}

function mangleLocalIdentifiers(tokens, usedNames) {
  const scopes = [new Map()];
  let counter = 1;

  const lookup = (name) => {
    for (let s = scopes.length - 1; s >= 0; s--) {
      if (scopes[s].has(name)) return scopes[s].get(name);
    }
    return null;
  };

  const declare = (name) => {
    if (!name || name === "_" || LUAU_KEYWORDS.has(name) || ROBLOX_GLOBALS.has(name)) return name;
    const mangled = makeMangledName(counter++, usedNames);
    scopes[scopes.length - 1].set(name, mangled);
    return mangled;
  };

  const pushScope = () => scopes.push(new Map());
  const popScope = () => { if (scopes.length > 1) scopes.pop(); };

  const out = [];
  let braceDepth = 0;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const next = i + 1 < tokens.length ? tokens[i + 1] : null;

    if (t.type === "op" && t.value === "{") braceDepth++;
    if (t.type === "op" && t.value === "}" && braceDepth > 0) braceDepth--;

    if (t.type === "keyword") {
      if (t.value === "function") {
        if (prev && prev.type === "keyword" && prev.value === "local" && next && next.type === "ident") {
          const mangled = declare(next.value);
          out.push(t);
          out.push({ type: "ident", value: mangled });
          i++;
          pushScope();
          let p = i + 1;
          if (p < tokens.length && tokens[p].value === "(") {
            p++;
            while (p < tokens.length && tokens[p].value !== ")") {
              if (tokens[p].type === "ident" && (!tokens[p + 1] || tokens[p + 1].value !== ":")) {
                const before = tokens[p - 1];
                if (!before || (before.value !== ":" && before.value !== ".")) {
                  tokens[p] = { type: "ident", value: declare(tokens[p].value) };
                }
              }
              p++;
            }
          }
          continue;
        }
        pushScope();
        out.push(t);
        continue;
      }
      if (t.value === "do" || t.value === "then" || t.value === "repeat") {
        pushScope();
        out.push(t);
        continue;
      }
      if (t.value === "else") {
        popScope();
        pushScope();
        out.push(t);
        continue;
      }
      if (t.value === "elseif") {
        popScope();
        out.push(t);
        continue;
      }
      if (t.value === "end" || t.value === "until") {
        popScope();
        out.push(t);
        continue;
      }
      if (t.value === "local") {
        out.push(t);
        if (next && next.type === "ident") {
          let j = i + 1;
          while (j < tokens.length) {
            if (tokens[j].type === "ident") {
              const mangled = declare(tokens[j].value);
              out.push({ type: "ident", value: mangled });
              j++;
              if (j < tokens.length && tokens[j].value === ":") {
                out.push(tokens[j++]);
                let angle = 0;
                while (j < tokens.length) {
                  if (tokens[j].value === "<") angle++;
                  else if (tokens[j].value === ">" && angle > 0) angle--;
                  else if (angle === 0 && (tokens[j].value === "," || tokens[j].value === "=")) break;
                  out.push(tokens[j++]);
                }
              }
              if (j < tokens.length && tokens[j].value === ",") {
                out.push(tokens[j++]);
                continue;
              }
              break;
            }
            break;
          }
          i = j - 1;
        }
        continue;
      }
      if (t.value === "for") {
        pushScope();
        out.push(t);
        let j = i + 1;
        while (j < tokens.length && tokens[j].type === "ident") {
          const mangled = declare(tokens[j].value);
          out.push({ type: "ident", value: mangled });
          j++;
          if (j < tokens.length && tokens[j].value === ",") {
            out.push(tokens[j++]);
          } else {
            break;
          }
        }
        i = j - 1;
        continue;
      }
    }

    if (t.type === "ident") {
      const isProperty = prev && (prev.value === "." || prev.value === ":" || prev.value === "::");
      const isTableKey =
        braceDepth > 0 &&
        prev &&
        (prev.value === "{" || prev.value === "," || prev.value === ";") &&
        next &&
        next.value === "=";
      if (!isProperty && !isTableKey) {
        const mapped = lookup(t.value);
        if (mapped) {
          out.push({ type: "ident", value: mapped });
          continue;
        }
      }
    }

    out.push(t);
  }

  return out;
}

/**
 * Encrypts a UTF-8 byte array with rolling accumulator + 16-byte XOR key + per-entry salt.
 */
function encodeOnDemandBlob(bytes, xorKey, salt) {
  const out = new Array(bytes.length);
  let acc = salt;
  for (let i = 0; i < bytes.length; i++) {
    const p = bytes[i];
    const k = xorKey[i % xorKey.length];
    const mask = (k ^ ((acc + i) & 255)) & 255;
    out[i] = ((p ^ mask) + ((salt + i * 7) & 255)) & 255;
    acc = (acc * 33 + p + 17) & 65535;
  }
  return out;
}

/**
 * Generates an MBA (Mixed Boolean-Arithmetic) expression evaluating to integer `num` with mixed-radix constants.
 */
function encodeMbaNumber(num, bxorRef, bandRef, borRef, seed) {
  const mode = seed % 4;
  if (mode === 0) {
    const a = randInt(100, 50000);
    const b = randInt(100, 50000);
    const c = a + b - num;
    const cExpr = c >= 0 ? `-${formatLuauRadix(c, seed + 1)}` : `+${formatLuauRadix(-c, seed + 2)}`;
    return `((${bandRef}(${formatLuauRadix(a, seed)},${formatLuauRadix(b, seed + 3)})+${borRef}(${formatLuauRadix(a, seed)},${formatLuauRadix(b, seed + 3)}))${cExpr})`;
  }
  if (mode === 1) {
    const a = randInt(50, 20000);
    const b = randInt(50, 20000);
    const c = a + b - num;
    const cExpr = c >= 0 ? `-${formatLuauRadix(c, seed + 1)}` : `+${formatLuauRadix(-c, seed + 2)}`;
    return `(${bxorRef}(${formatLuauRadix(a, seed)},${formatLuauRadix(b, seed + 4)})+2*${bandRef}(${formatLuauRadix(a, seed)},${formatLuauRadix(b, seed + 4)})${cExpr})`;
  }
  if (mode === 2) {
    const m1 = randInt(1000, 99999);
    const m2 = randInt(1000, 99999);
    const d = randInt(10, 999);
    const xored = ((num ^ m1 ^ m2) >>> 0) + d;
    return `(${bxorRef}(${bxorRef}(${formatLuauRadix(xored, seed)}-${formatLuauRadix(d, seed + 1)},${formatLuauRadix(m1, seed + 2)}),${formatLuauRadix(m2, seed + 3)}))`;
  }
  const p = randInt(3, 97);
  const m = randInt(1000, 65000);
  const x = (num ^ m) >>> 0;
  const fake = randInt(1, 9999);
  return `(((${formatLuauRadix(p, seed)}*${formatLuauRadix(p, seed)}+${formatLuauRadix(p, seed)})%0x2==0)and ${bxorRef}(${formatLuauRadix(x, seed + 1)},${formatLuauRadix(m, seed + 2)})or ${formatLuauRadix(fake, seed + 3)})`;
}

/**
 * Polymorphic Multi-Shard RC4 + Shuffled Base64 + Anti-Hook Loader (Lumina v3 Luarmor-style Dispatcher)
 * Styled as `return({ ... }):Entry()(...)` with mixed-radix constants, decoy methods, and repeat/until state VM.
 */
function buildChunkPackLoaderV3(innerCode, usedNames, antiDump) {
  const bytes = new TextEncoder().encode(innerCode);

  const shardCount = bytes.length > 60000 ? 4 : bytes.length > 4000 ? 3 : 2;
  const shardSize = Math.ceil(bytes.length / shardCount);
  const shardsRaw = [];
  for (let s = 0; s < shardCount; s++) {
    shardsRaw.push(bytes.subarray(s * shardSize, (s + 1) * shardSize));
  }

  const alphaArr = shuffleArray("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".split(""));
  const alpha = alphaArr.join("");
  const padChar = "=";

  const encodeB64 = (u8) => {
    let out = "";
    for (let i = 0; i < u8.length; i += 3) {
      const b0 = u8[i];
      const has1 = i + 1 < u8.length;
      const has2 = i + 2 < u8.length;
      const b1 = has1 ? u8[i + 1] : 0;
      const b2 = has2 ? u8[i + 2] : 0;
      const n = (b0 << 16) | (b1 << 8) | b2;
      out += alphaArr[(n >>> 18) & 63];
      out += alphaArr[(n >>> 12) & 63];
      out += has1 ? alphaArr[(n >>> 6) & 63] : padChar;
      out += has2 ? alphaArr[n & 63] : padChar;
    }
    return out;
  };

  const masterKey = Array.from({ length: 16 }, () => randInt(17, 241));
  const shardSalts = Array.from({ length: shardCount }, () => randInt(1, 255));

  let chk = 2166136261;
  const packedShards = [];

  for (let s = 0; s < shardCount; s++) {
    const plain = shardsRaw[s];
    const salt = shardSalts[s];
    const S = new Uint8Array(256);
    for (let i = 0; i < 256; i++) S[i] = i;
    let j = 0;
    for (let i = 0; i < 256; i++) {
      const k = (masterKey[i % 16] ^ ((salt + i * 3) & 255)) & 255;
      j = (j + S[i] + k) & 255;
      const tmp = S[i]; S[i] = S[j]; S[j] = tmp;
    }
    const enc = new Uint8Array(plain.length);
    let iIdx = 0, jIdx = 0;
    for (let p = 0; p < plain.length; p++) {
      const b = plain[p];
      chk = (((chk ^ b) >>> 0) * 65521) % 4294967296;
      iIdx = (iIdx + 1) & 255;
      jIdx = (jIdx + S[iIdx]) & 255;
      const tmp = S[iIdx]; S[iIdx] = S[jIdx]; S[jIdx] = tmp;
      const ks = S[(S[iIdx] + S[jIdx]) & 255];
      enc[p] = (b ^ ks) & 255;
    }
    packedShards.push(encodeB64(enc));
  }
  const expectedChk = chk;

  // Short Luarmor-style table keys & parameter names
  const keys = makeShortKeyPool(50);
  const kBxor = keys[0], kRsh = keys[1], kLsh = keys[2], kBand = keys[3], kRot = keys[4];
  const kChar = keys[5], kByte = keys[6], kCat = keys[7], kNew = keys[8], kLoad = keys[9];
  const kPcall = keys[10], kDbg = keys[11], kIsC = keys[12], kIpairs = keys[13], kType = keys[14];
  const kMath = keys[15], kCoro = keys[16], kBuf = keys[17], kAlpha = keys[18], kShards = keys[19];
  const kSalts = keys[20], kKey = keys[21], kEntry = keys[22], kEnv = keys[23], kInit = keys[24];
  const kDec = keys[25], kChk = keys[26], kTrap = keys[27], kDecoy1 = keys[28], kDecoy2 = keys[29];
  const kDecoy3 = keys[30], kDecoy4 = keys[31], kDecoy5 = keys[32], kDecoy6 = keys[33];

  const [j, k, C, b, x, J, f, U, V, F, p, c, u, m, w, d, e, y, z, q] =
    shuffleArray("jkCbxJfUVFpcumwdeyzq".split(""));

  const opEnv = randInt(1001, 2400);
  const opInit = randInt(2401, 3900);
  const opDecode = randInt(3901, 5400);
  const opChk = randInt(5401, 6900);
  const opTrap = randInt(6901, 8400);
  const opExit = randInt(8401, 9999);

  const hx = (n, s = 0) => formatLuauRadix(n, s);

  const guardCode = antiDump
    ? `if ${j}.${kDbg} then for _,${z} in ${j}.${kIpairs}({${j}.${kBxor},${j}.${kChar},${j}.${kByte},${j}.${kCat},${j}.${kLoad},${j}.${kPcall}})do if ${z} and ${j}.${kDbg}(${z},"s")~="[C]" then ${b}[${hx(1, 1)}]=${hx(1, 2)};end;end;end;` +
      `if ${j}.${kIsC} and ${j}.${kLoad} and not(${j}.${kIsC}(${j}.${kLoad}))then ${b}[${hx(1, 1)}]=${hx(1, 2)};end;` +
      `if ${j}.${kLoad} then local ${q},${m}=${j}.${kLoad}("@");if ${q}~=nil or ${j}.${kType}(${m})~="string" then ${b}[${hx(1, 1)}]=${hx(1, 2)};end;end;`
    : "";

  const tblEntries = shuffleArray([
    `${kMath}=math`,
    `${kCoro}=coroutine`,
    `${kBuf}=buffer`,
    `${kNew}=table.create`,
    `${kCat}=table.concat`,
    `${kChar}=string.char`,
    `${kByte}=string.byte`,
    `${kBxor}=bit32 and bit32.bxor`,
    `${kRsh}=bit32 and bit32.rshift`,
    `${kLsh}=bit32 and bit32.lshift`,
    `${kBand}=bit32 and bit32.band`,
    `${kRot}=bit32 and bit32.rrotate`,
    `${kLoad}=loadstring or load`,
    `${kPcall}=pcall`,
    `${kDbg}=debug and debug.info`,
    `${kIsC}=iscclosure`,
    `${kIpairs}=ipairs`,
    `${kType}=type`,
    `${kAlpha}="${alpha}"`,
    `${kShards}={${packedShards.map((s) => `"${s}"`).join(",")}}`,
    `${kSalts}={${shardSalts.map((n, i) => hx(n, i)).join(",")}}`,
    `${kKey}={${masterKey.map((n, i) => hx(n, i + 3)).join(",")}}`,
    // Decoy helper functions (Luarmor aesthetic)
    `${kDecoy1}=function(${j},${k},${C})local ${b}=${hx(randInt(30, 90), 1)};repeat if ${b}~=${hx(10, 2)} then ${k}=(${k} or ${hx(0)})+${hx(randInt(1, 9))};break;else ${b}=${hx(randInt(11, 29))};continue;end;until false;return ${k};end`,
    `${kDecoy2}=function(${j},${k})return ${k};end`,
    `${kDecoy3}=function(${j},${k},${C},${b})if not(${C}>${k})then return;end;${b}[${hx(1, 3)}]=${C};end`,
    `${kDecoy4}=function(${j},${k},${C})local ${b}=(-${randInt(100000, 999999)}+${j}.${kMath}.abs(${k} or ${hx(0)}));return ${b},${C};end`,
    `${kDecoy5}=function(${j},${k},${C})if ${k}<${hx(125, 1)} then return ${hx(29534, 2)},${k};end;return nil,${k};end`,
    `${kDecoy6}=function(${j},${k},${C},${b})for ${x}=${hx(4, 1)},${hx(248, 2)},${hx(87, 3)} do if not(${x}<=${hx(4, 4)})then break;else ${C}[${hx(1, 5)}]=${k};continue;end;end;end`,
    // Real VM stage methods
    `${kEnv}=function(${j},${b})${guardCode}return ${hx(opInit, 1)};end`,
    `${kInit}=function(${j},${k})for ${C}=${hx(1, 1)},${hx(64, 2)} do ${k}[${j}.${kByte}(${j}.${kAlpha},${C})]=${C}-1;end;return ${hx(opDecode, 2)};end`,
    `${kTrap}=function(${j},${b})${b}[${hx(3, 1)}]={};return ${hx(opExit, 3)};end`,
    `${kDec}=function(${j},${k},${b},${C},${x})local ${J}=${j}.${kNew}(${hx(256, 1)});for ${f}=${hx(0, 1)},${hx(255, 2)} do ${J}[${f}]=${f};end;local ${U}=${hx(0, 3)};for ${f}=${hx(0, 2)},${hx(255, 3)} do local ${V}=${j}.${kBxor}(${j}.${kKey}[(${f}%${hx(16, 1)})+1],(${x}+${f}*${hx(3, 2)}+${b}[${hx(1, 1)}]*${hx(19, 4)})%${hx(256, 5)});${U}=(${U}+${J}[${f}]+${V})%${hx(256, 6)};${J}[${f}],${J}[${U}]=${J}[${U}],${J}[${f}];end;local ${f},${U}=${hx(0, 4)},${hx(0, 5)};local function ${F}(${p})${f}=(${f}+1)%${hx(256, 7)};${U}=(${U}+${J}[${f}])%${hx(256, 8)};${J}[${f}],${J}[${U}]=${J}[${U}],${J}[${f}];local ${c}=${j}.${kBxor}(${p},${J}[(${J}[${f}]+${J}[${U}])%${hx(256, 9)}]);${b}[${hx(2, 1)}]=(${j}.${kBxor}(${b}[${hx(2, 1)}],${c})*${hx(65521, 2)})%${hx(4294967296, 3)};${b}[${hx(3, 1)}][${b}[${hx(4, 1)}]]=${j}.${kChar}(${c});${b}[${hx(4, 1)}]+=${hx(1, 2)};end;for ${p}=${hx(1, 3)},#${C},${hx(4, 2)} do local ${c},${u},${m},${w}=${j}.${kByte}(${C},${p},${p}+${hx(3, 4)});local ${d}=${k}[${c}]or ${hx(0)};local ${e}=${k}[${u}]or ${hx(0)};local ${y}=${m}~=${hx(61, 1)} and(${k}[${m}]or ${hx(0)})or -1;local ${z}=${w}~=${hx(61, 2)} and(${k}[${w}]or ${hx(0)})or -1;${F}(${j}.${kLsh}(${d},${hx(2, 1)})+${j}.${kRsh}(${e},${hx(4, 3)}));if ${y}>=${hx(0)} then ${F}(${j}.${kLsh}(${j}.${kBand}(${e},${hx(15, 2)}),${hx(4, 4)})+${j}.${kRsh}(${y},${hx(2, 2)}));end;if ${z}>=${hx(0)} then ${F}(${j}.${kLsh}(${j}.${kBand}(${y},${hx(3, 5)}),${hx(6, 1)})+${z});end;end;end`,
    `${kChk}=function(${j},${b})if ${b}[${hx(1, 1)}]~=${hx(0)} or ${b}[${hx(2, 1)}]~=${hx(expectedChk, 4)} then return ${hx(opTrap, 1)};end;${b}[${hx(5, 1)}]=${j}.${kLoad}(${j}.${kCat}(${b}[${hx(3, 1)}]));${b}[${hx(3, 1)}]=nil;return ${hx(opExit, 5)};end`,
    `${kEntry}=function(${j},...)local ${k}=${j}.${kNew}(${hx(256, 2)});local ${b}={[${hx(1, 1)}]=${hx(0)},[${hx(2, 1)}]=${hx(2166136261, 1)},[${hx(3, 1)}]={},[${hx(4, 1)}]=${hx(1)},[${hx(5, 1)}]=nil};local ${C}=${hx(opEnv, 2)};repeat if ${C}==${hx(opEnv, 3)} then ${C}=${j}:${kEnv}(${b});continue;elseif ${C}==${hx(opInit, 4)} then ${C}=${j}:${kInit}(${k});continue;elseif ${C}==${hx(opDecode, 5)} then for ${x}=${hx(1, 4)},#${j}.${kShards} do ${j}:${kDec}(${k},${b},${j}.${kShards}[${x}],${j}.${kSalts}[${x}]);end;${C}=${hx(opChk, 6)};continue;elseif ${C}==${hx(opChk, 7)} then ${C}=${j}:${kChk}(${b});continue;elseif ${C}==${hx(opTrap, 8)} then ${C}=${j}:${kTrap}(${b});continue;else break;end;until false;if ${b}[${hx(5, 1)}] then return ${b}[${hx(5, 1)}](...);end;end`,
  ]);

  return `return({${tblEntries.join(",")}}):${kEntry}(...)`;
}

/**
 * Obfuscate Luau / Roblox Lua source code (v3).
 * @param {string} source
 * @param {object} options
 * @returns {{ code: string, stats: object }}
 */
export function obfuscateLuau(source, options = {}) {
  const startMs = Date.now();
  const preset = ["light", "medium", "heavy"].includes(options.preset) ? options.preset : "medium";

  const cfg = {
    stringEncryption: options.stringEncryption ?? (preset !== "light"),
    numberObfuscation: options.numberObfuscation ?? (preset !== "light"),
    renameLocals: options.renameLocals ?? true,
    controlFlow: options.controlFlow ?? (preset !== "light"),
    chunkPack: options.chunkPack ?? (preset === "heavy"),
    propertyEncryption: options.propertyEncryption ?? (preset === "heavy"),
    antiDump: options.antiDump ?? (preset === "heavy"),
    watermark: options.watermark ?? true,
  };

  const usedNames = new Set();

  // 1. Tokenize & strip comments/whitespace
  let tokens = tokenizeLuau(String(source || "")).filter(
    (t) => t.type !== "comment" && t.type !== "ws"
  );

  // 2. Rename local identifiers with high-entropy Il1_ names
  if (cfg.renameLocals) {
    tokens = mangleLocalIdentifiers(tokens, usedNames);
  }

  // 3. Global Aliasing packed into 1 table (saves local slots!)
  const globalTblName = makeMangledName(1500, usedNames);
  const globalSlotMap = new Map();
  const useGlobalAliases = preset !== "light";
  if (useGlobalAliases) {
    const usedGSlots = new Set();
    for (const gName of ALIASABLE_GLOBALS) {
      let slot;
      do { slot = randInt(11, 899); } while (usedGSlots.has(slot));
      usedGSlots.add(slot);
      globalSlotMap.set(gName, slot);
    }
  }

  const refGlobal = (name) => {
    if (useGlobalAliases && globalSlotMap.has(name)) {
      return `${globalTblName}[${globalSlotMap.get(name)}]`;
    }
    return name;
  };

  // 4. On-Demand String & Property Encryption
  const strDecFn = makeMangledName(randInt(1600, 1700), usedNames);
  const poolEntries = []; // { bytes, salt }
  const stringToPoolIdx = new Map();
  const xorKey = Array.from({ length: 16 }, () => randInt(17, 241));

  const internStringCall = (bytes) => {
    const key = bytes.join(",");
    let entry = stringToPoolIdx.get(key);
    if (!entry) {
      const idx = poolEntries.length + 1;
      const salt = randInt(13, 65000);
      poolEntries.push({ bytes, salt });
      entry = { idx, salt };
      stringToPoolIdx.set(key, entry);
    }
    return `${strDecFn}(${entry.idx},${entry.salt})`;
  };

  const makeStringExpr = (bytes) => {
    if (preset === "heavy" && bytes.length > 20) {
      const mid = Math.floor(bytes.length / 2);
      return `(${internStringCall(bytes.slice(0, mid))}..${internStringCall(bytes.slice(mid))})`;
    }
    return internStringCall(bytes);
  };

  const bxorRef = `${refGlobal("bit32")}.bxor`;
  const bandRef = `${refGlobal("bit32")}.band`;
  const borRef = `${refGlobal("bit32")}.bor`;

  const transformed = [];
  let fnHeaderDepth = 0;
  let typeAnnotDepth = 0;
  let parenDepth = 0;
  let angleDepth = 0;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const prevPrev = i > 1 ? tokens[i - 2] : null;
    const next = i + 1 < tokens.length ? tokens[i + 1] : null;

    // Lightweight tracking for function headers & Luau type annotations
    if (t.type === "keyword" && t.value === "function") fnHeaderDepth++;
    if (t.type === "op" && t.value === "(") {
      if (fnHeaderDepth > 0) fnHeaderDepth = 0;
      parenDepth++;
    }
    if (t.type === "op" && t.value === ")" && parenDepth > 0) parenDepth--;
    if (t.type === "op" && t.value === "<") angleDepth++;
    if (t.type === "op" && t.value === ">" && angleDepth > 0) angleDepth--;

    if (t.type === "op" && (t.value === "::" || t.value === "->")) {
      typeAnnotDepth = 1;
    } else if (t.type === "op" && t.value === ":" && prev && prev.type === "ident" && next && next.type === "ident") {
      // Distinguish `obj:Method(...)` from `x: Type`
      const afterNext = i + 2 < tokens.length ? tokens[i + 2] : null;
      if (!afterNext || afterNext.value !== "(") {
        typeAnnotDepth = 1;
      }
    } else if (typeAnnotDepth > 0 && angleDepth === 0 && (t.value === "=" || t.value === "," || t.value === ")" || t.value === ";" || t.type === "keyword")) {
      if (t.value !== "typeof") typeAnnotDepth = 0;
    }

    // Property Encryption: obj.Prop -> obj[strDecFn(...)]
    if (
      cfg.propertyEncryption &&
      cfg.stringEncryption &&
      t.type === "ident" &&
      prev &&
      prev.type === "op" &&
      prev.value === "." &&
      prevPrev &&
      (prevPrev.type === "ident" || prevPrev.type === "expr" || prevPrev.value === ")" || prevPrev.value === "]" || prevPrev.value === "}") &&
      fnHeaderDepth === 0 &&
      typeAnnotDepth === 0
    ) {
      const propBytes = Array.from(new TextEncoder().encode(t.value));
      // Remove the preceding '.' token from transformed
      transformed.pop();
      transformed.push({ type: "expr", value: `[${internStringCall(propBytes)}]` });
      continue;
    }

    // Replace Roblox globals with packed global table lookup
    if (t.type === "ident" && useGlobalAliases && globalSlotMap.has(t.value)) {
      const isProperty = prev && (prev.value === "." || prev.value === ":" || prev.value === "::");
      const isTableKey =
        prev && (prev.value === "{" || prev.value === "," || prev.value === ";") && next && next.value === "=";
      if (!isProperty && !isTableKey && typeAnnotDepth === 0) {
        transformed.push({ type: "expr", value: refGlobal(t.value) });
        continue;
      }
    }

    // Encrypt quoted strings into on-demand decoder calls
    if (
      cfg.stringEncryption &&
      t.type === "string" &&
      !t.longString &&
      t.value.length > 2 &&
      !(prev && (prev.value === ":" || prev.value === "|" || prev.value === "::")) &&
      typeAnnotDepth === 0
    ) {
      const bytes = decodeLuaQuotedString(t.value);
      if (bytes && bytes.length > 0) {
        const expr = makeStringExpr(bytes);
        const needParens = next && (next.value === ":" || next.value === ".");
        transformed.push({
          type: "expr",
          value: needParens ? `(${expr})` : expr,
        });
        continue;
      }
    }

    // MBA Number Obfuscation
    if (
      cfg.numberObfuscation &&
      t.type === "number" &&
      /^[0-9]+$/.test(t.value) &&
      !(prev && (prev.value === "." || prev.value === ":")) &&
      !(next && next.value === ":") &&
      typeAnnotDepth === 0
    ) {
      const num = Number(t.value);
      if (Number.isSafeInteger(num) && num >= 0 && num <= 0x7fffffff) {
        transformed.push({
          type: "expr",
          value: encodeMbaNumber(num, bxorRef, bandRef, borRef, i + num),
        });
        continue;
      }
    }

    // Opaque Boolean Obfuscation (Medium & Heavy)
    if (
      cfg.numberObfuscation &&
      preset !== "light" &&
      t.type === "keyword" &&
      (t.value === "true" || t.value === "false") &&
      typeAnnotDepth === 0
    ) {
      const k = randInt(3, 97);
      const expr = t.value === "true" ? `((${k}*${k}+${k})%2==0)` : `((${k}*${k}+${k})%2~=0)`;
      transformed.push({ type: "expr", value: expr });
      continue;
    }

    transformed.push(t);
  }

  // Emit compacted body
  let body = "";
  for (let i = 0; i < transformed.length; i++) {
    const cur = transformed[i];
    const prev = i > 0 ? transformed[i - 1] : null;
    if (needsSpaceBetween(prev, cur)) body += " ";
    body += cur.value;
  }

  // Emit Global Table Preamble (1 local!)
  let preamble = "";
  if (useGlobalAliases && globalSlotMap.size > 0) {
    const entries = [];
    for (const [orig, slot] of globalSlotMap.entries()) {
      entries.push(`[${slot}]=${orig}`);
    }
    shuffleArray(entries);
    preamble += `local ${globalTblName}={${entries.join(",")}};`;
  }

  // Emit On-Demand Lazy String Decoder
  if (poolEntries.length > 0) {
    const strRef = refGlobal("string");
    const tblRef = refGlobal("table");
    const bitRef = refGlobal("bit32");
    const vRawTbl = makeMangledName(randInt(1701, 1800), usedNames);
    const vKeyTbl = makeMangledName(randInt(1801, 1900), usedNames);
    const vCache = makeMangledName(randInt(1901, 1950), usedNames);
    const vIdx = makeMangledName(randInt(1951, 2000), usedNames);
    const vSalt = makeMangledName(randInt(2001, 2050), usedNames);
    const vHit = makeMangledName(randInt(2051, 2100), usedNames);
    const vEnt = makeMangledName(randInt(2101, 2150), usedNames);
    const vLen = makeMangledName(randInt(2151, 2200), usedNames);
    const vBuf = makeMangledName(randInt(2201, 2250), usedNames);
    const vAcc = makeMangledName(randInt(2251, 2300), usedNames);
    const vJ = makeMangledName(randInt(2301, 2350), usedNames);
    const vB = makeMangledName(randInt(2351, 2400), usedNames);
    const vK = makeMangledName(randInt(2401, 2450), usedNames);
    const vX = makeMangledName(randInt(2451, 2500), usedNames);
    const vDec = makeMangledName(randInt(2501, 2550), usedNames);
    const vRes = makeMangledName(randInt(2551, 2600), usedNames);

    const encodedItems = poolEntries.map(({ bytes, salt }) => {
      const encBytes = encodeOnDemandBlob(bytes, xorKey, salt);
      return `{${encBytes.join(",")}}`;
    });

    preamble +=
      `local ${vKeyTbl}={${xorKey.join(",")}};` +
      `local ${vRawTbl}={${encodedItems.join(",")}};` +
      `local ${vCache}={};` +
      `local function ${strDecFn}(${vIdx},${vSalt})` +
      `local ${vHit}=${vCache}[${vIdx}];if ${vHit}~=nil then return ${vHit} end;` +
      `local ${vEnt}=${vRawTbl}[${vIdx}];local ${vLen}=#${vEnt};` +
      `local ${vBuf}=${tblRef}.create(${vLen});local ${vAcc}=${vSalt};` +
      `for ${vJ}=1,${vLen} do ` +
      `local ${vB}=${vEnt}[${vJ}];` +
      `local ${vK}=${vKeyTbl}[((${vJ}-1)%16)+1];` +
      `local ${vX}=(${vB}-((${vSalt}+(${vJ}-1)*7)%256))%256;` +
      `local ${vDec}=${bitRef}.bxor(${vX},${bitRef}.bxor(${vK},(${vAcc}+${vJ}-1)%256));` +
      `${vAcc}=(${vAcc}*33+${vDec}+17)%65536;` +
      `${vBuf}[${vJ}]=${strRef}.char(${vDec})` +
      `end;` +
      `local ${vRes}=${tblRef}.concat(${vBuf});${vCache}[${vIdx}]=${vRes};return ${vRes} ` +
      `end;`;
  }

  let wrapped = `${preamble}${body}`;

  // 5. Opaque Control Flow Flattening with Randomized Dispatcher & Dead States
  if (cfg.controlFlow) {
    const stVar = makeMangledName(randInt(1000, 1200), usedNames);
    const resVar = makeMangledName(randInt(1201, 1300), usedNames);
    const deadVar = makeMangledName(randInt(1301, 1400), usedNames);
    const vmVar = makeMangledName(randInt(1401, 1499), usedNames);
    const curFn = makeMangledName(randInt(2601, 2700), usedNames);

    const sInit = randInt(10000, 29999);
    const sPrep = randInt(30000, 44999);
    const sRun = randInt(45000, 64999);
    const sDead1 = randInt(65000, 74999);
    const sDead2 = randInt(75000, 84999);
    const sExit = randInt(85000, 99999);

    const blocks = shuffleArray([
      `[${sDead1}]=function()local ${deadVar}=${randInt(100, 999)};${deadVar}=(${deadVar}*7)%13;return ${sDead2} end`,
      `[${sInit}]=function()return ${sPrep} end`,
      `[${sDead2}]=function()return ${sExit} end`,
      `[${sPrep}]=function()return((${randInt(2, 50)}%1)==0)and ${sRun} or ${sDead1} end`,
      `[${sRun}]=function(...) ${resVar}={(function(...) ${wrapped} end)(...)};return ${sExit} end`,
    ]);

    wrapped =
      `local ${stVar}=${sInit};local ${resVar}={};local ${vmVar}={${blocks.join(",")}};` +
      `while ${stVar}~=${sExit} do local ${curFn}=${vmVar}[${stVar}];if not ${curFn} then break end;${stVar}=${curFn}(...) end;` +
      `return (unpack or table.unpack)(${resVar})`;
  }

  // 6. Multi-Shard RC4 + Shuffled Base64 + Anti-Hook Loader
  const banner = cfg.watermark ? `--[[ Protected by Lumina Obfuscator ]]\n` : "";
  let finalCode;
  if (cfg.chunkPack) {
    const innerChunk = `return(function(...) ${wrapped} end)(...)`;
    finalCode = `${banner}${buildChunkPackLoaderV3(innerChunk, usedNames, cfg.antiDump)}`;
  } else {
    finalCode = `${banner}return(function(...) ${wrapped} end)(...)`;
  }

  const enc = new TextEncoder();
  return {
    code: finalCode,
    stats: {
      originalBytes: enc.encode(String(source || "")).length,
      outputBytes: enc.encode(finalCode).length,
      preset,
      durationMs: Date.now() - startMs,
    },
  };
}
