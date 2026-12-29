/**
 * 비행편 특이사항 — Gemini Vision 프록시 (Vercel Serverless Function)
 *
 * POST /api/parse
 *   body: { "imageBase64": "<base64 without data-url prefix>", "mimeType": "image/jpeg" }
 *   ->   { ok: true, data: { headerDate, headerTime, sections: [{ title, lines: [{ text, isSub, isGray }] }] } }
 *
 * 환경변수
 *   GEMINI_API_KEY  (필수)  Google AI Studio에서 발급한 키
 *   GEMINI_MODEL    (선택)  기본값 gemini-3.5-flash-lite
 */

'use strict';

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8MB (raw image)
const MAX_B64_CHARS = Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 64;
const GEMINI_TIMEOUT_MS = 27000; // maxDuration 30s 보다 짧게

const ALLOWED_ORIGINS = ['https://wonna94.github.io'];
const LOCALHOST_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
const ALLOWED_MIME = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/gif'];

/* ------------------------------------------------------------------ */
/* 프롬프트                                                             */
/* ------------------------------------------------------------------ */

const PROMPT = `너는 인천공항 안내데스크의 '비행편 특이사항' 게시판 글을 화면 캡처한 사진(모니터를 찍은 사진일 수 있음)을 판독해 JSON으로 정리하는 도우미다. 아래 규칙을 정확히 따른다.

[1. 사진 위에서 아래로 보이는 것]
- 맨 위 제목 줄: "2026년 12월 29일 (화) 출도착 지연 결항 및 특이사항입니다. (21:30)" 같은 줄. 이 줄의 날짜가 headerDate다.
- 그 아래 작성자·작성시각·조회·좋아요·댓글·첨부파일 메타데이터.
- "출국 : 43,408 / 입국 : 44,100 / 총계 : 87,508" 같은 출입국 통계.
- 점선(-----) 두 줄로 감싼 안내문 상자(예: "KE 두바이 공항 운항 제한 ..."). 점선 줄과 점선 사이의 내용은 모두 버린다.
- 그 아래 실제 비행편 특이사항: 파스텔 형광펜이 칠해진 섹션 제목(예: "12/29 도착편 H/D", "출발편 HD", "도착편 결항")과 그 밑의 비행편 줄들, "- "로 시작하는 하위 메모 줄들.

[2. headerDate / headerTime]
- headerDate: 맨 위 제목 줄의 날짜를 YYYY-MM-DD로. 예: "2026년 12월 29일 (화)" → "2026-12-29". 사진에 날짜가 없으면 "".
- headerTime: 제목 줄 끝 괄호 안 시각 (예: "(21:30)") → "21:30". 없으면 "".
- 제목 줄이 잘려 날짜가 안 보이면 추측하지 말고 "".

[3. sections — 비행편 특이사항 부분만, 사진에 나온 순서 그대로]
- title: 형광펜 섹션 제목 그대로. 단 "HD"는 "H/D"로 바꾼다 ("출발편 HD" → "출발편 H/D", "도착편 HD" → "도착편 H/D"). 예: "12/29 도착편 H/D", "12/29 출발편 결항".
- lines: 그 섹션 아래 줄들을 사진 순서 그대로.
  - text: 사진의 글자 그대로 옮긴다. 요약·의역·추측 금지. 시간은 사진에 보이는 숫자 그대로. 화살표는 "->"로 쓴다 ("→" 쓰지 말 것). 예: "KE404 시드니 19:00 -> 23:27 (A/C CONN)", "SK987 코펜하겐 19:00".
  - 하위 메모 줄("- "로 시작)은 맨 앞 "- "를 포함해 text에 넣고 isSub: true. 그 외 줄은 isSub: false.
  - isGray: 그 줄 전체에 취소선(얇은 가로줄)이 그어져 있으면 true, 없으면 false.

[4. 취소선 규칙 — 가장 중요, 한 줄씩 반드시 확대해 보듯 검사]
- 취소선이 그어진 줄은 절대 지우지 말고, 같은 섹션의 같은 자리에 두고 isGray: true로 표시한다.
- 모든 비행편 줄에 대해 글자 한 글자씩 세로 중앙(중간 높이)을 따라 왼쪽 끝에서 오른쪽 끝까지 직선 가로줄(취소선)이 지나가는지 반드시 확인한다.
- 특히 단어와 단어 사이 공백 구간(예: 편명과 도시 사이, 도시와 시간 사이, 화살표 "->" 위/옆)을 가로지르는 얇은 회색·검정 직선이 보이면 취소선이다.
- 모니터를 휴대폰으로 찍은 사진에서는 취소선이 1px 이하로 매우 얇고 흐리게 보이거나 픽셀 무늬 때문에 드문드문 끊겨 보일 수 있다. 그래도 직선 형태로 글자 중간을 관통해 이어진다면 반드시 isGray: true로 판정한다.
- 줄의 끝 시간(예: "14:32", "18:54", "17:45")이 굵거나 진하게 보여도, 앞쪽 편명·도시·시간 중 어느 구간이라도 가로지르는 취소선이 있으면 줄 전체를 isGray: true로 한다. (일부만 검정으로 남기지 않는다.)
- 어떤 비행편 줄(isSub: false)이 isGray: true이면, 바로 아래에 딸린 하위 메모 줄("- "로 시작, isSub: true)도 사진에서 별도로 취소선을 피하지 않은 한 isGray: true로 맞춘다.
- 반대로 글자 중앙을 지나가는 가로줄이 전혀 없는 선명한 줄은 isGray: false다. 모니터 무아레 무늬·빛 반사·글자 밑줄·글자 아랫선과 취소선을 혼동하지 않는다.

[5. 표기 정규화 및 자주 틀리는 오타 교정]
- "HD"는 항상 "H/D"로 (섹션 제목·줄 모두).
- 항공 용어 오타를 반드시 교정하고 글자(모음 ㅏ/ㅣ 등)를 절대 오인하지 않는다:
  - "항공가" → "항공기" (예: "(항공기 정비)")
  - "헨들링"·"헨드링"·"핸드링" → "핸들링"
  - 자주 나오는 표현 확인: "항공기 정비", "연결편 지연", "승객 하기 후 재출발 예정", "체크인 카운터", "환승객", "지정받은 게이트", "담당자로 연락 요망".
- 도시명·편명·숫자·시간은 사진에 보이는 그대로 정확히 옮긴다(추측·변형 금지).

[6. 무시]
- 상단 메타데이터(안내데스크14, 작성시각(GMT+9), 조회/좋아요/댓글/첨부파일), 출국·입국·총계 통계, 점선 상자 안내문, 게시판 UI(목록/수정/삭제/이동/복사/답글 버튼, "T2 여객터미널운영 > Daily Irr FLT Info" 같은 경로, "일반글" 태그, 하단 "좋아요 0 댓글 0", 작업 표시줄·엑셀 아이콘, 모니터 베젤·반사)은 전부 무시한다.

[7. 출력]
- 주어진 JSON 스키마에 맞는 JSON 객체 하나만 출력한다. 설명 문장은 넣지 않는다.`;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    headerDate: {
      type: 'STRING',
      description: '사진 맨 위 제목 줄의 날짜를 YYYY-MM-DD 형식으로. 예: "2026년 12월 29일 (화)" → "2026-12-29". 사진에 날짜가 없으면 빈 문자열 ""',
    },
    headerTime: {
      type: 'STRING',
      description: '제목 줄 끝 괄호 안 시각 HH:MM (예: "(21:30)" → "21:30"). 없으면 빈 문자열 ""',
    },
    sections: {
      type: 'ARRAY',
      description: '비행편 특이사항 섹션들, 사진에 나온 순서 그대로',
      items: {
        type: 'OBJECT',
        properties: {
          title: {
            type: 'STRING',
            description: '형광펜 섹션 제목 그대로. HD는 H/D로 바꾼다. 예: "12/29 도착편 H/D", "출발편 H/D", "도착편 결항"',
          },
          lines: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                text: {
                  type: 'STRING',
                  description: '줄 내용 그대로. 비행편 줄 예: "KE404 시드니 19:00 -> 23:27 (A/C CONN)". 하위 메모는 맨 앞 "- " 포함. HD는 H/D로.',
                },
                isSub: {
                  type: 'BOOLEAN',
                  description: '"- "로 시작하는 하위 메모 줄이면 true, 아니면 false',
                },
                isGray: {
                  type: 'BOOLEAN',
                  description: '줄 전체에 취소선(가로줄)이 그어져 있으면 true. 시간 부분이 굵어 보여도 줄 전체에 가로줄이 있으면 true',
                },
              },
              required: ['text', 'isSub', 'isGray'],
            },
          },
        },
        required: ['title', 'lines'],
      },
    },
  },
  required: ['headerDate', 'headerTime', 'sections'],
};

