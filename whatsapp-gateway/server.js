const fs = require("fs");
const http = require("http");
const path = require("path");
const pino = require("pino");
const QRCode = require("qrcode");
const qrcodeTerminal = require("qrcode-terminal");
const {
  default: makeWASocket,
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  useMultiFileAuthState,
} = require("@whiskeysockets/baileys");

const PORT = Number(process.env.WHATSAPP_GATEWAY_PORT || 3001);
const HOST = process.env.WHATSAPP_GATEWAY_HOST || "127.0.0.1";
const GATEWAY_TOKEN = (process.env.WHATSAPP_GATEWAY_TOKEN || "").trim();
const AUTH_DIR = path.resolve(__dirname, process.env.WHATSAPP_AUTH_DIR || "auth_info");

let sock = null;
let reconnecting = false;
let cachedWaVersion = null;

const gatewayState = {
  status: "connecting",
  qrDataUrl: null,
  connectedJid: null,
  lastError: null,
  updatedAt: new Date().toISOString(),
};

function setState(patch) {
  Object.assign(gatewayState, patch, { updatedAt: new Date().toISOString() });
}

function normalizeDigits(phone) {
  return String(phone || "").replace(/\D/g, "");
}

function clearAuthDir() {
  try {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  } catch (err) {
    console.error("[WhatsApp Gateway] Failed to clear auth directory:", err.message);
  }
}

