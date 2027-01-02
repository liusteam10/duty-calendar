/**
 * 菜鸟取件码 Quantumult X 版（蕾姆改自 LinkPass888/Surge 的 CainiaoPickupPanel，
 * 原作 csjoyxy/cainiao-loon-reminder）
 *
 * 两种运行方式，同一个脚本：
 * 1. 重写（script-request-header）：Safari 打开淘宝 H5 登录后，静默捕获 Cookie，
 *    只存在本机 QX 的 $prefs 里，不发给任何第三方。
 * 2. 任务（task_local）：直连阿里官方 MTOP 接口查待取包裹，通知取件码。
 *    手动测试在脚本 URL 后加 #mode=manual；定时任务用 #mode=daily（无件静默）。
 *
 * 网络请求只发往 https://h5api.m.taobao.com，且 opts.policy=direct 强制直连。
 */

const HOST = "https://h5api.m.taobao.com";
const APP_KEY = "12574478";
const API = "mtop.cainiao.lpc.packageservice.queryPdsPackageDataList";
const NEED_DYN_INFO = "{'needFindTemporality':true,'needAppointment':true}";
const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const JAR_KEY = "rem_cainiao_jar_v1";
const META_KEY = "rem_cainiao_meta_v1";
const DONE_STATUS = { SIGN: 1, CANCEL: 1, REJECT: 1, RETURN: 1, LOST: 1 };

let finished = false;
function done(v) {
  if (finished) return;
  finished = true;
  $done(v || {});
}
setTimeout(function () {
  console.log("[菜鸟取件码] 脚本超时退出");
  done({});
}, 25000);

/* ---------------- MD5（MTOP 签名用） ---------------- */
function utf8Bytes(str) {
  const s = String(str == null ? "" : str);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const c2 = s.charCodeAt(i + 1);
      if (c2 >= 0xdc00 && c2 <= 0xdfff) {
        const cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        i++;
      } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return out;
}
function bytesUtf8(bytes) {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) out += String.fromCharCode(b0);
    else if ((b0 & 0xe0) === 0xc0) out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f));
    else if ((b0 & 0xf0) === 0xe0) {
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
    } else {
      const cp = (((b0 & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
function md5(str) {
  const bytes = utf8Bytes(str);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(Math.floor(bitLen / Math.pow(2, 8 * i)) % 256);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let off = 0; off < bytes.length; off += 64) {
    const M = [];
    for (let j = 0; j < 16; j++) {
      const p = off + j * 4;
      M[j] = bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24);
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      const K = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
      const sum = (A + F + K + M[g]) | 0;
      A = D; D = C; C = B;
      B = (B + ((sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i])))) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  let hex = "";
  [a0, b0, c0, d0].forEach(function (n) {
    for (let i = 0; i < 4; i++) {
      const b = (n >>> (8 * i)) & 0xff;
      hex += (b < 16 ? "0" : "") + b.toString(16);
    }
  });
  return hex;
}

/* ---------------- 本地存储（轻混淆，非加密） ---------------- */
const OBF = utf8Bytes("rem-cainiao-qx-v1");
function obfuscate(text) {
  const bytes = utf8Bytes(text);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] ^ OBF[i % OBF.length];
    hex += (b < 16 ? "0" : "") + b.toString(16);
  }
  return hex;
}
function deobfuscate(hex) {
  if (!hex || hex.length % 2) return "";
  const bytes = [];
  for (let i = 0; i < hex.length; i += 2) {
    bytes.push(parseInt(hex.substr(i, 2), 16) ^ OBF[(i / 2) % OBF.length]);
  }
  return bytesUtf8(bytes);
}
function readJar() {
  try {
    const raw = $prefs.valueForKey(JAR_KEY);
    if (!raw) return {};
    const obj = JSON.parse(deobfuscate(raw));
    return obj && typeof obj === "object" ? obj : {};
  } catch (e) { return {}; }
}
function writeJar(jar) {
  return $prefs.setValueForKey(obfuscate(JSON.stringify(jar)), JAR_KEY);
}
function readMeta() {
  try { return JSON.parse($prefs.valueForKey(META_KEY) || "{}"); } catch (e) { return {}; }
}
function writeMeta(meta) {
  $prefs.setValueForKey(JSON.stringify(meta), META_KEY);
}

