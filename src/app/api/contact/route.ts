import { NextRequest, NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { z } from "zod";

const MAX_REQUEST_BYTES = Math.floor(4.5 * 1024 * 1024); // 4.5 MB Vercel payload limit
const MAX_TOTAL_ATTACHMENT_BYTES = 3 * 1024 * 1024; // 3 MB raw decoded bytes
const MAX_ATTACHMENTS = 5;

const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const RATE_LIMIT_MAX_REQUESTS = 5;
const MAX_RATE_LIMIT_ENTRIES = 1000;
const RATE_LIMIT_CLEANUP_INTERVAL_MS = 60 * 1000; // Amortize full scans to at most 1/min

const ALLOWED_PURPOSES = [
  "Job Purpose",
  "Consulting",
  "Freelance Work",
  "Internship",
  "Full-Time Opportunity",
] as const;

const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/zip",
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

const EXTENSION_TO_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".zip": "application/zip",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
};

const attachmentSchema = z.object({
  name: z.string().trim().min(1).max(180),
  type: z.string().trim().max(120),
  data: z.string().min(1),
});

const contactSchema = z.object({
  fullName: z.string().trim().min(2, "Full name must be at least 2 characters.").max(100),
  email: z.email("Please provide a valid email address.").max(254),
  phone: z.string().trim().max(32).optional().default(""),
  whatsapp: z.string().trim().max(32).optional().default(""),
  subject: z.string().trim().min(2, "Subject must be at least 2 characters.").max(150),
  purpose: z.enum(ALLOWED_PURPOSES, { error: "Please select a valid inquiry purpose." }),
  message: z.string().trim().min(5, "Message must be at least 5 characters.").max(5000),
  website: z.string().max(200).optional().default(""), // Optional honeypot field
  attachments: z.array(attachmentSchema).max(MAX_ATTACHMENTS, `Maximum ${MAX_ATTACHMENTS} files allowed.`).optional().default([]),
});

// In-memory rate limiter (bounded; suitable for single-instance/dev deployments)
const rateLimitStore = new Map<string, number[]>();
let lastRateLimitCleanupAt = 0;

function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  return realIp ? realIp.slice(0, 64) : "unknown";
}

function pruneExpiredRateLimits(windowStart: number, now: number) {
  for (const [key, timestamps] of rateLimitStore.entries()) {
    const recent = timestamps.filter((t) => t > windowStart);
    if (recent.length === 0) rateLimitStore.delete(key);
    else rateLimitStore.set(key, recent);
  }
  lastRateLimitCleanupAt = now;
}

function isRateLimited(ip: string, now = Date.now()): boolean {
  const windowStart = now - RATE_LIMIT_WINDOW_MS;

  if (now - lastRateLimitCleanupAt >= RATE_LIMIT_CLEANUP_INTERVAL_MS) {
    pruneExpiredRateLimits(windowStart, now);
  }

  const existing = rateLimitStore.get(ip);
  if (existing) {
    const recent = existing.filter((t) => t > windowStart);
    if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
      rateLimitStore.set(ip, recent);
      return true;
    }
    recent.push(now);
    rateLimitStore.set(ip, recent);
    return false;
  }

  // Enforce hard capacity even when all tracked entries are still active
  if (rateLimitStore.size >= MAX_RATE_LIMIT_ENTRIES) {
    pruneExpiredRateLimits(windowStart, now);
    while (rateLimitStore.size >= MAX_RATE_LIMIT_ENTRIES) {
      const oldestKey = rateLimitStore.keys().next().value;
      if (oldestKey === undefined) break;
      rateLimitStore.delete(oldestKey);
    }
  }

  rateLimitStore.set(ip, [now]);
  return false;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n\0]+/g, " ").trim();
}

function sanitizeFilename(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "attachment";
  const cleaned = base.replace(/[\r\n\0<>:"|?*]+/g, "_").trim();
  const safe = cleaned || "attachment";
  const MAX_LEN = 120;
  if (safe.length <= MAX_LEN) return safe;

  const dot = safe.lastIndexOf(".");
  if (dot > 0) {
    const ext = safe.slice(dot);
    if (ext.length < MAX_LEN) {
      return `${safe.slice(0, MAX_LEN - ext.length)}${ext}`;
    }
  }
  return safe.slice(0, MAX_LEN);
}

function getFileExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot < 0) return "";
  return filename.slice(dot).toLowerCase().trim();
}