async function startWhatsApp() {
  if (reconnecting) return;
  reconnecting = true;
  try {
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

    let version = cachedWaVersion;
    if (!version) {
      try {
        const waWeb = await fetchLatestWaWebVersion({});
        if (waWeb?.version && waWeb?.isLatest !== false) {
          version = waWeb.version;
        }
      } catch {
        version = undefined;
      }
      if (!version) {
        try {
          const latest = await fetchLatestBaileysVersion();
          version = latest?.version;
        } catch {
          version = undefined;
        }
      }
      if (version) {
        cachedWaVersion = version;
        console.log(`[WhatsApp Gateway] Using WA Web version: ${version.join(".")}`);
      }
    }

    sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger: pino({ level: "silent" }),
      browser: Browsers.macOS("Chrome"),
      syncFullHistory: false,
      markOnlineOnConnect: false,
    });

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        let qrDataUrl = null;
        try {
          qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
        } catch {
          qrDataUrl = null;
        }
        setState({ status: "qr", qrDataUrl, connectedJid: null, lastError: null });
        console.log("\n==================================================");
        console.log("[WhatsApp Gateway] Scan QR in WhatsApp -> Linked Devices");
        console.log(`[WhatsApp Gateway] Or open in browser: http://${HOST}:${PORT}/qr`);
        console.log("==================================================");
        qrcodeTerminal.generate(qr, { small: true });
      }

      if (connection === "open") {
        const jid = sock?.user?.id || null;
        setState({ status: "open", qrDataUrl: null, connectedJid: jid, lastError: null });
        console.log(`[WhatsApp Gateway] Connected & ready! Linked account: ${jid || "unknown"}`);
      }

      if (connection === "close") {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const reason = lastDisconnect?.error?.message || "Connection closed";
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;
        const isRestartRequired = statusCode === DisconnectReason.restartRequired || statusCode === 515;

        setState({
          status: isLoggedOut ? "logged_out" : "connecting",
          qrDataUrl: null,
          connectedJid: null,
          lastError: isRestartRequired ? null : reason,
        });

        try {
          sock?.ev?.removeAllListeners();
        } catch {
          // ignore cleanup errors
        }

        if (isRestartRequired) {
          console.log("[WhatsApp Gateway] Pairing completed (515 restart required). Reconnecting immediately...");
        } else {
          console.warn(`[WhatsApp Gateway] Disconnected (code=${statusCode}): ${reason}`);
        }
        if (isLoggedOut || (statusCode === 405 && !state?.creds?.registered)) {
          console.log("[WhatsApp Gateway] Clearing auth state and generating fresh session...");
          clearAuthDir();
        }
        setTimeout(() => {
          reconnecting = false;
          startWhatsApp();
        }, isRestartRequired ? 500 : 2500);
      }
    });
  } catch (err) {
    setState({ status: "error", lastError: err.message });
    console.error("[WhatsApp Gateway] Startup error:", err.message);
    setTimeout(() => {
      reconnecting = false;
      startWhatsApp();
    }, 4000);
    return;
  }
  reconnecting = false;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function renderQrHtml() {
  const isConnected = gatewayState.status === "open";
  const hasQr = gatewayState.status === "qr" && gatewayState.qrDataUrl;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  ${isConnected ? "" : '<meta http-equiv="refresh" content="3" />'}
  <title>UMRN WhatsApp OTP Gateway</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0b1220; color: #f1f5f9; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 16px; }
    .card { background: #111827; border: 1px solid #1f2937; border-radius: 16px; padding: 28px; max-width: 420px; width: 100%; text-align: center; box-shadow: 0 20px 50px rgba(0,0,0,0.4); }
    .badge { display: inline-block; padding: 6px 12px; border-radius: 999px; font-size: 13px; font-weight: 600; margin-bottom: 14px; }
    .ok { background: rgba(16,185,129,0.18); color: #34d399; }
    .wait { background: rgba(59,130,246,0.18); color: #60a5fa; }
    img { background: #fff; padding: 12px; border-radius: 12px; margin: 12px 0; max-width: 280px; width: 100%; }
    p { color: #94a3b8; font-size: 14px; line-height: 1.5; }
    code { color: #e2e8f0; background: #1e293b; padding: 2px 6px; border-radius: 4px; }
  </style>
</head>
<body>
  <div class="card">
    <h2 style="margin-top:0;">UMRN WhatsApp OTP Gateway</h2>
    ${
      isConnected
        ? `<div class="badge ok">Connected & Ready</div>
           <p>Linked WhatsApp: <code>${gatewayState.connectedJid || "Authorized"}</code></p>
           <p>You can now click <strong>Send OTP</strong> in the UMRN app/website. Any user who enters their number will receive the OTP on WhatsApp.</p>`
        : hasQr
        ? `<div class="badge wait">Scan QR Code</div>
           <p>Open WhatsApp on your sender phone → <strong>Settings / Menu → Linked Devices → Link a Device</strong> and scan below:</p>
           <img src="${gatewayState.qrDataUrl}" alt="WhatsApp Link QR Code" />
           <p style="font-size:12px;">Page auto-refreshes every 3 seconds.</p>`
        : `<div class="badge wait">Status: ${gatewayState.status}</div>
           <p>Initializing WhatsApp Web session... Please wait a few seconds.</p>
           ${gatewayState.lastError ? `<p style="color:#f87171;font-size:12px;">${gatewayState.lastError}</p>` : ""}`
    }
  </div>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  const reqPath = (req.url || "/").split("?")[0];

  if (req.method === "GET" && reqPath === "/health") {
    return sendJson(res, 200, {
      status: "ok",
      whatsapp_state: gatewayState.status,
      connected_jid: gatewayState.connectedJid,
      updated_at: gatewayState.updatedAt,
    });
  }

  if (req.method === "GET" && (reqPath === "/" || reqPath === "/qr")) {
    const html = renderQrHtml();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(html);
  }

  if (req.method === "POST" && (reqPath === "/send-otp" || reqPath === "/send")) {
    if (GATEWAY_TOKEN) {
      const provided = String(req.headers["x-gateway-token"] || "").trim();
      if (provided !== GATEWAY_TOKEN) {
        return sendJson(res, 401, { ok: false, code: "UNAUTHORIZED", message: "Invalid gateway token." });
      }
    }

    if (!sock || gatewayState.status !== "open") {
      return sendJson(res, 503, {
        ok: false,
        code: "WHATSAPP_GATEWAY_NOT_READY",
        message: `WhatsApp gateway is '${gatewayState.status}'. Open http://${HOST}:${PORT}/qr and scan QR first.`,
      });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      return sendJson(res, 400, { ok: false, code: "BAD_REQUEST", message: err.message });
    }

    const digits = normalizeDigits(body.phone_e164 || body.phone);
    const text = String(body.message || "").trim();
    if (!digits || digits.length < 7 || !text) {
      return sendJson(res, 400, {
        ok: false,
        code: "VALIDATION_ERROR",
        message: "Valid phone_e164 and non-empty message are required.",
      });
    }

    try {
      let targetJid = `${digits}@s.whatsapp.net`;
      try {
        const lookup = await sock.onWhatsApp(digits);
        if (Array.isArray(lookup) && lookup.length > 0) {
          if (lookup[0].exists === false) {
            return sendJson(res, 400, {
              ok: false,
              code: "WHATSAPP_NUMBER_NOT_REGISTERED",
              message: "This mobile number is not registered on WhatsApp.",
            });
          }
          if (lookup[0].jid) {
            targetJid = lookup[0].jid;
          }
        }
      } catch (lookupErr) {
        console.warn("[WhatsApp Gateway] onWhatsApp lookup skipped:", lookupErr.message);
      }

      const sent = await sock.sendMessage(targetJid, { text });
      console.log(`[WhatsApp Gateway] Sent OTP message id=${sent?.key?.id || "ok"} to=${targetJid}`);
      return sendJson(res, 200, {
        ok: true,
        message_id: sent?.key?.id || null,
        to: targetJid,
      });
    } catch (err) {
      console.error("[WhatsApp Gateway] Send failed:", err.message);
      return sendJson(res, 502, {
        ok: false,
        code: "WHATSAPP_SEND_FAILED",
        message: `Failed to deliver WhatsApp message: ${err.message}`,
      });
    }
  }

  return sendJson(res, 404, { ok: false, code: "NOT_FOUND", message: "Route not found." });
});

server.listen(PORT, HOST, () => {
  console.log(`[WhatsApp Gateway] Listening on http://${HOST}:${PORT}`);
  console.log(`[WhatsApp Gateway] QR setup page: http://${HOST}:${PORT}/qr`);
  startWhatsApp();
});
