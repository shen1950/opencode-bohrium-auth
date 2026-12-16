// 玻尔▪科学空间（Bohrium / SciX, bohrium.com）的 OpenCode / Magpie provider 插件。
//
// 两条接入口径（都是官方接口，不做任何客户端反代）：
//   1. 玻尔 API Key —— 直接调用开放平台模型网关
//        https://open.bohrium.com/openapi/model-gateway/v1   (OpenAI Chat Completions 兼容)
//      key 可以是模型网关专用 key（cpa_…），也可以是玻尔账号的 AccessKey（32 位十六进制，
//      https://www.bohrium.com/settings/account 里的 AccessKey）。
//   2. 玻尔账号 —— 读取本机玻尔客户端（com.bohrium.scix）的登录态（只读 .cookies 里的
//      sso-brmToken / brmToken，RS256 JWT，identity.userId 即账号），或手动粘贴 Token/Cookie。
//      插件用该登录态向官方接口取 / 建 AccessKey，再走同一个模型网关，并读取：
//        GET /platform-gateway/v1/benefits/quota/info   → total / quotaTotal / quotaAvailable /
//                                                         extraTotal / extraExpireTime /
//                                                         extraNextExpireAmount / extraExpire7DayAmount
//        GET /platform-gateway/v1/membership/info       → level / isFree / expireDate（会员到期日）
//        GET /bohrapi/v1/account/info                   → userName（封面显示名）
//      这些接口都要 Cookie: sso-brmToken=<jwt> 和 X-Bohrium-Platform: bohrium-account（实测缺一不可）。
//
// 路由（Magpie 的 auth.usage 窗口）：
//   「总光子」是唯一非 aside 的窗口 → 额度优先 / 用量少的优先 / 到期前用完都按它排序：
//     used = 已用 / 总额（百分比）、amount/limit、resetsAt = 会员到期日（或 nextResetDate）、
//     runsOutAt/runsOut = 会员到期时会作废的剩余套餐光子。到期越早的账号在「额度优先」里越先被用。
//   「本月套餐光子」「额外光子」设为 aside:true，只展示、不影响路由。
//
// ⚠ API Key 方式读不到额度：玻尔没有用 API Key 查账号额度/到期的接口（模型网关只暴露
//   /models、/models/{id}、/chat/completions、/responses、/messages 等）。如果这把 key 是
//   32 位 AccessKey（能通过 /openapi/v1/ak/get 认出 user_id），且本机玻尔客户端登录着同一个
//   账号，就借用本机登录态的额度读数；否则卡片会如实说明，不用假数字冒充。

import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PROVIDER_ID = "bohrium-gateway";
const PROVIDER_NAME = "玻尔▪科学空间";
const VERSION = "0.1.0";
const NPM = "@ai-sdk/openai-compatible";
const SITE = "https://www.bohrium.com";
const OPEN = "https://open.bohrium.com";
const GATEWAY = `${OPEN}/openapi/model-gateway/v1`;
const OPEN_V1 = `${OPEN}/openapi/v1`;
const UA = `opencode-bohrium-auth/${VERSION}`;
const AK_TTL_MS = 10 * 60 * 1000;
const MODELS_TTL_MS = 5 * 60 * 1000;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const compact = (n) => Math.round(Number(n) || 0).toLocaleString("en-US");

const isJwt = (s) => /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(String(s || "").trim());

function jwtClaims(token) {
  const parts = String(token || "").trim().split(".");
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const json = Buffer.from(padded, "base64").toString("utf8");
    const claims = JSON.parse(json);
    return claims && typeof claims === "object" ? claims : null;
  } catch {
    return null;
  }
}

function identityOf(token) {
  const claims = jwtClaims(token) || {};
  const ident = claims.identity && typeof claims.identity === "object" ? claims.identity : {};
  const uid = ident.userId ?? ident.bizUserId ?? "";
  return {
    uid: uid === "" || uid === null || uid === undefined ? "" : String(uid),
    exp: num(claims.exp),
    orgId: ident.orgId ?? null,
    userType: ident.userType || "",
  };
}

// parseDateMs: 支持 YYYY-MM-DD（按北京时间当天 23:59:59.999 结束）、ISO、epoch 秒/毫秒。
function parseDateMs(v) {
  if (v === null || v === undefined || v === "") return 0;
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v <= 0) return 0;
    return v > 1e12 ? v : v > 1e9 ? v * 1000 : 0;
  }
  const s = String(v).trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return n > 1e12 ? n : n > 1e9 ? n * 1000 : 0;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Date.parse(`${s}T23:59:59.999+08:00`);
  const t = Date.parse(s);
  return Number.isFinite(t) && t > 0 ? t : 0;
}

