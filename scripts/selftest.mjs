// 离线 + 实测自检：node scripts/selftest.mjs
// 不打印任何 token / key 明文；只打印结构、数值与判定。
import assert from "node:assert/strict";
import { _internal as I } from "../plugin/index.mjs";

const out = (label, value) => console.log(`\n== ${label} ==\n${typeof value === "string" ? value : JSON.stringify(value, null, 2)}`);

// ---- 纯函数 ----
assert.equal(I.parseDateMs("2027-01-15"), Date.parse("2027-01-15T23:59:59.999+08:00"));
assert.equal(I.parseDateMs(""), 0);
assert.equal(I.parseDateMs(1805114905), 1805114905000);
const ident = I.identityOf("x.eyJleHAiOjE4MDUxMTQ5MDUsImlkZW50aXR5Ijp7InVzZXJJZCI6MTAwMDAwMX19.y");
assert.equal(ident.uid, "1000001");
assert.equal(ident.exp, 1805114905);
assert.equal(I.normalizeTokenInput("sso-brmToken=a.b.c; brmToken=x.y.z"), "a.b.c");
assert.equal(I.normalizeTokenInput("brmToken=x.y.z"), "x.y.z");
assert.equal(I.normalizeTokenInput("a.b.c"), "a.b.c");
assert.equal(I.normalizeTokenInput("Cookie: sso-brmToken=a.b.c"), "a.b.c");
console.log("纯函数断言通过");

// ---- 模型映射（离线构造，形状照 2026-12-15 实测）----
const sample = {
  id: "deepseek-v4.1-flash-1214",
  display_name: "DeepSeek V4.1 Flash 1214",
  context_length: 1000000,
  max_tokens: 384000,
  max_input_tokens: 1000000,
  protocols: ["chat", "responses", "messages"],
  supports_image_in: true,
  supports_reasoning: true,
  gateway: {
    capabilities: { tool_call: true },
    limits: { context_window_tokens: 1000000, max_output_tokens: 384000 },
    modalities: { input: ["text", "image"], output: ["text"] },
    reasoning: { effort: { levels: ["low", "high", "max"], supported: true }, supported: true },
  },
};
const mm = I.modelFromGateway(sample);
assert.equal(mm.name, "DeepSeek V4.1 Flash 1214");
assert.deepEqual(mm.limit, { context: 1000000, output: 384000 });
assert.equal(mm.capabilities.input.image, true);
assert.equal(mm.capabilities.reasoning, true);
assert.equal(mm.capabilities.toolcall, true);
assert.equal(mm.api.url, I.GATEWAY);
assert.equal(mm.variants.low.reasoningEffort, "low");
assert.equal(I.gatewayModelsOf([sample, { id: "x", protocols: ["images"] }, { id: "y", protocols: [] }]).length, 2);
const img = I.modelFromGateway({ id: "Doubao-Seedream-5.5", display_name: "Doubao-Seedream-5.5", protocols: ["images"] });
assert.equal(img.capabilities.output.image, true);
assert.equal(img.capabilities.output.text, false);
assert.equal(img.capabilities.toolcall, false);
assert.equal(img.capabilities.reasoning, false);
const emb = I.modelFromGateway({ id: "qwen3.7-text-embedding", protocols: ["embeddings"] });
assert.equal(emb.capabilities.output.text, false, "嵌入模型不能标 text 输出，否则 Magpie 会当对话模型");
assert.deepEqual(Object.keys(emb.capabilities.output).filter((k) => emb.capabilities.output[k]), [], "嵌入模型 output 应全 false（outputsSaid=true 且无对话模态）");
assert.equal(emb.capabilities.toolcall, false);
const rrM = I.modelFromGateway({ id: "qwen3-rerank", protocols: ["rerank"] });
assert.equal(rrM.capabilities.output.text, false, "重排序模型同理");
const tts = I.modelFromGateway({ id: "Qwen-Audio-3.1-TTS-Next", protocols: ["audio"] });
assert.equal(tts.capabilities.output.audio, true);
assert.equal(tts.capabilities.output.text, false);
const rr = I.modelFromGateway({ id: "qwen3-rerank", protocols: ["rerank"] });
assert.ok(rr && rr.id === "qwen3-rerank");
const vid = I.modelFromGateway({ id: "Wan-3.0-Video", protocols: ["videos"] });
assert.equal(vid.capabilities.output.video, true);
out("模型映射样例", mm);

// ---- 额度计算（离线构造，报文照 2026-12-15 实测）----
const u = I.buildUsage(
  { userId: 1000001, total: 9900, quotaTotal: 1000, quotaAvailable: 900, extraTotal: 9000, extraExpireTime: "", extraExpire7DayAmount: 0, extraNextExpireAmount: 0, nextResetDate: "" },
  { level: "Plus", isFree: true, expireDate: "2027-01-15", photonNumber: 1000 },
  { userName: "Example User" },
);
out("额度样例（离线）", u);
assert.equal(u.plan, "Plus（免费）");
assert.equal(u.user, "Example User");
assert.equal(u.until, new Date(Date.parse("2027-01-15T23:59:59.999+08:00")).toISOString());
const total = u.windows.find((w) => w.name === "总光子");
assert.ok(total && !total.aside);
assert.equal(total.limit, 1000 + 9000);
assert.equal(total.amount, 100);
assert.ok(Math.abs(total.used - (100 * 100) / 10000) < 1e-9);
assert.equal(total.resetsAt, u.until);
assert.equal(total.runsOutAt, u.until);
assert.equal(total.runsOut, 900);
assert.equal(u.windows.filter((w) => w.name !== "总光子").every((w) => w.aside === true), true);

