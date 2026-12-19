// Sketch to piece - Cloudflare Worker.
// Serves the page (static assets in /public) and three small APIs:
//   POST /api/read    sketch photo -> Claude -> design spec      (needs an invite code)
//   POST /api/order   save an accepted piece for the shop         (needs an invite code)
//   GET  /api/orders  list orders; GET /api/sketch/<id> photo     (needs the admin code)
// Secrets (set in the Cloudflare dashboard, never in code):
//   ANTHROPIC_API_KEY, INVITE_CODES (comma-separated), ADMIN_CODE
// Vars: MODEL, DAILY_LIMIT (reads per invite code per day)

const TOOL = {
  name: "design_pieces",
  description: "Describe every object drawn in the sketch so it can be turned on a 4th-axis CNC.",
  input_schema: {
    type: "object",
    properties: {
      message: { type: "string", description: "One or two plain sentences to the customer on how the sketch was read and anything assumed." },
      pieces: { type: "array", items: {
        type: "object",
        properties: {
          name: { type: "string", description: "Short label, usually the word written on it." },
          kind: { type: "string", enum: ["bottle", "jar", "can", "vase", "column", "other"] },
          height_in: { type: "number", description: "Real height in inches." },
          cross_section: { type: "string", enum: ["round", "squarish"] },
          wonk: { type: "number", description: "0 to 1: extra hand-made wobble on top of what is drawn. Default 0.5." },
          silhouette: { type: "array", description: "Outer left and right edge of the drawn outline at 14-40 heights, from the very bottom to the very top, in image pixels (x right, y down). Include every corner: bottom corners, shoulders, where a neck starts, lips and rims.",
            items: { type: "object", properties: { y: { type: "number" }, left: { type: "number" }, right: { type: "number" } }, required: ["y", "left", "right"] } },
          text: { type: "array", items: { type: "object", properties: {
            text: { type: "string" }, center_y: { type: "number", description: "pixels" },
            height: { type: "number", description: "cap height in pixels" },
            side: { type: "string", enum: ["front", "back"] } }, required: ["text", "center_y", "height"] } },
          patterns: { type: "array", items: { type: "object", properties: {
            type: { type: "string", enum: ["waves", "zigzag", "dots", "paisley", "drips", "line"] },
            center_y: { type: "number", description: "pixels" },
            size: { type: "string", enum: ["small", "medium", "large"] },
            tilt: { type: "number", description: "for line: how much it rises left to right across the front, pixels (negative = falls)" } },
            required: ["type", "center_y"] } },
        },
        required: ["name", "kind", "height_in", "silhouette"] } },
    },
    required: ["pieces", "message"],
  },
};

