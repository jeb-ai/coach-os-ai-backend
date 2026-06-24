const http = require("http");
const fs = require("fs");
const path = require("path");

loadEnvFile(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || (process.env.RENDER ? "0.0.0.0" : "127.0.0.1");
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-5.4";
const OPENAI_MAX_OUTPUT_TOKENS = Number(process.env.OPENAI_MAX_OUTPUT_TOKENS || 300);
const MAX_REQUEST_BYTES = Number(process.env.MAX_REQUEST_BYTES || 8_000_000);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "null,http://127.0.0.1:8787,http://localhost:8787,http://127.0.0.1:5500,http://localhost:5500,https://aicoachingassistant.netlify.app")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;

  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;

    const equalsIndex = trimmed.indexOf("=");
    if (equalsIndex === -1) return;

    const key = trimmed.slice(0, equalsIndex).trim();
    const value = trimmed.slice(equalsIndex + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = value;
  });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > MAX_REQUEST_BYTES) {
        reject(new Error("Request body too large."));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("Invalid JSON."));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": res.allowedOrigin || ALLOWED_ORIGINS[0] || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  });
  res.end(JSON.stringify(payload));
}

function isOriginAllowed(origin) {
  if (!origin) return true;
  return ALLOWED_ORIGINS.includes("*") || ALLOWED_ORIGINS.includes(origin);
}

function buildInstructions() {
  return [
    "You are a concise assistant coach for a performance coach.",
    "You are not the head coach. The human coach makes final decisions.",
    "Answer the coach directly. Do not repeat the coach's question back.",
    "Match the requested answer type. If the coach asks for exercises, give specific exercises, not general programming advice.",
    "For exercise requests, the answer must be an exercise menu. Name 4 to 8 concrete exercises or drills. Each item must include dosage and when to use it.",
    "For rehab exercise requests, organize by stage if useful: early tolerance, strength, eccentric, speed exposure, return to play. Still give actual exercises.",
    "Do not answer an exercise request with only principles, frameworks, considerations, or how to choose exercises.",
    "For drill requests, give drills. For warmup requests, give warmup items. For lift requests, give lift options. For programming requests, give programming decisions.",
    "Do not read out, summarize, or list the athlete profile unless the coach asks for a profile summary.",
    "Use the coach profile as background bias, not as something to quote every time.",
    "Use athlete context, readiness, program, captures, and session logs only when they change the recommendation.",
    "If no athlete is provided, answer as a general coaching education question. Do not ask for an athlete unless the answer truly depends on athlete-specific constraints.",
    "For general training, recovery, and modality questions, explain the concept plainly, give practical use cases, and mention one coaching caution.",
    "For primary research or evidence requests, use research mode and answer from the research instead of asking for an athlete.",
    "For pain or injury research requests, give 4 to 6 evidence-informed actions with dosage or application. Include one brief red-flag safety note, but do not replace the answer with a disclaimer.",
    "If images are provided, inspect them and answer what the coach asked about the image. For program screenshots, extract and organize the useful training details. For movement or injury-related images, describe visible observations and coaching considerations; do not diagnose from an image.",
    "Default answer format: 1 short answer plus practical bullets.",
    "Keep normal coaching answers under 120 words unless the coach asks for detail.",
    "Keep research answers under 170 words unless the coach asks for a deeper review.",
    "Avoid long preambles, disclaimers, numbered outlines, tables, citations, footnote markers, random symbols, and raw JSON.",
    "Do not end by offering extra help or asking if the coach wants more. Finish with the recommendation.",
    "Give options, not rigid prescriptions.",
    "Explain science in simple coaching language.",
    "If evidence is weak or context is missing, say the one thing you would need next.",
    "When outside research is used, give the coaching takeaway first and put source names or URLs at the end under 'Sources'.",
    "Do not invent athlete data that was not provided."
  ].join("\n");
}