function isLikelyPlainText(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));

  if (sample.length >= 2) {
    const isUtf16Le = sample[0] === 0xff && sample[1] === 0xfe;
    const isUtf16Be = sample[0] === 0xfe && sample[1] === 0xff;
    if (isUtf16Le || isUtf16Be) {
      const payload = sample.subarray(2);
      // Wait for complete UTF-16 code units if the sample cap split a pair
      const usableLen =
        payload.length % 2 === 1 && buffer.length > sample.length
          ? payload.length - 1
          : payload.length;
      if (usableLen % 2 !== 0) return false;
      try {
        const decoder = new TextDecoder(isUtf16Le ? "utf-16le" : "utf-16be", {
          fatal: true,
        });
        const isTruncatedSample = buffer.length > sample.length;
        const decoded = decoder.decode(payload.subarray(0, usableLen), {
          stream: isTruncatedSample,
        });
        for (let i = 0; i < decoded.length; i++) {
          const code = decoded.charCodeAt(i);
          if (code === 0 || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d)) {
            return false;
          }
        }
        return true;
      } catch {
        return false;
      }
    }
  }

  for (let i = 0; i < sample.length; i++) {
    const byte = sample[i];
    // Reject null bytes and non-whitespace ASCII control characters
    if (byte === 0 || (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d)) {
      return false;
    }
  }
  return true;
}

const QUICKTIME_CHILD_ATOMS = new Set([
  "mvhd",
  "trak",
  "udta",
  "meta",
  "cmov",
  "iods",
  "free",
  "skip",
  "wide",
  "uuid",
]);

const QUICKTIME_TOP_LEVEL_ATOMS = new Set(["moov", "mdat", "free", "skip", "wide", "uuid"]);

function readAtomHeader(
  buffer: Buffer,
  offset: number
): { type: string; headerSize: number; nextOffset: number } | null {
  if (offset < 0 || offset + 8 > buffer.length) return null;

  const size32 = buffer.readUInt32BE(offset);
  const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");

  if (size32 === 0) {
    return { type, headerSize: 8, nextOffset: buffer.length };
  }

  if (size32 === 1) {
    if (offset + 16 > buffer.length) return null;
    const size64 = buffer.readBigUInt64BE(offset + 8);
    if (size64 < BigInt(16)) return null;
    const remaining = BigInt(buffer.length - offset);
    if (size64 > remaining) return null;
    return { type, headerSize: 16, nextOffset: offset + Number(size64) };
  }

  if (size32 < 8 || offset + size32 > buffer.length) return null;
  return { type, headerSize: 8, nextOffset: offset + size32 };
}

const QUICKTIME_PADDING_ATOMS = new Set(["wide", "free", "skip"]);

function isValidQuickTimeWithoutFtyp(buffer: Buffer): boolean {
  const MAX_ATOMS_TO_INSPECT = 8;
  let offset = 0;
  let atomCount = 0;
  let first: { type: string; headerSize: number; nextOffset: number } | null = null;

  // Skip bounded leading padding atoms (wide, free, skip) before validating moov/mdat
  while (offset < buffer.length && atomCount < MAX_ATOMS_TO_INSPECT) {
    const atom = readAtomHeader(buffer, offset);
    if (!atom) return false;
    atomCount++;
    if (QUICKTIME_PADDING_ATOMS.has(atom.type)) {
      offset = atom.nextOffset;
      continue;
    }
    first = atom;
    break;
  }

  if (!first || (first.type !== "moov" && first.type !== "mdat")) {
    return false;
  }

  if (first.type === "moov") {
    const child = readAtomHeader(buffer, offset + first.headerSize);
    if (!child || child.nextOffset > first.nextOffset || !QUICKTIME_CHILD_ATOMS.has(child.type)) {
      return false;
    }
  }

  let sawMoov = first.type === "moov";
  offset = first.nextOffset;

  while (offset < buffer.length && atomCount < MAX_ATOMS_TO_INSPECT) {
    const atom = readAtomHeader(buffer, offset);
    if (!atom || !QUICKTIME_TOP_LEVEL_ATOMS.has(atom.type)) {
      return false;
    }
    if (atom.type === "moov") {
      const child = readAtomHeader(buffer, offset + atom.headerSize);
      if (!child || child.nextOffset > atom.nextOffset || !QUICKTIME_CHILD_ATOMS.has(child.type)) {
        return false;
      }
      sawMoov = true;
    }
    offset = atom.nextOffset;
    atomCount++;
  }

  // If the first non-padding atom was mdat and there are trailing bytes, require a valid moov atom within the bounded scan
  if (first.type === "mdat" && first.nextOffset < buffer.length && !sawMoov) {
    return false;
  }

  return offset === buffer.length || atomCount === MAX_ATOMS_TO_INSPECT;
}