/* ---------------- Cookie 处理 ---------------- */
function parseCookieHeader(header) {
  const jar = {};
  String(header || "").split(";").forEach(function (part) {
    const eq = part.indexOf("=");
    if (eq <= 0) return;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k && v) jar[k] = v;
  });
  return jar;
}
function serializeJar(jar) {
  return Object.keys(jar).map(function (k) { return k + "=" + jar[k]; }).join("; ");
}
function isAuthed(jar) {
  const user = jar.unb || jar.sgcookie || jar.lgc || jar.tracknick || jar._nk_;
  const sess = jar.cookie2 || jar._tb_token_ || jar._samesite_flag_ || jar.uc1;
  return Boolean(user && sess);
}
function absorbSetCookie(headers, jar) {
  let changed = false;
  Object.keys(headers || {}).forEach(function (key) {
    if (key.toLowerCase() !== "set-cookie") return;
    const raw = headers[key];
    const items = Array.isArray(raw) ? raw : [String(raw || "")];
    items.forEach(function (item) {
      item.split(/,(?=\s*[!#$%&'*+\-.^_`|~0-9A-Za-z]+=)/).forEach(function (seg) {
        const nv = seg.split(";")[0].trim();
        const eq = nv.indexOf("=");
        if (eq <= 0) return;
        const name = nv.slice(0, eq).trim();
        const value = nv.slice(eq + 1).trim();
        if (!name) return;
        if (!value || value === "deleted") {
          if (name in jar) { delete jar[name]; changed = true; }
        } else if (jar[name] !== value) { jar[name] = value; changed = true; }
      });
    });
  });
  return changed;
}

/* ---------------- 捕获模式 ---------------- */
function capture() {
  try {
    const headers = $request.headers || {};
    let cookie = "";
    Object.keys(headers).forEach(function (k) {
      if (k.toLowerCase() === "cookie") cookie = String(headers[k] || "");
    });
    if (!cookie) return done({});
    const incoming = parseCookieHeader(cookie);
    if (!isAuthed(incoming)) return done({});
    const prev = readJar();
    const hadAuth = isAuthed(prev);
    const merged = Object.assign({}, prev, incoming);
    const changed = Object.keys(merged).some(function (k) { return prev[k] !== merged[k]; });
    const meta = readMeta();
    if (hadAuth && !meta.expired && !changed) return done({});
    if (!writeJar(merged)) return done({});
    writeMeta({ expired: false, at: Date.now() });
    if (!hadAuth || meta.expired) {
      $notify("菜鸟取件码", "淘宝登录态捕获成功", "已保存在本机。去 QX 的 HTTP 请求里手动运行一次「菜鸟取件码」任务验证。");
    }
    console.log("[菜鸟取件码] 已更新登录态（" + Object.keys(merged).length + " 个 Cookie）");
  } catch (e) {
    console.log("[菜鸟取件码] 捕获异常: " + e);
  }
  done({});
}

/* ---------------- 查询模式 ---------------- */
function buildUrl(dataObj, jar) {
  const dataStr = JSON.stringify(dataObj);
  const t = String(Date.now());
  const token = String(jar._m_h5_tk || "").split("_")[0] || "";
  const sign = md5(token + "&" + t + "&" + APP_KEY + "&" + dataStr);
  const params = [
    ["jsv", "2.7.4"], ["appKey", APP_KEY], ["t", t], ["sign", sign],
    ["api", API], ["v", "1.0"], ["type", "originaljson"], ["dataType", "json"], ["data", dataStr],
  ].map(function (kv) { return encodeURIComponent(kv[0]) + "=" + encodeURIComponent(kv[1]); }).join("&");
  return HOST + "/h5/" + API.toLowerCase() + "/1.0/?" + params;
}
function fetchPage(page, jar) {
  const url = buildUrl(
    { pageSize: 50, currentPage: page, needTemporality: false, needDynInfo: NEED_DYN_INFO },
    jar
  );
  return $task.fetch({
    url: url,
    method: "GET",
    headers: {
      Cookie: serializeJar(jar),
      Referer: "https://h5.m.taobao.com/",
      Origin: "https://h5.m.taobao.com",
      "User-Agent": UA,
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "zh-CN,zh-Hans;q=0.9",
    },
    opts: { policy: "direct", "auto-cookie": false, redirection: false },
  });
}
function firstStr(obj, keys) {
  if (!obj || typeof obj !== "object") return "";
  for (let i = 0; i < keys.length; i++) {
    const v = obj[keys[i]];
    if (typeof v === "string" && v.trim() && v !== "null" && v !== "0" && v !== "-1") return v.trim();
    if (typeof v === "number" && v > 0) return String(v);
  }
  return "";
}
function classify(list) {
  const pending = [], transit = [], seen = {};
  list.forEach(function (o) {
    if (!o || typeof o !== "object") return;
    const st = o.packageStation || o.station || o.pkgStation || o.pickupPoint || {};
    const mailNo = firstStr(o, ["mailNo", "waybillCode", "expressNo"]);
    const status = firstStr(o, ["logisticsStatus", "status"]).toUpperCase();
    const desc = firstStr(o, ["logisticsStatusDesc", "packageStatusDesc", "statusDesc"]);
    const detail = firstStr(o, ["lastLogisticDetail"]);
    if (DONE_STATUS[status] || /已签收|已取出|本人签收|退回/.test(desc)) return;
    const rawAuth = firstStr(st, ["authCode"]);
    const needsSms = /^needsms|need_sms$/i.test(rawAuth);
    let code = "";
    const candidates = [
      needsSms ? "" : rawAuth,
      firstStr(st, ["showPickupCode", "pickUpCode", "pickupCode", "takeCode"]),
      firstStr(o.feature || {}, ["stationOrderPickUpCode"]),
      firstStr(o, ["pickupCode", "takeCode", "pickCode"]),
    ];
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i] && !/^(true|false|needsms|need_sms|null|none)$/i.test(candidates[i])) { code = candidates[i]; break; }
    }
    const station = firstStr(st, ["stationName", "pointName", "name"]) || "驿站/代收点";
    const dedup = mailNo || (code ? station + "#" + code : "");
    if (dedup) { if (seen[dedup]) return; seen[dedup] = 1; }
    const cp = firstStr(o, ["partnerName", "cpName", "companyName"]) || "快递";
    const titleRaw = firstStr(o.feature || {}, ["recommendPackageTitle"]) || firstStr(o, ["userRemark", "title", "goodsTitle"]);
    const title = titleRaw.length > 14 ? titleRaw.slice(0, 14) + "…" : titleRaw;
    const atStation = Boolean(firstStr(st, ["stationId"])) || Boolean(code) || needsSms ||
      /待取|驿站代收|已到站|代收点|自提柜|快递柜|请凭.*取/.test(desc + " " + detail);
    if (atStation) pending.push({ code: code, needsSms: needsSms, station: station, cp: cp, title: title, mailNo: mailNo });
    else transit.push({ cp: cp, title: title, desc: desc, mailNo: mailNo });
  });
  return { pending: pending, transit: transit };
}
function query(mode) {
  const manual = mode !== "daily";
  const jar = readJar();
  if (!isAuthed(jar)) {
    if (manual) $notify("菜鸟取件码", "还没有登录态", "先确认重写已启用，再用 Safari 打开 https://h5.m.taobao.com/mlapp/olist.html 登录淘宝，看到捕获成功通知后再运行。");
    console.log("[菜鸟取件码] 无登录态，跳过");
    return done({});
  }
  const all = [];
  let page = 1, retries = 0;
  function fail(kind, msg) {
    if (kind === "expired") {
      writeMeta({ expired: true, at: Date.now() });
      $notify("菜鸟取件码", "登录态已过期", "用 Safari 打开淘宝 H5 订单页登录一次，捕获会自动恢复。");
    } else if (kind === "risk") {
      $notify("菜鸟取件码", "触发淘宝风控，已停手", "先不要连点。过一会儿用 Safari 正常打开淘宝 H5 页面后，再手动运行一次。");
    } else if (manual) {
      $notify("菜鸟取件码", "查询失败", msg || "未知错误");
    }
    console.log("[菜鸟取件码] 查询结束: " + kind + " " + (msg || ""));
    done({});
  }
  function step() {
    fetchPage(page, jar).then(function (resp) {
      const jarChanged = absorbSetCookie(resp.headers, jar);
      if (jarChanged) writeJar(jar);
      let json = null;
      try { json = JSON.parse(resp.body); } catch (e) { /* 非 JSON */ }
      const body = String(resp.body || "");
      if (!json) {
        if (/punish|rgv587/i.test(body)) return fail("risk", "punish");
        return fail("error", "响应非 JSON（HTTP " + resp.statusCode + "）");
      }
      const ret0 = String((Array.isArray(json.ret) && json.ret[0]) || "");
      const upper = ret0.toUpperCase();
      if (upper.indexOf("SUCCESS") !== 0) {
        if (/SESSION_EXPIRED|NOT_LOGIN|NEED_LOGIN/.test(upper)) return fail("expired", ret0);
        if (/RGV587|TRAFFIC_LIMIT|FAIL_BIZ_SYS_LIMIT/.test(upper)) return fail("risk", ret0);
        if (/TOKEN_EMPTY|TOKEN_EXPIRED|TOKEN_EXOIRED|ILLEGAL_ACCESS/.test(upper) && retries < 3) {
          retries++;
          setTimeout(step, 400 * retries);
          return;
        }
        return fail("error", ret0 || "未知网关返回");
      }
      writeMeta({ expired: false, at: Date.now() });
      const inner = (json.data && json.data.data) || json.data || {};
      const list = inner.packages || inner.packageList || inner.packageDataList || inner.list || inner.items || [];
      if (Array.isArray(list)) list.forEach(function (x) { all.push(x); });
      const totalPages = Math.min(Number(inner.totalPage || inner.totalPages || 1) || 1, 5);
      if (page < totalPages && Array.isArray(list) && list.length > 0) { page++; step(); return; }
      const result = classify(all);
      console.log("[菜鸟取件码] 待取 " + result.pending.length + " 件，在途 " + result.transit.length + " 件");
      if (result.pending.length > 0) {
        const lines = result.pending.map(function (p, i) {
          const tag = p.code ? "【" + p.code + "】" : p.needsSms ? "【需看 App 取件码】" : "【待取】";
          return (i + 1) + ". " + tag + " " + p.cp + (p.title ? " · " + p.title : "") + " @" + p.station;
        });
        $notify(
          "菜鸟取件码",
          "你有 " + result.pending.length + " 个快递待取" + (result.transit.length ? "（另有 " + result.transit.length + " 件在途）" : ""),
          lines.join("\n")
        );
      } else if (manual) {
        $notify("菜鸟取件码", "暂无待取快递", "连接与登录态正常" + (result.transit.length ? "，另有 " + result.transit.length + " 件在途。" : "。"));
      }
      done({});
    }, function (reason) {
      fail("error", (reason && reason.error) || "网络错误");
    });
  }
  step();
}

/* ---------------- 入口 ---------------- */
if (typeof $request !== "undefined" && $request && $request.url) {
  capture();
} else {
  let mode = "manual";
  try {
    const vars = ($environment && $environment.variables) || {};
    if (vars.mode) mode = String(vars.mode);
  } catch (e) { /* 旧版无 variables 时按手动处理 */ }
  query(mode);
}