const PROMPT = (w, h, note) => `You turn a customer's sketch into pieces we turn and carve in red oak on a 4th-axis (rotary) CNC, then ebonize.
The image is ${w} x ${h} pixels; x runs right, y runs down. Trace each object drawn (at most 6).

Silhouette: give the outer LEFT and RIGHT edge of the outline at 14-40 heights from the very bottom to the very top,
following the drawn line closely. Keep the drawing's imperfections - leaning necks, sides that are not parallel,
bumps, uneven shoulders - they are the point. Include every corner (bottom corners, shoulders, where a neck starts,
lips, rims). A top drawn as an ellipse is a flat top: its widest point is the top edge.
Size: use the customer's note if it gives one; otherwise a sensible real size (bottle ~10 in, jar ~6.5 in, can ~7.5 in,
column ~14 in). Pieces must stay under 7.5 in diameter and 40 in tall.
Text: copy words written on the object exactly, in capitals, with their centre height and cap height in pixels.
Lines, zigzags, dots, drips, paisley or wavy bands drawn on it become patterns at their height.
Square-looking bodies with flat faces: cross_section squarish; otherwise round.
If the picture is not a sketch of an object, return no pieces and say so in message.
${note ? "Customer note (follow it where it asks for size, words or patterns): " + note : ""}`;

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function codeOk(env, code) {
  const list = String(env.INVITE_CODES || "").split(",").map(s => s.trim()).filter(Boolean);
  return !!code && list.includes(String(code).trim());
}
function sameSecret(a, b) {
  a = String(a || ""); b = String(b || "");
  if (!a || !b || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function readSketch(req, env) {
  const body = await req.json().catch(() => null);
  if (!body) return json({ error: "Bad request." }, 400);
  if (!codeOk(env, body.code)) return json({ error: "That invite code isn't on the list." }, 403);
  if (!env.ANTHROPIC_API_KEY) return json({ error: "The shop hasn't set its Anthropic key yet." }, 503);
  const img = String(body.image || "").replace(/^data:image\/\w+;base64,/, "");
  if (!img || img.length > 7_000_000) return json({ error: "Send one photo under about 5 MB." }, 400);
  // daily limit per invite code
  const day = new Date().toISOString().slice(0, 10), key = `count:${body.code}:${day}`;
  const used = parseInt((await env.ORDERS.get(key)) || "0", 10), limit = parseInt(env.DAILY_LIMIT || "20", 10);
  if (used >= limit) return json({ error: `That code has used today's ${limit} sketches. Try again tomorrow.` }, 429);
  await env.ORDERS.put(key, String(used + 1), { expirationTtl: 60 * 60 * 48 });

  let text = PROMPT(body.w | 0, body.h | 0, String(body.note || "").slice(0, 600));
  if (body.prev) text += "\n\nThis is a revision. The previous design was:\n" + JSON.stringify(body.prev).slice(0, 20000) +
    "\nKeep everything the customer did not ask to change.";
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: env.MODEL || "claude-sonnet-5-5", max_tokens: 6000,
      tools: [TOOL], tool_choice: { type: "tool", name: "design_pieces" },
      messages: [{ role: "user", content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: img } },
        { type: "text", text }] }],
    }),
  });
  if (!r.ok) {
    const detail = await r.text();
    console.log("anthropic error", r.status, detail.slice(0, 500));
    return json({ error: r.status === 429 ? "Claude is busy; try again in a minute." : "Claude couldn't read that one (" + r.status + ")." }, 502);
  }
  const out = await r.json();
  const tool = (out.content || []).find(b => b.type === "tool_use");
  if (!tool) return json({ error: "Claude didn't return a design. Try a clearer photo." }, 502);
  const spec = tool.input || {};
  spec.image_w = body.w | 0; spec.image_h = body.h | 0;
  return json({ spec, left: limit - used - 1 });
}

async function saveOrder(req, env) {
  const body = await req.json().catch(() => null);
  if (!body || !codeOk(env, body.code)) return json({ error: "That invite code isn't on the list." }, 403);
  const id = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14) + "-" + crypto.randomUUID().slice(0, 6);
  const order = {
    id, created: new Date().toISOString(), code: body.code,
    customer: { name: String(body.customer?.name || "").slice(0, 120), contact: String(body.customer?.contact || "").slice(0, 200),
                note: String(body.customer?.note || "").slice(0, 1000) },
    piece: body.piece, quote: body.quote, checks: body.checks, size: body.size, status: "new",
  };
  if (body.image && String(body.image).length < 7_000_000) {
    await env.ORDERS.put("sketch:" + id, String(body.image).replace(/^data:image\/\w+;base64,/, ""));
    order.sketch = true;
  }
  await env.ORDERS.put("order:" + id, JSON.stringify(order));
  return json({ ok: true, id });
}

async function listOrders(req, env) {
  if (!sameSecret(req.headers.get("x-admin-code"), env.ADMIN_CODE)) return json({ error: "Admin code needed." }, 403);
  const ls = await env.ORDERS.list({ prefix: "order:" });
  const orders = [];
  for (const k of ls.keys.slice(-100)) { const v = await env.ORDERS.get(k.name); if (v) orders.push(JSON.parse(v)); }
  orders.sort((a, b) => b.created.localeCompare(a.created));
  return json({ orders });
}

async function sketch(req, env, id) {
  const url = new URL(req.url);
  if (!sameSecret(req.headers.get("x-admin-code") || url.searchParams.get("k"), env.ADMIN_CODE)) return new Response("no", { status: 403 });
  const b64 = await env.ORDERS.get("sketch:" + id);
  if (!b64) return new Response("not found", { status: 404 });
  const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  return new Response(bin, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=3600" } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname === "/api/read" && req.method === "POST") return await readSketch(req, env);
      if (url.pathname === "/api/order" && req.method === "POST") return await saveOrder(req, env);
      if (url.pathname === "/api/orders" && req.method === "GET") return await listOrders(req, env);
      if (url.pathname.startsWith("/api/sketch/") && req.method === "GET") return await sketch(req, env, url.pathname.split("/").pop());
      if (url.pathname.startsWith("/api/")) return json({ error: "Not found." }, 404);
      return env.ASSETS.fetch(req);
    } catch (e) {
      console.log("error", e && e.stack || e);
      return json({ error: "Something went wrong on the server." }, 500);
    }
  },
};