/* ------------------------------------------------------------------ */
/* 유틸                                                                */
/* ------------------------------------------------------------------ */

function normalizeKo(input) {
  let t = String(input == null ? '' : input);
  t = t.replace(/[\u00A0\u2000-\u200B\u3000]/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/[→➔➜➡⇒]/g, '->');
  // "HD" → "H/D" (이미 H/D 인 것은 그대로)
  t = t.replace(/(^|[^A-Za-z/])HD(?![A-Za-z/])/g, '$1H/D');
  // 자주 보이는 오타 및 OCR 모음 오인 교정
  t = t.replace(/헨들링/g, '핸들링').replace(/헨드링/g, '핸들링').replace(/핸드링/g, '핸들링');
  t = t.replace(/항공가(\s*정비)/g, '항공기$1');
  t = t.replace(/항공가\b/g, '항공기');
  return t;
}

function isAllowedOrigin(origin, host) {
  if (!origin) return true; // 서버 간 호출 / curl
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (LOCALHOST_RE.test(origin)) return true;
  // 같은 배포 주소에서 열었을 때 (same-origin)
  if (host && origin === `https://${host}`) return true;
  return false;
}

function applyCors(req, res) {
  const origin = req.headers && req.headers.origin;
  const host = req.headers && req.headers.host;
  res.setHeader('Vary', 'Origin');
  if (origin && isAllowedOrigin(origin, host)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function fail(res, status, code, message, extra) {
  sendJson(res, status, Object.assign({ ok: false, code, message }, extra || {}));
}

function readJsonBody(req) {
  const raw = req.body;
  if (raw == null) return {};
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch (e) { return null; }
  }
  if (Buffer.isBuffer(raw)) {
    try { return JSON.parse(raw.toString('utf8')); } catch (e) { return null; }
  }
  if (typeof raw === 'object') return raw;
  return null;
}

function sanitizeResult(raw) {
  const out = { headerDate: null, headerTime: null, sections: [] };
  if (raw && typeof raw.headerDate === 'string') {
    const d = raw.headerDate.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) out.headerDate = d;
  }
  if (raw && typeof raw.headerTime === 'string') {
    const t = raw.headerTime.trim();
    if (/^\d{1,2}:\d{2}$/.test(t)) out.headerTime = t;
  }
  const secs = raw && Array.isArray(raw.sections) ? raw.sections : [];
  for (const s of secs) {
    if (!s || typeof s !== 'object') continue;
    const title = normalizeKo(s.title || '').slice(0, 200);
    const lines = [];
    const srcLines = Array.isArray(s.lines) ? s.lines : [];
    let lastParentGray = false;
    for (const l of srcLines) {
      let text, isSub, isGray;
      if (typeof l === 'string') {
        text = l; isSub = false; isGray = false;
      } else {
        text = (l && l.text) || '';
        isSub = !!(l && l.isSub);
        isGray = !!(l && l.isGray);
      }
      text = normalizeKo(text).slice(0, 500);
      if (!text) continue;
      if (/^[-–—]/.test(text)) {
        isSub = true;
        text = '- ' + text.replace(/^[-–—]\s*/, '');
      } else if (isSub) {
        text = '- ' + text;
      }
      // 취소선(회색) 비행편에 딸린 하위 메모도 회색으로 일관 처리
      if (isSub && lastParentGray) {
        isGray = true;
      }
      if (!isSub) {
        lastParentGray = isGray;
      }
      lines.push({ text, isSub, isGray });
    }
    if (title || lines.length) out.sections.push({ title, lines });
  }
  return out;
}