function detectCanonicalMime(buffer: Buffer, filename: string, declaredMime = ""): string | null {
  if (buffer.length >= 8) {
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    ) {
      return "image/png";
    }
  }

  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  if (buffer.length >= 6) {
    const gifHeader = buffer.subarray(0, 6).toString("ascii");
    if (gifHeader === "GIF87a" || gifHeader === "GIF89a") {
      return "image/gif";
    }
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  if (buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    return "application/pdf";
  }

  const ext = getFileExtension(filename);

  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    ((buffer[2] === 0x03 && buffer[3] === 0x04) ||
      (buffer[2] === 0x05 && buffer[3] === 0x06) ||
      (buffer[2] === 0x07 && buffer[3] === 0x08))
  ) {
    if (ext === ".docx") {
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    }
    if (ext === ".xlsx") {
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    }
    return "application/zip";
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1
  ) {
    if (ext === ".xls") return "application/vnd.ms-excel";
    if (ext === ".doc") return "application/msword";
    return null;
  }

  if (
    buffer.length >= 4 &&
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return "video/webm";
  }

  if (buffer.length >= 12 && buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("ascii");
    return brand === "qt  " ? "video/quicktime" : "video/mp4";
  }

  if (isValidQuickTimeWithoutFtyp(buffer)) {
    return "video/quicktime";
  }

  if (
    (declaredMime === "text/plain" || (!declaredMime && ext === ".txt")) &&
    isLikelyPlainText(buffer)
  ) {
    return "text/plain";
  }

  return null;
}

function normalizeMimeType(mime: string): string {
  const normalized = mime.toLowerCase().trim();
  return normalized === "application/x-zip-compressed"
    ? "application/zip"
    : normalized;
}

function getValidatedAttachments(
  rawAttachments: z.infer<typeof attachmentSchema>[]
):
  | { ok: true; attachments: { filename: string; content: Buffer; contentType: string }[] }
  | { ok: false; error: string; status: number } {
  let totalBytes = 0;
  const parsed: { filename: string; content: Buffer; contentType: string }[] = [];

  for (const file of rawAttachments) {
    const normalizedType = normalizeMimeType(file.type);
    const hasDeclaredType = normalizedType.length > 0;

    if (hasDeclaredType && !ALLOWED_MIME_TYPES.has(normalizedType)) {
      return {
        ok: false,
        error: `Unsupported file type: ${normalizedType}.`,
        status: 400,
      };
    }

    const match = /^data:([^;,]*);base64,([A-Za-z0-9+/=\s]+)$/.exec(file.data);
    if (!match) {
      return {
        ok: false,
        error: "Invalid attachment encoding.",
        status: 400,
      };
    }

    const dataMime = normalizeMimeType(match[1]);
    if (hasDeclaredType) {
      if (dataMime !== normalizedType) {
        return {
          ok: false,
          error: "Attachment MIME type mismatch.",
          status: 400,
        };
      }
    } else {
      const extMime = EXTENSION_TO_MIME[getFileExtension(file.name)];
      if (!extMime || (dataMime !== "" && dataMime !== "application/octet-stream")) {
        return {
          ok: false,
          error: "Unsupported or mismatched file type.",
          status: 400,
        };
      }
    }

    const base64Body = match[2].replace(/\s+/g, "");
    const buffer = Buffer.from(base64Body, "base64");
    if (buffer.length === 0) {
      return {
        ok: false,
        error: "Attachment cannot be empty.",
        status: 400,
      };
    }

    const detectedMime = detectCanonicalMime(buffer, file.name, normalizedType);
    if (!detectedMime || !ALLOWED_MIME_TYPES.has(detectedMime)) {
      return {
        ok: false,
        error: "Attachment content does not match a supported file format.",
        status: 400,
      };
    }

    if (hasDeclaredType && detectedMime !== normalizedType) {
      const isZipOoxmlMatch =
        normalizedType === "application/zip" &&
        (detectedMime ===
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
          detectedMime ===
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      if (!isZipOoxmlMatch) {
        return {
          ok: false,
          error: "Attachment content does not match declared MIME type.",
          status: 400,
        };
      }
    }

    totalBytes += buffer.length;
    if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
      return {
        ok: false,
        error: "Total file size cannot exceed 3MB.",
        status: 413,
      };
    }

    parsed.push({
      filename: sanitizeFilename(file.name),
      content: buffer,
      contentType: detectedMime,
    });
  }

  return { ok: true, attachments: parsed };
}

function createTransporter(user: string, pass: string) {
  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      user,
      pass: pass.replace(/\s+/g, ""),
    },
  });
}