// 额外光子的单独到期日若更早，要抢在 runsOutAt 上
const u2 = I.buildUsage(
  { total: 100, quotaTotal: 100, quotaAvailable: 40, extraTotal: 60, extraExpireTime: "2026-12-20", extraNextExpireAmount: 30 },
  { level: "Plus", expireDate: "2027-01-15" },
  {},
);
const t2 = u2.windows.find((w) => w.name === "总光子");
assert.equal(t2.runsOutAt, new Date(Date.parse("2026-12-20T23:59:59.999+08:00")).toISOString());
assert.equal(t2.runsOut, 30);
console.log("额度断言通过");

// ---- 实测（联网）----
const local = I.readLocalBohriumLogin();
if (!local?.token) {
  out("实测", "本机没有玻尔客户端登录态，跳过联网部分");
  process.exit(0);
}
console.log(`\n本机玻尔登录态：已找到（有 sso=${!!local.sso}，有 brm=${!!local.brm}，路径已隐藏）`);

const briefUsage = (r) => ({
  error: r.error,
  signIn: r.signIn,
  plan: r.plan,
  until: r.until,
  hasUser: Boolean(r.user),
  windows: (r.windows || []).map((w) => ({ name: w.name, aside: Boolean(w.aside), hasUsed: w.used !== undefined, hasLimit: Number(w.limit) > 0 })),
});

const live = await I.usageFromToken(local.token);
out("实测 usageFromToken（本机登录态，脱敏）", briefUsage(live));
assert.ok(Array.isArray(live.windows) && live.windows.length > 0, "真实账号应读到额度窗口");
assert.ok(!live.error, "不应有 error");
assert.ok(live.windows[0].used !== undefined && live.windows[0].limit > 0);
assert.ok(live.windows[0].resetsAt, "总光子窗口应带到期时间");
assert.equal(live.windows[0].aside, undefined);

// 账号 AccessKey → 模型目录
const ak = await I.accessKeyFor(local.token);
console.log(`AccessKey：长度 ${ak.length}，前缀已隐藏`);
const models = await I.fetchGatewayModels(ak, { force: true });
out("实测模型目录", { count: models.length, ids: models.slice(0, 8).map((m) => m.id) });
assert.ok(models.length >= 40, "应保留 /models 的全部模型（含非 chat 协议）");
const kinds = { images: [], embeddings: [], rerank: [], videos: [], audio: [], chat: [] };
for (const m of models) {
  for (const p of m.protocols || []) if (p in kinds) kinds[p].push(m.id);
}
out("实测各协议模型", Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, `${v.length}: ${v.join(", ")}`])));
assert.ok(kinds.images.length >= 5, "图像模型应在列表里");
assert.ok(kinds.embeddings.length >= 3, "嵌入模型应在列表里");
assert.ok(kinds.rerank.length >= 2, "重排序模型应在列表里");
assert.ok(kinds.chat.length >= 30, "chat 模型仍在");
// 非 chat 模型的模态映射
const imgModel = I.modelFromGateway(models.find((m) => (m.protocols || []).includes("images")));
assert.equal(imgModel.capabilities.output.image, true);

// 32 位 AccessKey 走 API Key 方式：应能借本机同 uid 登录态读到额度
const akUsage = await I.usageFromApiKey({ type: "api", key: ak });
out("实测 usageFromApiKey（32 位 AccessKey，脱敏）", briefUsage(akUsage));
assert.equal(akUsage.error, undefined, "同 uid 的 AccessKey 应借到本机额度");
assert.ok(akUsage.windows.length > 0);

// cpa_ key：读不到额度，给明确说明。key 只从本地环境变量读，绝不写进源码。
const cpaKey = String(process.env.BOHRIUM_SELFTEST_CPA_KEY || "").trim();
if (cpaKey) {
  const cpaUsage = await I.usageFromApiKey({ type: "api", key: cpaKey });
  out("实测 usageFromApiKey（cpa_ key，本地环境变量）", { error: cpaUsage.error, windows: cpaUsage.windows });
  assert.ok(cpaUsage.error && cpaUsage.windows.length === 0);
} else {
  console.log("\n未设置 BOHRIUM_SELFTEST_CPA_KEY，跳过 cpa_ key 联网分支");
}

// 插件对象形状
const plugin = await (await import("../plugin/index.mjs")).BohriumAuthPlugin({});
assert.equal(plugin.auth.provider, "bohrium-gateway");
assert.equal(plugin.auth.methods.length, 3);
assert.equal(typeof plugin.auth.loader, "function");
assert.equal(typeof plugin.auth.usage, "function");
assert.equal(plugin.provider.id, "bohrium-gateway");
const cfg = {};
await plugin.config(cfg);
assert.equal(cfg.provider["bohrium-gateway"].api, I.GATEWAY);
assert.ok(Object.keys(cfg.provider["bohrium-gateway"].models).length >= 5);

console.log("\n全部自检通过 ✅");