const iso = (ms) => (ms ? new Date(ms).toISOString() : undefined);

function errorOf(res, text, data) {
  const raw = data?.error?.message || data?.message || data?.error || data?.msg || String(text || "").slice(0, 200);
  const msg = typeof raw === "string" ? raw : JSON.stringify(raw);
  return msg || `HTTP ${res.status}`;
}

async function fetchJson(url, init = {}, timeoutMs = 15000) {
  let res;
  try {
    res = await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    const err = new Error(`网络请求失败：${e?.message ?? e}`);
    err.network = true;
    throw err;
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(errorOf(res, text, data));
    err.status = res.status;
    err.body = data;
    throw err;
  }
  return data;
}

// ---------------------------------------------------------------------------
// 玻尔网页端接口（sso-brmToken 登录态）
// ---------------------------------------------------------------------------

// siteJson 调 www.bohrium.com。实测只带 sso-brmToken 就够（brmToken 单独 401），
// 平台头 X-Bohrium-Platform: bohrium-account 也是必须的。
async function siteJson(path, { token, method = "GET", body } = {}) {
  const headers = {
    Accept: "application/json",
    "User-Agent": BROWSER_UA,
    "X-Bohrium-Platform": "bohrium-account",
    Origin: SITE,
    Referer: `${SITE}/`,
  };
  if (token) headers.Cookie = `sso-brmToken=${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const data = await fetchJson(SITE + path, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (data && typeof data === "object" && data.code !== undefined && data.code !== 0 && data.code !== 200) {
    const err = new Error(String(data.message ?? data.msg ?? `code ${data.code}`));
    err.status = 200;
    err.body = data;
    throw err;
  }
  return data && typeof data === "object" && "data" in data ? data.data : data;
}

// 模型网关（open.bohrium.com）。只有 /models、/models/{id}、/chat/completions、/responses、
// /messages 等 route；额度/账号类接口一律 404，别在这里找。
async function gatewayJson(key, path, { base = GATEWAY, timeoutMs = 20000 } = {}) {
  return fetchJson(
    base + path,
    { headers: { Authorization: `Bearer ${key}`, Accept: "application/json", "User-Agent": UA } },
    timeoutMs,
  );
}

// ---------------------------------------------------------------------------
// 本机玻尔客户端登录态（只读）
// ---------------------------------------------------------------------------

function localCookieCandidates() {
  const env = (typeof process !== "undefined" && process.env) || {};
  const platform = typeof process !== "undefined" ? process.platform : "";
  const out = [];
  if (platform === "win32") {
    if (env.LOCALAPPDATA) out.push(join(env.LOCALAPPDATA, "com.bohrium.scix", ".cookies"));
    if (env.APPDATA) out.push(join(env.APPDATA, "com.bohrium.scix", ".cookies"));
  } else if (platform === "darwin") {
    out.push(join(homedir(), "Library", "Application Support", "com.bohrium.scix", ".cookies"));
  } else {
    const base = env.XDG_CONFIG_HOME || join(homedir(), ".config");
    out.push(join(base, "com.bohrium.scix", ".cookies"));
  }
  return out;
}

// parseCookieFile 读 {LOCALAPPDATA}\com.bohrium.scix\.cookies：
// JSON 数组 [{"raw_cookie":"brmToken=eyJ…; Path=/; …", "domain":{…}, "expires":{…}}, …]
function parseCookieFile(file) {
  let rows;
  try {
    rows = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`玻尔的登录文件读不了（${file}）：${e?.message ?? e}`);
  }
  const jar = {};
  for (const c of Array.isArray(rows) ? rows : []) {
    const raw = String((c && c.raw_cookie) || "");
    if (!raw.includes("=")) continue;
    const head = raw.split(";", 1)[0];
    const i = head.indexOf("=");
    if (i <= 0) continue;
    jar[head.slice(0, i).trim()] = head.slice(i + 1).trim();
  }
  const sso = jar["sso-brmToken"] || "";
  const brm = jar["brmToken"] || "";
  return { sso, brm, token: sso || brm, jar };
}

// readLocalBohriumLogin 只读，不写客户端文件。没装/没登录都返回 null。
function readLocalBohriumLogin() {
  for (const file of localCookieCandidates()) {
    try {
      if (!existsSync(file)) continue;
      const parsed = parseCookieFile(file);
      if (parsed.token) return { ...parsed, file };
    } catch {
      // 换下一个候选
    }
  }
  return null;
}

// normalizeTokenInput 接受：纯 JWT、sso-brmToken=…、brmToken=…、整段 Cookie 串。
function normalizeTokenInput(input) {
  let s = String(input || "").trim();
  if (!s) return "";
  s = s.replace(/^cookie\s*:\s*/i, "").trim();
  if (isJwt(s)) return s;
  const jar = {};
  for (const part of s.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) jar[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return jar["sso-brmToken"] || jar["brmToken"] || "";
}

// ---------------------------------------------------------------------------
// AccessKey（账号 → 模型网关的 Bearer 凭据）
// ---------------------------------------------------------------------------

const akCache = new Map(); // token → { key, at }

async function listAccessKeys(token) {
  const data = await siteJson("/bohrapi/v1/ak/list", { token });
  const arr = Array.isArray(data) ? data : Array.isArray(data?.list) ? data.list : Array.isArray(data?.items) ? data.items : [];
  return arr
    .map((x) => (typeof x === "string" ? { accessKey: x } : x))
    .filter((x) => x && x.accessKey)
    .map((x) => ({ id: x.id, accessKey: String(x.accessKey), name: String(x.name || "") }));
}

// accessKeyFor：取账号的 AccessKey；没有时调用官方设置页的「创建 AccessKey」
// （POST /bohrapi/v1/ak/add，无参数），再列一次。结果按 token 缓存 10 分钟。
async function accessKeyFor(token) {
  if (!token) throw new Error("缺少玻尔登录凭据");
  const cached = akCache.get(token);
  if (cached && Date.now() - cached.at < AK_TTL_MS) return cached.key;
  let keys = await listAccessKeys(token);
  if (!keys.length) {
    await siteJson("/bohrapi/v1/ak/add", { token, method: "POST" });
    keys = await listAccessKeys(token);
  }
  if (!keys.length) throw new Error("玻尔账号没有可用的 AccessKey，且创建后列表仍为空");
  const key = keys[0].accessKey;
  akCache.set(token, { key, at: Date.now() });
  return key;
}

// ---------------------------------------------------------------------------
// 模型目录
// ---------------------------------------------------------------------------

const EFFORT_ALIASES = { xhigh: "xhigh", max: "max" };

function variantsOf(levels) {
  const out = {};
  for (const level of Array.isArray(levels) ? levels : []) {
    const name = String(level || "").trim();
    if (!name) continue;
    out[name] = { reasoningEffort: EFFORT_ALIASES[name] || name };
  }
  return out;
}

// protocolsOf: /models 的 protocols 数组（chat / responses / messages / images / videos /
// audio / embeddings / rerank / decision）。
const protocolsOf = (m) => (m && Array.isArray(m.protocols) ? m.protocols.map(String) : []);

// modelFromGateway 把一个 /models 条目（模型网关的模型对象）转成 **runtime 模型**
// （provider.models hook 期望的形态，带 capabilities/api/cost/limit；config 钩子的
// provider 配置形态是另一套字段，别混）。全协议都保留：chat 类是对话模型，
// images / videos / audio 是生成模型（capabilities.output 相应模态），
// embeddings / rerank / decision 是检索/决策模型。
function modelFromGateway(m) {
  const g = (m && m.gateway) || {};
  const lim = g.limits || {};
  const mod = g.modalities || {};
  const protos = protocolsOf(m);
  const efforts = (g.reasoning && g.reasoning.effort && g.reasoning.effort.levels) || [];
  const inputs = Array.isArray(mod.input) ? mod.input : m.supports_image_in ? ["text", "image"] : ["text"];
  const context = num(m.context_length) || num(lim.context_window_tokens) || num(m.max_input_tokens);
  const output = num(m.max_tokens) || num(lim.max_output_tokens);
  const name = String(m.display_name || m.name || m.id || "");
  const isChat = protos.some((p) => p === "chat" || p === "responses" || p === "messages");
  const reasoning = isChat && !!(g.reasoning ? g.reasoning.supported : m.supports_reasoning);
  const toolCall = isChat && (g.capabilities ? g.capabilities.tool_call !== false : true);
  const hasImageIn = inputs.includes("image");
  const outImage = protos.includes("images");
  const outVideo = protos.includes("videos");
  const outAudio = protos.includes("audio");
  // 嵌入 / 重排序：输出什么也不「聊」（既非 text 也非 image/video）。
  // Magpie 的 pluginTalks 看 capabilities.output：带 text 就当对话模型，
  // 全 false（outputsSaid=true 但无 text）才会走 PluginServing，按 id 里的
  // embedding / rerank 归到「嵌入模型 / 重排序模型」两栏（retrievalrows.js）。
  const outRetrieval = protos.includes("embeddings") || protos.includes("rerank");
  let outputCaps;
  if (outImage) outputCaps = { text: false, image: true, audio: false, video: false, pdf: false };
  else if (outVideo) outputCaps = { text: false, image: false, audio: false, video: true, pdf: false };
  else if (outAudio) outputCaps = { text: false, image: false, audio: true, video: false, pdf: false };
  else if (outRetrieval) outputCaps = { text: false, image: false, audio: false, video: false, pdf: false };
  else outputCaps = { text: true, image: false, audio: false, video: false, pdf: false };
  return {
    id: String(m.id),
    providerID: PROVIDER_ID,
    name: name || String(m.id),
    api: { id: String(m.id), url: GATEWAY, npm: NPM },
    status: "active",
    headers: {},
    options: {},
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    limit: { context, output },
    capabilities: {
      temperature: isChat,
      reasoning,
      attachment: hasImageIn,
      toolcall: toolCall,
      input: { text: true, image: hasImageIn, audio: false, video: false, pdf: false },
      output: outputCaps,
      interleaved: false,
    },
    release_date: String(m.created_at || "").slice(0, 10),
    variants: isChat ? variantsOf(efforts) : {},
  };
}

// gatewayModelsOf 保留 /models 返回的全部模型（只要它声明了 protocols）：
// chat / responses / messages、images、videos、audio、embeddings、rerank、decision 全要。
const gatewayModelsOf = (list) =>
  (Array.isArray(list) ? list : []).filter((m) => m && m.id && protocolsOf(m).length > 0);

let modelsCache = { at: 0, list: null };

async function fetchGatewayModels(key, { force = false } = {}) {
  if (!force && modelsCache.list && Date.now() - modelsCache.at < MODELS_TTL_MS) return modelsCache.list;
  const data = await gatewayJson(key, "/models");
  const list = gatewayModelsOf(data && data.data);
  if (list.length) modelsCache = { at: Date.now(), list };
  return list;
}

// 离线兜底：首次拉目录失败时至少能用这几个（/models 成功后会整份替换）。
const FALLBACK_MODELS = {
  "deepseek-v4.1-flash-1214": {
    name: "DeepSeek V4.1 Flash 1214",
    limit: { context: 1000000, output: 384000 },
    tool_call: true,
    reasoning: true,
    modalities: { input: ["text", "image"], output: ["text"] },
    variants: variantsOf(["low", "high", "max"]),
  },
  "deepseek-v4.1-flash": {
    name: "DeepSeek V4.1 Flash",
    limit: { context: 1000000, output: 384000 },
    tool_call: true,
    reasoning: true,
    modalities: { input: ["text", "image"], output: ["text"] },
    variants: variantsOf(["low", "high", "max"]),
  },
  "glm-5.4": {
    name: "GLM-5.4",
    limit: { context: 1000000, output: 128000 },
    tool_call: true,
    reasoning: true,
    modalities: { input: ["text", "image"], output: ["text"] },
    variants: variantsOf(["low", "high", "max"]),
  },
  "qwen4-max": {
    name: "Qwen4-Max",
    limit: { context: 991000, output: 65536 },
    tool_call: true,
    reasoning: true,
    modalities: { input: ["text", "image"], output: ["text"] },
    variants: variantsOf(["low", "medium", "xhigh"]),
  },
  "kimi-k3.1-pro": {
    name: "Kimi K3.1 Pro",
    limit: { context: 1000000, output: 131072 },
    tool_call: true,
    reasoning: true,
    modalities: { input: ["text", "image"], output: ["text"] },
    variants: variantsOf(["low", "high", "max"]),
  },
  "step-5": {
    name: "Step-5",
    limit: { context: 1000000, output: 64000 },
    tool_call: true,
    reasoning: true,
    modalities: { input: ["text", "image"], output: ["text"] },
    variants: variantsOf(["low", "high", "max"]),
  },
  "minimax-m3.1-flash": {
    name: "MiniMax-M3.1-Flash",
    limit: { context: 1000000, output: 524288 },
    tool_call: true,
    reasoning: true,
    modalities: { input: ["text", "image"], output: ["text"] },
    variants: variantsOf(["low", "medium", "high", "xhigh", "max"]),
  },
  hy4: {
    name: "Hunyuan 4",
    limit: { context: 1000000, output: 65536 },
    tool_call: true,
    reasoning: true,
    modalities: { input: ["text", "image"], output: ["text"] },
    variants: variantsOf(["high"]),
  },
};

// ---------------------------------------------------------------------------
// 额度（光子）与会员到期
// ---------------------------------------------------------------------------

function buildUsage(q, member, info) {
  const quotaTotal = Math.max(0, num(q.quotaTotal));
  const planLeft = Math.max(0, num(q.quotaAvailable));
  const extraTotal = Math.max(0, num(q.extraTotal));
  const totalLeftRaw = Math.max(0, num(q.total));
  // total 是「总余额」：套餐剩余 + 额外剩余；额外剩余 = total − quotaAvailable（agenthub 同口径）。
  const extraLeft = Math.max(0, totalLeftRaw - planLeft);
  const planUsed = Math.max(0, quotaTotal - planLeft);
  const extraUsed = Math.max(0, extraTotal - extraLeft);
  const totalLimit = Math.max(quotaTotal, planLeft) + Math.max(extraTotal, extraLeft);
  const totalUsed = Math.max(0, totalLimit - (planLeft + extraLeft));

  const untilMs = parseDateMs(member && member.expireDate);
  const resetMs = parseDateMs(q.nextResetDate) || untilMs;
  const extraExpireMs =
    parseDateMs(q.extraExpireTime) ||
    (num(q.extraExpire7DayAmount) > 0 && !num(q.extraNextExpireAmount) ? Date.now() + 7 * 86400000 : 0);
  const extraNextLapse = num(q.extraNextExpireAmount);

  const windows = [];

  if (totalLimit > 0 || totalUsed > 0) {
    const w = {
      name: "总光子",
      used: totalLimit > 0 ? (100 * totalUsed) / totalLimit : undefined,
      display: `${compact(totalUsed)} / ${compact(totalLimit)} 光子`,
      amount: totalUsed,
      limit: totalLimit,
      unit: "光子",
    };
    if (resetMs) w.resetsAt = iso(resetMs);
    if (untilMs) {
      // 会员到期时套餐剩余光子会作废：这是最近会损失的一笔额度，给「到期前用完」用。
      w.runsOutAt = iso(untilMs);
      w.runsOut = Math.max(0, planLeft);
    }
    if (extraExpireMs && extraNextLapse > 0) {
      const earlier = !w.runsOutAt || Date.parse(w.runsOutAt) > extraExpireMs;
      if (earlier) {
        w.runsOutAt = iso(extraExpireMs);
        w.runsOut = extraNextLapse;
      } else if (Date.parse(w.runsOutAt) === extraExpireMs) {
        w.runsOut += extraNextLapse;
      }
    }
    windows.push(w);
  }

  // 明细窗口一律 aside：额度优先只看「总光子」。
  if (quotaTotal > 0 || planLeft > 0) {
    const w = {
      name: "本月套餐光子",
      used: quotaTotal > 0 ? (100 * planUsed) / quotaTotal : undefined,
      display: `${compact(planUsed)} / ${compact(quotaTotal)} 光子`,
      amount: planUsed,
      limit: quotaTotal,
      unit: "光子",
      aside: true,
    };
    if (resetMs) w.resetsAt = iso(resetMs);
    windows.push(w);
  }
  if (extraTotal > 0 || extraLeft > 0) {
    const w = {
      name: "额外光子",
      used: extraTotal > 0 ? (100 * extraUsed) / extraTotal : undefined,
      display: `${compact(extraUsed)} / ${compact(extraTotal)} 光子`,
      amount: extraUsed,
      limit: Math.max(extraTotal, extraLeft),
      unit: "光子",
      aside: true,
    };
    if (extraExpireMs) w.resetsAt = iso(extraExpireMs);
    windows.push(w);
  }

  const level = String((member && member.level) || "").trim();
  const out = { windows, signIn: "kept" };
  if (level) out.plan = member.isFree ? `${level}（免费）` : level;
  const userName = String((info && info.userName) || "").trim();
  if (userName) out.user = userName;
  if (untilMs) out.until = iso(untilMs);
  out.renew = "auto";
  return out;
}

async function usageFromToken(token) {
  if (!token) return { error: "未登录", windows: [], signIn: "kept" };
  let quota;
  try {
    quota = await siteJson("/platform-gateway/v1/benefits/quota/info", { token });
  } catch (e) {
    if (e?.status === 401 || e?.status === 403) {
      return {
        error: "玻尔拒绝了这份登录态（HTTP 401/403），请重新登录或换一份 Token",
        windows: [],
        signIn: "expired",
      };
    }
    return { error: `读取玻尔光子额度失败：${e?.message ?? e}`, windows: [], signIn: "kept" };
  }
  const [member, info] = await Promise.all([
    siteJson("/platform-gateway/v1/membership/info", { token }).catch(() => null),
    siteJson("/bohrapi/v1/account/info", { token }).catch(() => null),
  ]);
  try {
    return buildUsage(quota || {}, member, info);
  } catch (e) {
    return { error: `解析玻尔额度失败：${e?.message ?? e}`, windows: [], signIn: "kept" };
  }
}

// API Key 方式的额度：玻尔不开放「用 API Key 查账号额度」。
// 唯一能拿到真实数据的路径：key 是 32 位 AccessKey（/openapi/v1/ak/get 能认出 user_id），
// 且本机玻尔客户端登录着同一个账号（user_id 相同）→ 借用本机登录态的额度读数。
async function usageFromApiKey(auth) {
  const key = String(auth?.key || "").trim();
  if (!key) return { error: "未配置 API Key", windows: [], signIn: "kept" };

  let uid = "";
  try {
    const d = await gatewayJson(key, "/ak/get", { base: OPEN_V1, timeoutMs: 8000 });
    const u = d?.data?.user_id ?? d?.data?.userId ?? d?.user_id ?? d?.userId;
    if (u !== undefined && u !== null && u !== "") uid = String(u);
  } catch {
    // cpa_ 开头的模型网关 key 不认 /openapi/v1/ak/get；或者是网络错误
  }

  if (uid) {
    const local = readLocalBohriumLogin();
    const localIdent = local ? identityOf(local.token) : null;
    if (local?.token && localIdent?.uid && localIdent.uid === uid) {
      const r = await usageFromToken(local.token);
      if (!r.error) return r;
    }
  }

  return {
    windows: [],
    signIn: "kept",
    error:
      "玻尔没有开放「用 API Key 查账号额度/到期时间」的接口（模型网关只提供模型目录与对话）。" +
      "要看到光子额度、会员到期日并参与「额度优先」路由，请在 Magpie 里改用「玻尔账号」（读取本机客户端登录态 / 粘贴 Token）方式添加这个账号。",
  };
}

// ---------------------------------------------------------------------------
// 登录结果与凭据解析
// ---------------------------------------------------------------------------

function successAuth(token, ident, info) {
  const uid = ident.uid || String((info && info.userId) ?? "");
  const name = String((info && info.userName) || "").trim();
  const expires = ident.exp ? ident.exp * 1000 : 0;
  const phone = String((info && info.phone) || "").trim();
  return {
    type: "success",
    access: token,
    refresh: "",
    expires,
    accountId: name || (uid ? `玻尔账号 …${uid.slice(-6)}` : "玻尔账号"),
    ...(uid ? { uid } : {}),
    ...(name ? { name } : {}),
    ...(phone ? { phone } : {}),
    source: "paste",
  };
}

function tokenOfAuth(auth) {
  if (!auth || typeof auth !== "object") return "";
  if (auth.type !== "oauth") return "";
  return normalizeTokenInput(auth.access || "");
}

// resolveKeyForAuth：api → auth.key；oauth → 该账号的 AccessKey。
async function resolveKeyForAuth(auth) {
  if (!auth || typeof auth !== "object") throw new Error("未登录");
  if (auth.type === "api") {
    const key = String(auth.key || "").trim();
    if (!key) throw new Error("API Key 为空");
    return key;
  }
  if (auth.type === "oauth") {
    const token = tokenOfAuth(auth);
    if (!token) throw new Error("登录态里没有可用的 Token");
    return await accessKeyFor(token);
  }
  throw new Error("不认识的登录类型");
}

// ---------------------------------------------------------------------------
// 插件导出
// ---------------------------------------------------------------------------

export const BohriumAuthPlugin = async ({ client, magpie } = {}) => {
  return {
    // provider 声明 + 离线兜底模型
    config: async (cfg) => {
      cfg.provider ??= {};
      const was = cfg.provider[PROVIDER_ID] ?? {};
      cfg.provider[PROVIDER_ID] = {
        name: PROVIDER_NAME,
        npm: NPM,
        api: GATEWAY,
        ...was,
        models: { ...FALLBACK_MODELS, ...(was.models ?? {}) },
      };
    },

    provider: {
      id: PROVIDER_ID,
      // 每个账号登录后拉一次实时模型目录（/models）
      async models(provider, { auth } = {}) {
        try {
          let key = "";
          if (auth?.type === "api") key = String(auth.key || "").trim();
          else if (auth?.type === "oauth") {
            const token = tokenOfAuth(auth);
            if (token) key = await accessKeyFor(token);
          }
          if (!key) return provider.models;
          const list = await fetchGatewayModels(key);
          if (!list.length) return provider.models;
          return Object.fromEntries(list.map((m) => [String(m.id), modelFromGateway(m)]));
        } catch {
          // 拉不到就保留 Magpie 上次读到的列表；首次就是兜底那几个
          return provider.models;
        }
      },
    },

    auth: {
      provider: PROVIDER_ID,
      methods: [
        {
          // 1) 读本机玻尔客户端登录态（只读 .cookies），开箱即用
          type: "oauth",
          label: "玻尔账号（读取本机客户端登录态）",
          authorize: () => ({
            url: "",
            instructions: "正在读取本机玻尔▪科学空间客户端的登录态（只读，不修改客户端文件）…",
            method: "auto",
            async callback() {
              const local = readLocalBohriumLogin();
              if (!local?.token) {
                return {
                  type: "failed",
                  error:
                    "没有找到玻尔客户端的登录态（已查找：" +
                    localCookieCandidates().join("、") +
                    "）。请先在玻尔▪科学空间客户端里登录，或改用「粘贴玻尔登录 Token / Cookie」方式。",
                };
              }
              const ident = identityOf(local.token);
              if (!ident.uid) {
                return {
                  type: "failed",
                  error: "本机玻尔客户端登录态不是有效的 brmToken / sso-brmToken（读不到 identity.userId）。",
                };
              }
              try {
                const info = await siteJson("/bohrapi/v1/account/info", { token: local.token });
                try {
                  // 顺手确保账号有 AccessKey（模型网关要它）；失败不阻塞登录，usage 还能读额度
                  await accessKeyFor(local.token);
                } catch {}
                return successAuth(local.token, ident, info);
              } catch (e) {
                return { type: "failed", error: `玻尔拒绝了本机客户端登录态：${e?.message ?? e}` };
              }
            },
          }),
        },
        {
          // 2) 手动粘贴 Token / Cookie（多账号、远程账号走这个）
          type: "oauth",
          label: "粘贴玻尔登录 Token 或 Cookie（brmToken / sso-brmToken）",
          prompts: [
            {
              type: "password",
              key: "token",
              message: "sso-brmToken / brmToken（JWT），或整段 Cookie 串",
              validate: (v) => (String(v || "").trim() ? undefined : "必填"),
            },
          ],
          authorize: (inputs) => ({
            url: "",
            instructions: "正在验证粘贴的玻尔登录凭据…",
            method: "auto",
            async callback() {
              const token = normalizeTokenInput(inputs?.token);
              if (!token || !isJwt(token)) {
                return { type: "failed", error: "这不是有效的 brmToken / sso-brmToken（应为 JWT 或含它的 Cookie 串）" };
              }
              const ident = identityOf(token);
              if (!ident.uid) {
                return { type: "failed", error: "这个 JWT 里没有玻尔的 identity.userId，确认一下是否复制对了。" };
              }
              try {
                const info = await siteJson("/bohrapi/v1/account/info", { token });
                try {
                  await accessKeyFor(token);
                } catch {}
                return successAuth(token, ident, info);
              } catch (e) {
                return { type: "failed", error: `玻尔拒绝了这个凭据：${e?.message ?? e}` };
              }
            },
          }),
        },
        {
          // 3) 模型网关 API Key（cpa_… 或 32 位 AccessKey）；可加多个，每个是一把 key
          type: "api",
          label: "玻尔 API Key（模型网关，cpa_… 或 AccessKey）",
          placeholder: "cpa_… 或 32 位 AccessKey",
          prompts: [
            {
              type: "password",
              key: "apiKey",
              message: "API Key（https://www.bohrium.com/settings/account 的 AccessKey，或模型网关的 cpa_ key）",
              validate: (v) => (String(v || "").trim() ? undefined : "必填"),
            },
          ],
          async authorize(inputs) {
            const key = String(inputs?.apiKey ?? inputs?.key ?? "").trim();
            if (!key) return { type: "failed", error: "API Key 不能为空" };
            if (key.length > 4096) return { type: "failed", error: "API Key 异常地长" };
            try {
              await gatewayJson(key, "/models", { timeoutMs: 15000 });
            } catch (e) {
              if (e?.status === 401 || e?.status === 403) {
                return { type: "failed", error: `玻尔模型网关拒绝了这个 API Key（HTTP ${e.status}）：${e.message}` };
              }
              return { type: "failed", error: `验证 API Key 失败：${e?.message ?? e}` };
            }
            let uid = "";
            try {
              const d = await gatewayJson(key, "/ak/get", { base: OPEN_V1, timeoutMs: 8000 });
              const u = d?.data?.user_id ?? d?.data?.userId ?? d?.user_id ?? d?.userId;
              if (u !== undefined && u !== null && u !== "") uid = String(u);
            } catch {}
            const tail = key.length > 6 ? `${key.slice(0, 6)}…${key.slice(-4)}` : key;
            return {
              type: "success",
              key,
              accountId: uid ? `API Key · uid ${uid}` : `API Key · ${tail}`,
              ...(uid ? { metadata: { uid } } : {}),
            };
          },
        },
      ],

      // 每个请求走官方模型网关：api → 原样 Bearer key；oauth → 用账号 AccessKey
      async loader(getAuth) {
        return {
          baseURL: GATEWAY,
          apiKey: "bohrium-gateway",
          async fetch(input, init = {}) {
            let key;
            try {
              const auth = await getAuth();
              key = await resolveKeyForAuth(auth);
            } catch (e) {
              const expired = e?.status === 401 || e?.status === 403;
              return new Response(
                JSON.stringify({
                  error: {
                    message: `无法取得玻尔的模型凭据：${e?.message ?? e}`,
                    type: expired ? "authentication_error" : "api_error",
                  },
                }),
                {
                  status: expired ? 401 : 502,
                  headers: {
                    "Content-Type": "application/json",
                    "X-Magpie-Sign-In": expired ? "expired" : "kept",
                  },
                },
              );
            }
            const req = input instanceof Request ? input : null;
            const headers = new Headers(init?.headers ?? req?.headers ?? undefined);
            headers.set("Authorization", `Bearer ${key}`);
            headers.delete("x-api-key");
            return fetch(req ? req.url : input, { ...init, headers });
          },
        };
      },

      // 额度 + 到期时间 → Magpie 路由（额度优先 / 到期前用完）
      async usage(getAuth) {
        try {
          const auth = await getAuth();
          if (auth?.type === "api") return await usageFromApiKey(auth);
          if (auth?.type === "oauth") {
            const token = tokenOfAuth(auth);
            if (!token) return { error: "登录态里没有可用的 Token，请重新登录", windows: [], signIn: "expired" };
            return await usageFromToken(token);
          }
          return { error: "未登录", windows: [], signIn: "kept" };
        } catch (e) {
          return { error: e?.message ?? String(e), windows: [], signIn: e?.status === 401 ? "expired" : "kept" };
        }
      },
    },
  };
};

// 测试/调试用（不被 opencode.mjs 导出）
export const _internal = {
  VERSION,
  PROVIDER_ID,
  GATEWAY,
  parseDateMs,
  identityOf,
  normalizeTokenInput,
  parseCookieFile,
  readLocalBohriumLogin,
  localCookieCandidates,
  modelFromGateway,
  gatewayModelsOf,
  protocolsOf,
  fetchGatewayModels,
  variantsOf,
  buildUsage,
  usageFromToken,
  usageFromApiKey,
  siteJson,
  gatewayJson,
  listAccessKeys,
  accessKeyFor,
  FALLBACK_MODELS,
};