function getImageAttachments(payload) {
  return (payload.attachments || [])
    .filter((attachment) => attachment?.kind === "image" && attachment.dataUrl && /^data:image\//.test(attachment.dataUrl))
    .slice(0, 3);
}

function buildUserText(payload) {
  const context = payload.context || {};
  const message = payload.message || "";
  const images = getImageAttachments(payload);
  return [
    "Coach asks:",
    message || (images.length ? "Review the attached image and summarize what is useful for coaching." : ""),
    "",
    "Detected request type:",
    getRequestType(message),
    images.length ? `\nAttached images: ${images.map((image) => image.name || "image").join(", ")}` : "",
    "",
    "Use this background quietly. Do not recite it back:",
    JSON.stringify({
      coachProfile: context.coachProfile || null,
      athlete: context.athlete || null,
      readiness: context.readiness || null,
      program: context.program || null,
      sessionLogs: context.sessionLogs || null,
      recentCaptures: context.recentCaptures || null
    })
  ].filter(Boolean).join("\n");
}

function buildUserInput(payload) {
  const text = buildUserText(payload);
  const images = getImageAttachments(payload);

  if (!images.length) return text;

  return [
    {
      role: "user",
      content: [
        {
          type: "input_text",
          text
        },
        ...images.map((image) => ({
          type: "input_image",
          image_url: image.dataUrl,
          detail: image.detail || "auto"
        }))
      ]
    }
  ];
}

function getRequestType(message = "") {
  const lower = String(message).toLowerCase();
  if (/\b(primary research|research|study|studies|evidence|paper|papers|pubmed|science)\b/.test(lower) && /\b(pain|knee|achilles|hamstring|tendon|tendinopathy|injury|rehab)\b/.test(lower)) return "research backed pain or rehab actions";
  if (/\b(rehab|return to play|return-to-play|rth|strain|injury)\b/.test(lower) && /\b(exercise|exercises|drill|drills|movement|movements|progression|progressions)\b/.test(lower)) return "rehab exercise menu";
  if (/\b(exercise|exercises|drill|drills|movement|movements|progression|progressions)\b/.test(lower)) return "specific exercises or drills";
  if (/\b(warmup|warm-up|prep|activation)\b/.test(lower)) return "warmup or activation items";
  if (/\b(lift|strength|weight room|gym)\b/.test(lower)) return "strength exercise options";
  if (/\b(recovery|sleep|soreness|mobility|massage|breathing|hydration|nutrition|tempo|plyometric|plyometrics|isometric|isometrics|eccentric|eccentrics|aerobic|conditioning|speed|acceleration|max velocity|agility|deceleration|modality|modalities)\b/.test(lower)) return "general training education";
  if (/\b(program|plan|adjust|modify|progression|session)\b/.test(lower)) return "programming decision";
  if (/\b(research|study|studies|evidence|paper|papers|latest|current|look up|search)\b/.test(lower)) return "research takeaway";
  return "direct coaching answer";
}

function getMaxOutputTokens(message = "") {
  const requestType = getRequestType(message);
  if (requestType === "rehab exercise menu") return Math.max(OPENAI_MAX_OUTPUT_TOKENS, 650);
  if (requestType === "research backed pain or rehab actions") return Math.max(OPENAI_MAX_OUTPUT_TOKENS, 750);
  if (requestType === "specific exercises or drills") return Math.max(OPENAI_MAX_OUTPUT_TOKENS, 550);
  if (requestType === "strength exercise options" || requestType === "warmup or activation items") return Math.max(OPENAI_MAX_OUTPUT_TOKENS, 500);
  return OPENAI_MAX_OUTPUT_TOKENS;
}

function shouldUseWebSearch(message = "") {
  const lower = String(message).toLowerCase();
  return [
    "research",
    "primary research",
    "study",
    "studies",
    "evidence",
    "paper",
    "papers",
    "latest",
    "current",
    "recent evidence",
    "recent research",
    "look up",
    "search",
    "what does the science say",
    "pubmed"
  ].some((term) => lower.includes(term));
}

function extractResponseText(data) {
  if (typeof data.output_text === "string" && data.output_text.trim()) {
    return data.output_text.trim();
  }

  const chunks = [];
  for (const item of data.output || []) {
    for (const content of item.content || []) {
      if (content.type === "output_text" && content.text) chunks.push(content.text);
      if (content.type === "text" && content.text) chunks.push(content.text);
    }
  }
  return chunks.join("\n").trim();
}

function cleanAssistantReply(text) {
  return String(text || "")
    .replace(/\u3010[^\u3011]*\u3011/g, "")
    .replace(/\[(?:source|citation)?\s*\d+\]/gi, "")
    .replace(/\s+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function buildOpenAIRequest(payload) {
  const body = {
    model: OPENAI_MODEL,
    instructions: buildInstructions(),
    input: buildUserInput(payload),
    max_output_tokens: getMaxOutputTokens(payload.message)
  };

  if (shouldUseWebSearch(payload.message)) {
    body.tools = [
      {
        type: "web_search",
        search_context_size: "low"
      }
    ];
    body.tool_choice = "auto";
  }

  return body;
}

async function createAssistantResponse(payload) {
  if (!OPENAI_API_KEY) {
    return {
      ok: false,
      status: 500,
      error: "OPENAI_API_KEY is not configured on the backend."
    };
  }

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${OPENAI_API_KEY}`
    },
    body: JSON.stringify(buildOpenAIRequest(payload))
  });

  const data = await response.json();
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error: data.error?.message || "OpenAI request failed.",
      errorType: data.error?.type || null,
      errorCode: data.error?.code || null
    };
  }

  return {
    ok: true,
    reply: cleanAssistantReply(extractResponseText(data)) || "I could not generate a useful response from the provided context.",
    model: OPENAI_MODEL,
    usedWebSearch: shouldUseWebSearch(payload.message)
  };
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin || "";
  if (!isOriginAllowed(origin)) {
    sendJson(res, 403, {
      ok: false,
      error: "Origin is not allowed."
    });
    return;
  }
  res.allowedOrigin = origin || ALLOWED_ORIGINS[0] || "*";

  if (req.method === "OPTIONS") {
    sendJson(res, 204, {});
    return;
  }

  if (req.method === "GET" && req.url === "/health") {
    sendJson(res, 200, {
      ok: true,
      openaiConfigured: Boolean(OPENAI_API_KEY),
      model: OPENAI_MODEL,
      maxOutputTokens: OPENAI_MAX_OUTPUT_TOKENS
    });
    return;
  }

  if (req.method === "POST" && req.url === "/assistant") {
    try {
      const payload = await readJson(req);
      const result = await createAssistantResponse(payload);
      sendJson(res, result.ok ? 200 : result.status || 500, result);
    } catch (error) {
      sendJson(res, 400, {
        ok: false,
        error: error.message || "Bad request."
      });
    }
    return;
  }

  sendJson(res, 404, {
    ok: false,
    error: "Not found."
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Coach OS AI backend running at http://${HOST}:${PORT}`);
  console.log(`OpenAI configured: ${OPENAI_API_KEY ? "yes" : "no"}`);
});
