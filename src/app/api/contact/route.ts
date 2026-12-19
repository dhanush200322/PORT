import { NextRequest, NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { z } from "zod";

const MAX_REQUEST_BYTES = Math.floor(4.5 * 1024 * 1024); // 4.5 MB Vercel payload limit
const MAX_TOTAL_ATTACHMENT_BYTES = 3 * 1024 * 1024; // 3 MB raw decoded bytes
const MAX_ATTACHMENTS = 5;

const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const RATE_LIMIT_MAX_REQUESTS = 5;
const MAX_RATE_LIMIT_ENTRIES = 1000;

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

const attachmentSchema = z.object({
  name: z.string().trim().min(1).max(180),
  type: z.string().trim().min(1).max(120),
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

function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  return realIp ? realIp.slice(0, 64) : "unknown";
}

function isRateLimited(ip: string, now = Date.now()): boolean {
  const windowStart = now - RATE_LIMIT_WINDOW_MS;

  if (rateLimitStore.size > MAX_RATE_LIMIT_ENTRIES) {
    for (const [key, timestamps] of rateLimitStore.entries()) {
      const recent = timestamps.filter((t) => t > windowStart);
      if (recent.length === 0) rateLimitStore.delete(key);
      else rateLimitStore.set(key, recent);
    }
  }

  const timestamps = (rateLimitStore.get(ip) ?? []).filter((t) => t > windowStart);
  if (timestamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateLimitStore.set(ip, timestamps);
    return true;
  }

  timestamps.push(now);
  rateLimitStore.set(ip, timestamps);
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
  return (cleaned || "attachment").slice(0, 120);
}

function getValidatedAttachments(
  rawAttachments: z.infer<typeof attachmentSchema>[]
):
  | { ok: true; attachments: { filename: string; content: Buffer; contentType: string }[] }
  | { ok: false; error: string; status: number } {
  let totalBytes = 0;
  const parsed: { filename: string; content: Buffer; contentType: string }[] = [];

  for (const file of rawAttachments) {
    const normalizedType = file.type.toLowerCase().trim();
    if (!ALLOWED_MIME_TYPES.has(normalizedType)) {
      return {
        ok: false,
        error: `Unsupported file type: ${normalizedType || "unknown"}.`,
        status: 400,
      };
    }

    const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(file.data);
    if (!match) {
      return {
        ok: false,
        error: "Invalid attachment encoding.",
        status: 400,
      };
    }

    const dataMime = match[1].toLowerCase().trim();
    if (dataMime !== normalizedType) {
      return {
        ok: false,
        error: "Attachment MIME type mismatch.",
        status: 400,
      };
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
      contentType: normalizedType,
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

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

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