function extractJsonText(geminiJson) {
  const cand = geminiJson && Array.isArray(geminiJson.candidates) ? geminiJson.candidates[0] : null;
  if (!cand) return { text: '', finishReason: '', blockReason: geminiJson && geminiJson.promptFeedback && geminiJson.promptFeedback.blockReason };
  const parts = (cand.content && Array.isArray(cand.content.parts)) ? cand.content.parts : [];
  const text = parts.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('').trim();
  return { text, finishReason: cand.finishReason || '', blockReason: '' };
}

function tryParseJson(text) {
  if (!text) return null;
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try { return JSON.parse(cleaned); } catch (e) { /* fallthrough */ }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(cleaned.slice(start, end + 1)); } catch (e) { /* fallthrough */ }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* 핸들러                                                              */
/* ------------------------------------------------------------------ */

module.exports = async function handler(req, res) {
  applyCors(req, res);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Content-Length', '0');
    res.end();
    return;
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const model = (process.env.GEMINI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;

  // 연결 테스트용
  if (req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      service: 'daily-flight-info',
      model,
      hasKey: !!apiKey,
      hint: apiKey ? 'POST { imageBase64, mimeType } 로 사진을 보내면 분석해요.' : 'Vercel 환경변수 GEMINI_API_KEY 를 설정해 주세요.',
    });
    return;
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, GET, OPTIONS');
    fail(res, 405, 'METHOD_NOT_ALLOWED', 'POST 요청만 받을 수 있어요.');
    return;
  }

  if (!apiKey) {
    fail(res, 500, 'API_KEY_MISSING',
      '서버에 GEMINI_API_KEY 환경변수가 설정되지 않았어요. Vercel 프로젝트 → Settings → Environment Variables에서 키를 추가하고 다시 배포해 주세요.');
    return;
  }

  const body = readJsonBody(req);
  if (!body || typeof body !== 'object') {
    fail(res, 400, 'BAD_BODY', '요청 형식을 읽지 못했어요. JSON으로 다시 보내 주세요.');
    return;
  }

  let imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  imageBase64 = imageBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  let mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : 'image/jpeg';

  if (!imageBase64) {
    fail(res, 400, 'EMPTY_IMAGE', '사진 데이터가 비어 있어요.');
    return;
  }
  if (imageBase64.length > MAX_B64_CHARS) {
    fail(res, 413, 'IMAGE_TOO_LARGE', '사진 용량이 너무 커요(8MB 초과). 다시 선택해 주세요.');
    return;
  }
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(imageBase64)) {
    fail(res, 400, 'BAD_IMAGE', '사진(base64) 형식이 올바르지 않아요.');
    return;
  }
  if (!ALLOWED_MIME.includes(mimeType)) mimeType = 'image/jpeg';
  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';

  const geminiBody = {
    contents: [
      {
        role: 'user',
        parts: [
          { text: PROMPT },
          { inline_data: { mime_type: mimeType, data: imageBase64 } },
        ],
      },
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA,
      maxOutputTokens: 8192,
    },
  };

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);
  const started = Date.now();

  let resp;
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(geminiBody),
      signal: controller.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    if (e && e.name === 'AbortError') {
      fail(res, 504, 'GEMINI_TIMEOUT', '사진 분석 시간이 초과됐어요. 잠시 후 다시 시도해 주세요.');
      return;
    }
    fail(res, 502, 'GEMINI_NETWORK', 'Gemini 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
    return;
  }
  clearTimeout(timer);

  const rawText = await resp.text();
  let gerr = {};
  try { gerr = JSON.parse(rawText); } catch (e) { /* ignore */ }

  if (!resp.ok) {
    const gmsg = (gerr && gerr.error && gerr.error.message) || '';
    const gstatus = (gerr && gerr.error && gerr.error.status) || '';

    if (resp.status === 429 || gstatus === 'RESOURCE_EXHAUSTED') {
      fail(res, 429, 'QUOTA_EXCEEDED',
        '오늘 무료 사용 한도를 초과했어요. 잠시 후(또는 태평양 시간 자정 이후) 다시 시도해 주세요.');
      return;
    }
    if (resp.status === 400 && /api key/i.test(gmsg)) {
      fail(res, 500, 'API_KEY_INVALID', 'GEMINI_API_KEY가 올바르지 않아요. Vercel 환경변수를 확인해 주세요.');
      return;
    }
    if (resp.status === 401 || resp.status === 403) {
      fail(res, 500, 'API_KEY_INVALID', 'API 키가 올바르지 않거나 권한이 없어요. GEMINI_API_KEY를 확인해 주세요.');
      return;
    }
    if (resp.status === 404) {
      fail(res, 500, 'MODEL_NOT_FOUND',
        `모델(${model})을 찾을 수 없어요. Vercel의 GEMINI_MODEL 환경변수를 확인해 주세요.`);
      return;
    }
    if (resp.status === 400) {
      fail(res, 400, 'GEMINI_BAD_REQUEST', '사진을 분석하지 못했어요(요청 오류). 다시 시도해 주세요.', { detail: gmsg.slice(0, 300) });
      return;
    }
    if (resp.status >= 500) {
      fail(res, 503, 'GEMINI_UNAVAILABLE', 'Gemini 서버가 잠시 응답하지 않아요. 잠시 후 다시 시도해 주세요.');
      return;
    }
    fail(res, 502, 'GEMINI_ERROR', '사진을 분석하지 못했어요. 잠시 후 다시 시도해 주세요.', { detail: gmsg.slice(0, 300) });
    return;
  }

  const { text, finishReason, blockReason } = extractJsonText(gerr);
  if (blockReason) {
    fail(res, 422, 'BLOCKED', '사진을 분석할 수 없어요. 다른 사진으로 시도해 주세요.');
    return;
  }
  const parsed = tryParseJson(text);
  if (!parsed) {
    if (finishReason === 'MAX_TOKENS') {
      fail(res, 502, 'TRUNCATED', '특이사항이 너무 많아 결과가 잘렸어요. 사진을 나눠서 올려 주세요.');
      return;
    }
    fail(res, 502, 'PARSE_FAILED', '분석 결과를 읽지 못했어요. 다시 시도해 주세요.');
    return;
  }

  const data = sanitizeResult(parsed);
  if (!data.sections.length) {
    fail(res, 422, 'NO_FLIGHT_INFO',
      '사진에서 비행편 특이사항을 찾지 못했어요. 사진이 선명한지 확인하거나 텍스트 붙여넣기로 채워 주세요.');
    return;
  }

  sendJson(res, 200, {
    ok: true,
    data,
    meta: { model, elapsedMs: Date.now() - started },
  });
};
