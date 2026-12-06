import crypto from "crypto";
import { NextRequest } from "next/server";

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyAdmin(req: NextRequest): boolean {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return false;
  const provided = req.headers.get("x-admin-password") || "";
  return safeEqual(provided, expected);
}

export function verifyCronOrAdmin(req: NextRequest): boolean {
  if (verifyAdmin(req)) return true;
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const authHeader = req.headers.get("authorization") || "";
  return safeEqual(authHeader, `Bearer ${secret}`);
}