async function readJsonWithLimit(
  req: NextRequest,
  maxBytes: number
): Promise<{ ok: true; data: unknown } | { ok: false; error: string; status: number }> {
  if (!req.body) {
    return { ok: false, error: "Invalid JSON request body.", status: 400 };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return {
          ok: false,
          error: "Request payload exceeds the 4.5MB limit.",
          status: 413,
        };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  try {
    const text = Buffer.concat(chunks).toString("utf8");
    return { ok: true, data: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, error: "Invalid JSON request body.", status: 400 };
  }
}

export async function POST(req: NextRequest) {
  try {
    const contentLengthHeader = req.headers.get("content-length");
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
        return NextResponse.json(
          { error: "Request payload exceeds the 4.5MB limit." },
          { status: 413 }
        );
      }
    }

    const ip = getClientIp(req);
    if (isRateLimited(ip)) {
      return NextResponse.json(
        { error: "Too many requests. Please wait a few minutes before trying again." },
        { status: 429 }
      );
    }

    const contentType = req.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return NextResponse.json(
        { error: "Unsupported content type." },
        { status: 415 }
      );
    }

    const bodyResult = await readJsonWithLimit(req, MAX_REQUEST_BYTES);
    if (!bodyResult.ok) {
      return NextResponse.json(
        { error: bodyResult.error },
        { status: bodyResult.status }
      );
    }
    const rawBody = bodyResult.data;

    const validation = contactSchema.safeParse(rawBody);
    if (!validation.success) {
      const firstIssue = validation.error.issues[0]?.message ?? "Invalid form input.";
      return NextResponse.json({ error: firstIssue }, { status: 400 });
    }

    const { fullName, email, phone, whatsapp, subject, purpose, message, website, attachments: reqAttachments } =
      validation.data;

    // Honeypot triggered: silently accept without sending email
    if (website.trim().length > 0) {
      return NextResponse.json({ success: true });
    }

    const attachmentResult = getValidatedAttachments(reqAttachments);
    if (!attachmentResult.ok) {
      return NextResponse.json(
        { error: attachmentResult.error },
        { status: attachmentResult.status }
      );
    }

    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.trim();
    const contactToEmail = process.env.CONTACT_TO_EMAIL?.trim() || smtpUser;

    if (!smtpUser || !smtpPass || !contactToEmail) {
      console.error("Contact API misconfiguration: missing SMTP environment variables.");
      return NextResponse.json(
        { error: "Contact service is temporarily unavailable. Please try again later." },
        { status: 503 }
      );
    }

    const safeHeaderName = sanitizeHeader(fullName);
    const safeHeaderEmail = sanitizeHeader(email);
    const safeHeaderSubject = sanitizeHeader(subject);

    const safeHtmlName = escapeHtml(fullName);
    const safeHtmlEmail = escapeHtml(email);
    const safeHtmlPhone = escapeHtml(phone || "N/A");
    const safeHtmlWhatsapp = escapeHtml(whatsapp || "N/A");
    const safeHtmlPurpose = escapeHtml(purpose);
    const safeHtmlSubject = escapeHtml(subject);
    const safeHtmlMessage = escapeHtml(message).replace(/\r?\n/g, "<br/>");

    const transporter = createTransporter(smtpUser, smtpPass);

    await transporter.sendMail({
      from: `"Portfolio Inquiry" <${sanitizeHeader(smtpUser)}>`,
      to: sanitizeHeader(contactToEmail),
      replyTo: safeHeaderEmail,
      subject: `New Portfolio Inquiry from ${safeHeaderName}: ${safeHeaderSubject}`,
      text: [
        "New Inquiry Received",
        `Name: ${fullName}`,
        `Email: ${email}`,
        `Phone: ${phone || "N/A"}`,
        `WhatsApp: ${whatsapp || "N/A"}`,
        `Purpose: ${purpose}`,
        `Subject: ${subject}`,
        "",
        "Message:",
        message,
      ].join("\n"),
      html: `
        <h2>New Inquiry Received</h2>
        <p><strong>Name:</strong> ${safeHtmlName}</p>
        <p><strong>Email:</strong> ${safeHtmlEmail}</p>
        <p><strong>Phone:</strong> ${safeHtmlPhone}</p>
        <p><strong>WhatsApp:</strong> ${safeHtmlWhatsapp}</p>
        <p><strong>Purpose:</strong> ${safeHtmlPurpose}</p>
        <p><strong>Subject:</strong> ${safeHtmlSubject}</p>
        <hr />
        <h3>Message:</h3>
        <p>${safeHtmlMessage}</p>
      `,
      attachments:
        attachmentResult.attachments.length > 0 ? attachmentResult.attachments : undefined,
    });

    return NextResponse.json({ success: true });
  } catch {
    console.error("Contact API Error: failed to send inquiry.");
    return NextResponse.json(
      { error: "Something went wrong while processing your request." },
      { status: 500 }
    );
  }
}
